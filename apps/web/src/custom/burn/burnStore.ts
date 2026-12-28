import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { shellRuntime, threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import {
  type EnvironmentId,
  isListedThreadLineage,
  isProviderNativeSubagentThread,
  orchestrationV2RunWorkStartedAt,
  type OrchestrationV2ProviderTurn,
  type OrchestrationV2Subagent,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { environmentCatalog } from "../../connection/catalog";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { findLatestTaskList } from "../../session-logic";
import { environmentThreadShells, environmentThreadStateAtom } from "../../state/threads";
import { serverEnvironment } from "../../state/server";
import { createAllowance, type Limits } from "./allowance";
import {
  addedByReading,
  addParts,
  burnRate,
  HISTORY_MS,
  NO_TOKENS,
  groupSteps,
  type HelperCounts,
  helperTokensByTask,
  type StepGroup,
  stepProgress,
  type TokenEvent,
  type TokenParts,
  type TokenSource,
  totalOf,
  usageParts,
} from "./burnModel";
import { type Receipt, readReceipts, receiptSummary, saveReceipts, withReceipt } from "./receipts";
import { claudeSubagentLogPath, createLogReader } from "./subagentLog";

const TICK_MS = 5_000;
const LOG_EVERY_MS = 10_000;
const LOG_READS_AT_ONCE = 4;
const LOG_TRIES_BEFORE_ESTIMATE = 3;
const SETTLE_TIMEOUT_MS = 15_000;
const FORGET_AFTER_MS = 6 * 60 * 60_000;
/** What one Claude sub-agent typically adds a second, for agents whose tokens cannot be read. */
const TYPICAL_AGENT_RATE: TokenParts = { reread: 4_750, input: 200, output: 50 };

type Projection = OrchestrationV2ThreadProjection;

export interface BurnAgent {
  readonly id: string;
  readonly name: string;
  readonly running: boolean;
  /** Its tokens could not be read, so the numbers are a typical agent's. */
  readonly estimated: boolean;
  readonly rate: TokenParts;
  /** Tokens counted since the app opened, or null when none were seen. */
  readonly total: TokenParts | null;
}

export interface Burn {
  readonly rate: TokenParts;
  readonly agents: ReadonlyArray<BurnAgent>;
  readonly history: ReadonlyArray<TokenSource>;
}

export interface ThreadBurn extends Burn {
  readonly steps: ReadonlyArray<StepGroup>;
  readonly progress: number | null;
  /** Which colour it has in the bar at the top, or null when it is not in it. */
  readonly slot: number | null;
}

export interface BurnSnapshot {
  readonly now: number;
  readonly threads: ReadonlyMap<string, ThreadBurn>;
  /** Every chat at work, with its sub-agents counted in it. */
  readonly all: Burn;
  readonly limits: Limits | null;
}

interface Meter {
  readonly id: string;
  runId: string | null;
  name: string;
  running: boolean;
  estimated: boolean;
  startedAt: number;
  total: TokenParts;
  events: Array<TokenEvent>;
  log: (() => Promise<ReadonlyArray<TokenEvent> | null>) | null;
  logTries: number;
  logRead: boolean;
  logFinished: boolean;
  reading: Promise<void>;
}

/** A sub-agent with a thread of its own, which is tracked like any other. */
interface Child {
  readonly id: string;
  readonly key: string;
  readonly name: string;
  readonly running: boolean;
}

interface Tracked {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  shell: OrchestrationV2ThreadShell;
  projection: Projection | null;
  main: Meter;
  readonly natives: Map<string, Meter>;
  /** The native agents of this task; `natives` keeps earlier tasks' too, for the receipt. */
  shown: ReadonlySet<string>;
  children: ReadonlyArray<Child>;
  lastReading: TokenParts | null;
  lastReadingAt: string | null;
  slot: number | null;
  endedAt: number | null;
  stop: (() => void) | null;
}

const EMPTY_BURN: Burn = { rate: NO_TOKENS, agents: [], history: [] };

const snapshotAtom = Atom.make<BurnSnapshot>({
  now: 0,
  threads: new Map(),
  all: EMPTY_BURN,
  limits: null,
}).pipe(Atom.keepAlive, Atom.withLabel("will-code-burn"));

const receiptsAtom = Atom.make<ReadonlyArray<Receipt>>(readReceipts()).pipe(
  Atom.keepAlive,
  Atom.withLabel("will-code-burn-receipts"),
);

export const useBurnSnapshot = () => useAtomValue(snapshotAtom);
export const useThreadBurn = (key: string) =>
  useAtomValue(snapshotAtom, (snapshot) => snapshot.threads.get(key) ?? null);
export const useReceipts = () => useAtomValue(receiptsAtom);
export const clearReceipts = () => {
  saveReceipts([]);
  appAtomRegistry.set(receiptsAtom, []);
};

const isLive = (status: string) =>
  status === "preparing" ||
  status === "queued" ||
  status === "starting" ||
  status === "running" ||
  status === "waiting";

const isActiveAgent = (status: OrchestrationV2Subagent["status"]) =>
  status === "pending" || status === "running" || status === "waiting";

function isAtWork(shell: OrchestrationV2ThreadShell): boolean {
  const runtime = shellRuntime(shell);
  // "idle" is a finished turn whose background agents are still going.
  return runtime !== null && (threadRuntimeIsActive(runtime) || runtime.status === "idle");
}

const isClaude = (driver: string | undefined) => driver === "claudeAgent";

/**
 * Claude's own sub-agents are counted from their logs, because their threads carry no tokens.
 * Every other sub-agent's thread reports its own.
 */
const countsInOwnThread = (agent: OrchestrationV2Subagent) =>
  agent.origin === "app_owned" || !isClaude(agent.driver);

/** The newest run under way or done. A message waiting in the queue has not begun its task. */
const newestRun = (projection: Projection) =>
  projection.runs.reduce<Projection["runs"][number] | null>(
    (newest, run) =>
      run.status !== "queued" &&
      !(run.status === "cancelled" && run.startedAt === null) &&
      (newest === null || run.ordinal > newest.ordinal)
        ? run
        : newest,
    null,
  );

/** Background agents reporting back start a new run, but it carries on the same task. */
const isSameTask = (run: Projection["runs"][number], newest: Projection["runs"][number]) =>
  orchestrationV2RunWorkStartedAt(run).epochMilliseconds >=
  orchestrationV2RunWorkStartedAt(newest).epochMilliseconds;

/** The step list of the task under way, or nothing when the newest list is an earlier task's. */
function currentSteps(projection: Projection | null) {
  const run = projection && newestRun(projection);
  const latest = findLatestTaskList(projection);
  if (!projection || !run || latest === null) return [];
  const reporterId = latest.reportedByRunId ?? latest.runId;
  const reporter = projection.runs.find(({ id }) => id === reporterId);
  if (!reporter || !isSameTask(reporter, run)) return [];
  // The stored list, because findLatestTaskList resets running steps while a chat waits for agents.
  const stored = projection.plans.find((plan) => plan.id === latest.id);
  return stored?.kind === "todo_list" ? stored.steps : [];
}

function createMeter(id: string, name: string, startedAt: number): Meter {
  return {
    id,
    name,
    runId: null,
    running: true,
    estimated: false,
    startedAt,
    total: NO_TOKENS,
    events: [],
    log: null,
    logTries: 0,
    logRead: false,
    logFinished: false,
    reading: Promise.resolve(),
  };
}

function record(meter: Meter, event: TokenEvent) {
  meter.total = addParts(meter.total, event);
  meter.events.push(event);
}

function toAgent(meter: Meter, now: number): BurnAgent {
  return {
    id: meter.id,
    name: meter.name,
    running: meter.running,
    estimated: meter.estimated,
    rate: burnRate(meter.events, meter.startedAt, now),
    total: totalOf(meter.total) > 0 ? meter.total : null,
  };
}

const shownMeters = (tracked: Tracked) =>
  [...tracked.natives.values()].filter((meter) => tracked.shown.has(meter.id));

const sumAgents = (agents: ReadonlyArray<BurnAgent>) => ({
  rate: agents.reduce((sum, agent) => addParts(sum, agent.rate), NO_TOKENS),
  total: agents.reduce((sum, agent) => addParts(sum, agent.total ?? NO_TOKENS), NO_TOKENS),
});

const sumOf = (values: ReadonlyArray<number>) => values.reduce((sum, value) => sum + value, 0);

function turnTotals(turns: ReadonlyArray<OrchestrationV2ProviderTurn>) {
  let main = NO_TOKENS;
  let helpers = 0;
  for (const { turnTokenUsage: usage } of turns) {
    if (!usage) continue;
    main = addParts(main, usageParts(usage));
    helpers += (usage.otherUsage?.inputTokens ?? 0) + (usage.otherUsage?.outputTokens ?? 0);
  }
  return { main, helpers };
}

/** The thread's detail once its last run is closed, which is when the exact totals arrive. */
function settledProjection(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): Promise<Projection | null> {
  const atom = environmentThreadStateAtom(environmentId, threadId);
  return new Promise((resolve) => {
    let latest: Projection | null = null;
    let unsubscribe: (() => void) | null = null;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      resolve(latest);
      // The first value can arrive before subscribe has returned its unsubscribe.
      queueMicrotask(() => unsubscribe?.());
    };
    const timeout = setTimeout(finish, SETTLE_TIMEOUT_MS);
    unsubscribe = appAtomRegistry.subscribe(
      atom,
      (result) => {
        if (!AsyncResult.isSuccess(result)) return;
        latest = Option.getOrNull(result.value.data);
        if (result.value.status !== "live" || latest === null) return;
        // Codex's own sub-agents have turns without runs.
        const working =
          latest.runs.some((run) => isLive(run.status)) ||
          latest.providerTurns.some(({ status }) => status === "pending" || status === "running");
        if (!working) finish();
      },
      { immediate: true },
    );
  });
}

function startBurnTracking(): () => void {
  const threads = new Map<string, Tracked>();
  const allowance = createAllowance();
  // Every computer, not only this one: the sidebar lists the other one's running chats too.
  const environmentIdsAtom = Atom.make((get): ReadonlyArray<EnvironmentId> => [
    ...enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom)),
  ]);
  const environmentStops = new Map<EnvironmentId, () => void>();
  let ticking: ReturnType<typeof setInterval> | null = null;
  let publishing: ReturnType<typeof setTimeout> | null = null;
  let lastTickAt = Date.now();
  let lastLogsAt = 0;
  let readingLogs = false;
  let stopped = false;

  const active = () => [...threads.values()].filter((thread) => thread.endedAt === null);

  const syncNativeAgent = (
    tracked: Tracked,
    agent: {
      readonly id: string;
      readonly name: string;
      readonly runId: string | null;
      readonly running: boolean;
      readonly startedAt: number;
      readonly path: string | null;
    },
  ) => {
    let meter = tracked.natives.get(agent.id);
    if (meter === undefined) {
      meter = createMeter(agent.id, agent.name, agent.startedAt);
      tracked.natives.set(agent.id, meter);
    }
    meter.name = agent.name;
    meter.runId = agent.runId;
    // Woken again after finishing, its log can grow once more.
    if (agent.running && !meter.running) meter.logFinished = false;
    meter.running = agent.running;
    if (agent.path !== null && meter.log === null) {
      meter.log = createLogReader({
        environmentId: tracked.environmentId,
        threadId: tracked.threadId,
        path: agent.path,
      });
    }
    if (meter.log === null) meter.estimated = true;
  };

  const syncAgents = (tracked: Tracked, projection: Projection) => {
    const runId = newestRun(projection)?.id ?? null;
    const children: Array<Child> = [];
    const shown = new Set<string>();
    const session = projection.providerSessions.at(-1);
    const native = projection.providerThreads.find(
      (thread) => thread.id === projection.thread.activeProviderThreadId,
    )?.nativeThreadRef?.nativeId;
    for (const agent of projection.subagents) {
      const running = isActiveAgent(agent.status);
      if (!running && agent.runId !== runId) continue;
      const name = agent.title ?? (agent.prompt.slice(0, 60) || "Sub-agent");
      if (countsInOwnThread(agent)) {
        if (agent.childThreadId !== null) {
          children.push({
            id: agent.id,
            name,
            running,
            key: scopedThreadKey(scopeThreadRef(tracked.environmentId, agent.childThreadId)),
          });
        }
        continue;
      }
      const startedAt = agent.startedAt ? DateTime.toEpochMillis(agent.startedAt) : Date.now();
      if (agent.workflow && agent.workflow.agents.length > 0) {
        const folder = agent.workflow.runHandles?.transcriptDir;
        for (const member of agent.workflow.agents) {
          if (member.state === "queued" || member.cached) continue;
          const id = `${agent.id}:${member.index}`;
          shown.add(id);
          syncNativeAgent(tracked, {
            id,
            name: member.label,
            runId: agent.runId,
            running: running && member.state === "running",
            startedAt: member.startedAt ?? startedAt,
            path: folder && member.agentId ? `${folder}/agent-${member.agentId}.jsonl` : null,
          });
        }
        continue;
      }
      shown.add(agent.id);
      syncNativeAgent(tracked, {
        id: agent.id,
        name,
        runId: agent.runId,
        running,
        startedAt,
        path:
          session && native && agent.nativeTaskRef?.nativeId
            ? claudeSubagentLogPath(session.cwd, native, agent.nativeTaskRef.nativeId)
            : null,
      });
    }
    tracked.children = children;
    tracked.shown = shown;
    // A workflow's own row gives way to its agents' rows once those are known.
    for (const meter of tracked.natives.values()) {
      if (!shown.has(meter.id)) meter.running = false;
    }
  };

  const observe = (tracked: Tracked, state: EnvironmentThreadState) => {
    const projection = Option.getOrNull(state.data);
    const previous = tracked.projection;
    if (projection === null || projection === previous) return;
    tracked.projection = projection;
    const turnsMoved = projection.providerTurns !== previous?.providerTurns;
    // Text streaming in changes the projection many times a second; none of it matters here.
    if (
      !turnsMoved &&
      projection.subagents === previous?.subagents &&
      projection.runs === previous?.runs &&
      projection.plans === previous?.plans &&
      projection.providerThreads === previous?.providerThreads
    ) {
      return;
    }
    if (turnsMoved) {
      const usage = projection.providerTurns.reduce<OrchestrationV2ProviderTurn["tokenUsage"]>(
        (newest, { tokenUsage }) =>
          tokenUsage && (!newest || tokenUsage.updatedAt > newest.updatedAt) ? tokenUsage : newest,
        undefined,
      );
      // Without input tokens it is the chat's size after compacting, not something used.
      if (usage?.inputTokens !== undefined && usage.updatedAt !== tracked.lastReadingAt) {
        const parts = usageParts(usage);
        const added = addedByReading(tracked.lastReading, parts);
        const at = Date.parse(usage.updatedAt);
        tracked.lastReading = parts;
        tracked.lastReadingAt = usage.updatedAt;
        // On opening the app, the newest reading can be from long before.
        if (at > Date.now() - HISTORY_MS && totalOf(added) > 0) {
          record(tracked.main, { at, ...added });
        }
      }
    }
    syncAgents(tracked, projection);
    schedulePublish();
  };

  const finish = async (tracked: Tracked) => {
    tracked.stop?.();
    tracked.stop = null;
    // Only the counts are needed from here on.
    const lastSeen = tracked.projection;
    tracked.projection = null;
    if (!isListedThreadLineage(tracked.shell.lineage)) return;
    // The chat can start again while this waits; that task's end then writes the receipt.
    const isCurrent = () => !stopped && threads.get(tracked.key) === tracked;
    const projection =
      (await settledProjection(tracked.environmentId, tracked.threadId)) ?? lastSeen;
    await readLogs([...tracked.natives.values()]);
    if (!isCurrent() || projection === null) return;

    const runOf = new Map(projection.attempts.map((attempt) => [attempt.id, attempt.runId]));
    // By task, not run: the provider books a background agent to the run that hears back from it.
    const taskOf = new Map<string | null, string>(
      projection.runs.map((run) => [
        run.id,
        `${orchestrationV2RunWorkStartedAt(run).epochMilliseconds}`,
      ]),
    );
    // The server sends only a long chat's newest runs; the last receipt has the older ones.
    const isOlder = (runId: string | null) => runId !== null && !taskOf.has(runId);
    const newestId = newestRun(projection)?.id ?? null;
    const taskKey = (runId: string | null) => taskOf.get(runId) ?? "";
    const counts: Record<string, number> = {};
    let lastTaskTokens = 0;
    const count = (key: string, task: string, tokens: number) => {
      counts[key] = (counts[key] ?? 0) + tokens;
      if (task === taskKey(newestId)) lastTaskTokens += tokens;
    };
    // Helpers by the provider's own count and by ours. They cover the same agents.
    const native = new Map<string, HelperCounts>();
    const nativeOf = (runId: string | null) => {
      const known = native.get(taskKey(runId)) ?? { reported: 0, counted: 0 };
      native.set(taskKey(runId), known);
      return known;
    };
    const helpers: Array<{ readonly name: string; readonly tokens: number }> = [];
    let parts = NO_TOKENS;
    for (const turn of projection.providerTurns) {
      const used = turnTotals([turn]);
      const runId = (turn.runAttemptId && runOf.get(turn.runAttemptId)) ?? null;
      count(`main:${runId}`, taskKey(runId), totalOf(used.main));
      nativeOf(runId).reported += used.helpers;
      parts = addParts(parts, used.main);
    }
    if (sumOf(Object.values(counts)) === 0) {
      count(`main:${newestId}`, taskKey(newestId), totalOf(tracked.main.total));
    }
    for (const meter of tracked.natives.values()) {
      const tokens = totalOf(meter.total);
      if (tokens === 0 || isOlder(meter.runId)) continue;
      parts = addParts(parts, meter.total);
      nativeOf(meter.runId).counted += tokens;
      helpers.push({ name: meter.name, tokens });
    }
    const seen = new Set<string>();
    for (const agent of projection.subagents) {
      const { childThreadId } = agent;
      if (childThreadId === null || !countsInOwnThread(agent) || isOlder(agent.runId)) continue;
      // An agent used again is listed again, with the same thread and so the same tokens.
      if (seen.has(childThreadId)) continue;
      seen.add(childThreadId);
      const child = await settledProjection(tracked.environmentId, childThreadId);
      if (child === null) continue;
      const used = turnTotals(child.providerTurns);
      const tokens = totalOf(used.main) + used.helpers;
      parts = addParts(parts, used.main);
      if (agent.origin === "app_owned") {
        count(`agent:${childThreadId}`, taskKey(agent.runId), tokens);
      } else {
        nativeOf(agent.runId).counted += tokens;
      }
      helpers.push({ name: agent.title ?? "Sub-agent", tokens });
    }
    if (!isCurrent()) return;
    for (const [task, tokens] of helperTokensByTask(native)) {
      count(`helpers:${task}`, task, tokens);
    }
    const seenTokens = sumOf(Object.values(counts));
    if (seenTokens === 0) return;

    const receipts = appAtomRegistry.get(receiptsAtom);
    const all = { ...receipts.find((receipt) => receipt.key === tracked.key)?.counts };
    for (const [key, tokens] of Object.entries(counts)) {
      all[key] = Math.max(all[key] ?? 0, tokens);
    }
    const tokens = sumOf(Object.values(all));
    const mainTokens = sumOf(
      Object.entries(all).map(([key, used]) => (key.startsWith("main:") ? used : 0)),
    );
    const updated = withReceipt(receipts, {
      key: tracked.key,
      environmentId: tracked.environmentId,
      threadId: tracked.threadId,
      title: tracked.shell.title,
      finishedAt: tracked.endedAt ?? Date.now(),
      counts: all,
      tokens,
      lastTaskTokens,
      summary: receiptSummary({
        parts,
        mainTokens,
        helperTokens: tokens - mainTokens,
        // With older ones missing from the list, their number and the biggest are not known.
        helpers: tokens === seenTokens ? helpers : [],
      }),
    });
    saveReceipts(updated);
    appAtomRegistry.set(receiptsAtom, updated);
  };

  const track = (environmentId: EnvironmentId, shell: OrchestrationV2ThreadShell) => {
    const key = scopedThreadKey(scopeThreadRef(environmentId, shell.id));
    const now = Date.now();
    const startedAt = shell.latestRunStartedAt
      ? DateTime.toEpochMillis(shell.latestRunStartedAt)
      : now;
    const existing = threads.get(key);
    const tracked: Tracked = {
      key,
      environmentId,
      threadId: shell.id,
      shell,
      projection: null,
      main: {
        ...createMeter("main", "Main chat", startedAt),
        events: existing?.main.events ?? [],
      },
      natives: existing?.natives ?? new Map(),
      shown: new Set(),
      children: [],
      lastReading: existing?.lastReading ?? null,
      lastReadingAt: existing?.lastReadingAt ?? null,
      slot: null,
      endedAt: null,
      stop: null,
    };
    threads.set(key, tracked);
    tracked.stop = appAtomRegistry.subscribe(
      environmentThreadStateAtom(environmentId, shell.id),
      (result) => {
        if (AsyncResult.isSuccess(result)) observe(tracked, result.value);
      },
      { immediate: true },
    );
  };

  const driverOf = (environmentId: EnvironmentId, shell: OrchestrationV2ThreadShell) =>
    appAtomRegistry
      .get(serverEnvironment.providersValueAtom(environmentId))
      ?.find((provider) => provider.instanceId === shell.providerInstanceId)?.driver;

  const syncThreads = (
    environmentId: EnvironmentId,
    shells: ReadonlyArray<OrchestrationV2ThreadShell>,
  ) => {
    const working = new Set<string>();
    let changed = false;
    for (const shell of shells) {
      if (!isAtWork(shell)) continue;
      // Its parent counts it already.
      if (isProviderNativeSubagentThread(shell) && isClaude(driverOf(environmentId, shell))) {
        continue;
      }
      const key = scopedThreadKey(scopeThreadRef(environmentId, shell.id));
      working.add(key);
      const tracked = threads.get(key);
      if (tracked === undefined || tracked.endedAt !== null) {
        track(environmentId, shell);
        changed = true;
      } else {
        tracked.shell = shell;
      }
    }
    for (const tracked of active()) {
      if (tracked.environmentId !== environmentId || working.has(tracked.key)) continue;
      tracked.endedAt = Date.now();
      tracked.main.running = false;
      for (const meter of tracked.natives.values()) meter.running = false;
      void finish(tracked);
      changed = true;
    }
    if (!changed) return;
    if (active().length > 0) startTicking();
    schedulePublish();
  };

  const readLog = async (meter: Meter) => {
    if (meter.log === null || meter.logFinished) return;
    const wasRunning = meter.running;
    const events = await meter.log();
    if (events === null) {
      meter.logTries += 1;
      if (meter.logTries < LOG_TRIES_BEFORE_ESTIMATE) return;
      if (!meter.logRead) meter.estimated = true;
      if (!wasRunning) meter.logFinished = true;
      return;
    }
    if (!meter.logRead) {
      // The real numbers replace whatever was estimated while the log was missing.
      meter.logRead = true;
      meter.estimated = false;
      meter.total = NO_TOKENS;
      meter.events = [];
    }
    meter.logTries = 0;
    for (const event of events) {
      // A forked agent's log opens with a copy of its parent's replies.
      if (event.at >= meter.startedAt - 1000) record(meter, event);
    }
    if (!wasRunning) meter.logFinished = true;
  };

  const readLogs = async (meters: ReadonlyArray<Meter>) => {
    const queue = [...meters];
    const worker = async () => {
      for (let meter = queue.pop(); meter !== undefined; meter = queue.pop()) {
        const next = meter;
        // One read at a time per log: each continues from where the last one stopped.
        next.reading = next.reading.then(() => readLog(next));
        await next.reading;
      }
    };
    await Promise.all(Array.from({ length: LOG_READS_AT_ONCE }, worker));
  };

  const agentsOf = (tracked: Tracked, now: number, seen: Set<string>): Array<BurnAgent> => {
    seen.add(tracked.key);
    const agents = [tracked.main, ...shownMeters(tracked)].map((meter) => toAgent(meter, now));
    for (const child of tracked.children) {
      const thread = threads.get(child.key);
      if (thread === undefined || seen.has(child.key)) {
        agents.push({
          id: child.id,
          name: child.name,
          running: child.running,
          estimated: false,
          rate: NO_TOKENS,
          total: null,
        });
        continue;
      }
      const { rate, total } = sumAgents(agentsOf(thread, now, seen));
      agents.push({
        id: child.id,
        name: child.name,
        running: thread.endedAt === null,
        estimated: false,
        rate,
        total: totalOf(total) > 0 ? total : null,
      });
    }
    return agents;
  };

  const historyOf = (tracked: Tracked, seen: Set<string>): Array<TokenSource> => {
    if (seen.has(tracked.key)) return [];
    seen.add(tracked.key);
    const sources: Array<TokenSource> = [tracked.main, ...tracked.natives.values()];
    for (const child of tracked.children) {
      const thread = threads.get(child.key);
      if (thread) sources.push(...historyOf(thread, seen));
    }
    return sources;
  };

  /** A chat keeps its colour while it works, whatever the others do. */
  const slotOf = (tracked: Tracked, running: ReadonlyArray<Tracked>) => {
    if (tracked.slot === null) {
      const taken = new Set(running.map(({ slot }) => slot));
      let slot = 0;
      while (taken.has(slot)) slot += 1;
      tracked.slot = slot;
    }
    return tracked.slot;
  };

  const publish = () => {
    if (stopped) return;
    const now = Date.now();
    const running = active();
    const children = new Set(running.flatMap((tracked) => tracked.children.map(({ key }) => key)));
    const snapshotThreads = new Map<string, ThreadBurn>();
    let claudeRate = 0;
    let claudeEnvironmentId: EnvironmentId | null = null;
    const chats: Array<BurnAgent> = [];
    const history: Array<TokenSource> = [];
    const seenHistory = new Set<string>();
    for (const tracked of running) {
      const agents = agentsOf(tracked, now, new Set());
      const { rate, total } = sumAgents(agents);
      const steps = groupSteps(currentSteps(tracked.projection));
      // A sub-agent's own chat is part of the chat that started it.
      const listed =
        !children.has(tracked.key) &&
        isThreadWorking(presentThreadShell(tracked.environmentId, tracked.shell));
      snapshotThreads.set(tracked.key, {
        rate,
        agents,
        history: historyOf(tracked, new Set()),
        steps,
        progress: stepProgress(steps),
        slot: listed ? slotOf(tracked, running) : null,
      });
      if (isClaude(driverOf(tracked.environmentId, tracked.shell))) {
        const own = [tracked.main, ...shownMeters(tracked)].map((meter) => toAgent(meter, now));
        claudeRate += totalOf(sumAgents(own).rate);
        claudeEnvironmentId ??= tracked.environmentId;
      }
      if (!listed) continue;
      chats.push({
        id: tracked.key,
        name: tracked.shell.title,
        running: true,
        estimated: agents.some((agent) => agent.estimated),
        rate,
        total: totalOf(total) > 0 ? total : null,
      });
      history.push(...historyOf(tracked, seenHistory));
    }
    appAtomRegistry.set(snapshotAtom, {
      now,
      threads: snapshotThreads,
      all: { rate: sumAgents(chats).rate, agents: chats, history },
      limits: claudeEnvironmentId && allowance.limits(claudeEnvironmentId, claudeRate, now),
    });
  };

  const schedulePublish = () => {
    publishing ??= setTimeout(() => {
      publishing = null;
      publish();
    }, 500);
  };

  const tick = () => {
    const now = Date.now();
    const elapsed = Math.min(now - lastTickAt, TICK_MS * 2) / 1000;
    lastTickAt = now;
    const running = active();
    for (const [key, tracked] of threads) {
      if (tracked.endedAt !== null && now - tracked.endedAt > FORGET_AFTER_MS) threads.delete(key);
      for (const meter of [tracked.main, ...tracked.natives.values()]) {
        if (meter.estimated && meter.running) {
          record(meter, {
            at: now,
            reread: TYPICAL_AGENT_RATE.reread * elapsed,
            input: TYPICAL_AGENT_RATE.input * elapsed,
            output: TYPICAL_AGENT_RATE.output * elapsed,
          });
        }
        if (meter.events.length > 0 && meter.events[0]!.at < now - HISTORY_MS) {
          meter.events = meter.events.filter((event) => event.at >= now - HISTORY_MS);
        }
      }
    }
    const claude = running.find((thread) => isClaude(driverOf(thread.environmentId, thread.shell)));
    if (claude) {
      void allowance.measure(claude.environmentId, appAtomRegistry.get(environmentIdsAtom), now);
    }
    if (!readingLogs && now - lastLogsAt >= LOG_EVERY_MS) {
      lastLogsAt = now;
      readingLogs = true;
      void readLogs(running.flatMap((tracked) => [...tracked.natives.values()])).finally(() => {
        readingLogs = false;
        schedulePublish();
      });
    }
    publish();
    if (running.length === 0 && ticking !== null) {
      clearInterval(ticking);
      ticking = null;
    }
  };

  const startTicking = () => {
    if (ticking !== null || stopped) return;
    lastTickAt = Date.now();
    ticking = setInterval(tick, TICK_MS);
  };

  const stopEnvironments = appAtomRegistry.subscribe(
    environmentIdsAtom,
    (environmentIds) => {
      for (const [environmentId, stop] of environmentStops) {
        if (environmentIds.includes(environmentId)) continue;
        stop();
        environmentStops.delete(environmentId);
        syncThreads(environmentId, []);
      }
      for (const environmentId of environmentIds) {
        if (environmentStops.has(environmentId)) continue;
        environmentStops.set(
          environmentId,
          appAtomRegistry.subscribe(
            environmentThreadShells.environmentThreadsAtom(environmentId),
            (shells) => syncThreads(environmentId, shells),
            { immediate: true },
          ),
        );
      }
    },
    { immediate: true },
  );

  return () => {
    stopped = true;
    stopEnvironments();
    for (const stop of environmentStops.values()) stop();
    for (const tracked of threads.values()) tracked.stop?.();
    if (ticking !== null) clearInterval(ticking);
    if (publishing !== null) clearTimeout(publishing);
  };
}

/** Starts with the first sidebar and keeps counting while Settings or another page hides it. */
export const burnTrackingAtom = Atom.make((get) => {
  get.addFinalizer(startBurnTracking());
}).pipe(Atom.keepAlive, Atom.withLabel("will-code-burn-tracking"));
