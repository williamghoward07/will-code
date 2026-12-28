import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { shellRuntime, threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadState } from "@t3tools/client-runtime/state/threads";
import {
  type EnvironmentId,
  isListedThreadLineage,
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
import {
  createLocalKeepAliveEnvironmentIdsAtom,
  environmentThreadShells,
  environmentThreadStateAtom,
} from "../../state/threads";
import { createAllowance, type TimeLeft } from "./allowance";
import {
  addedByReading,
  addParts,
  burnRate,
  HISTORY_MS,
  NO_TOKENS,
  type NestedStep,
  nestSteps,
  stepProgress,
  type TokenEvent,
  type TokenParts,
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
  readonly runningAgents: number;
  readonly agents: ReadonlyArray<BurnAgent>;
  readonly history: ReadonlyArray<TokenEvent>;
}

export interface ThreadBurn extends Burn {
  readonly steps: ReadonlyArray<NestedStep>;
  readonly progress: number | null;
}

export interface BurnSnapshot {
  readonly now: number;
  readonly threads: ReadonlyMap<string, ThreadBurn>;
  readonly all: Burn;
  readonly timeLeft: TimeLeft | null;
  readonly sessionTokens: number;
}

interface Meter {
  readonly id: string;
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
}

interface Tracked {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  shell: OrchestrationV2ThreadShell;
  projection: Projection | null;
  main: Meter;
  readonly natives: Map<string, Meter>;
  children: ReadonlyArray<{ readonly id: string; readonly key: string; readonly name: string }>;
  lastReading: TokenParts | null;
  lastReadingAt: string | null;
  endedAt: number | null;
  stop: (() => void) | null;
}

const EMPTY_BURN: Burn = { rate: NO_TOKENS, runningAgents: 0, agents: [], history: [] };

const snapshotAtom = Atom.make<BurnSnapshot>({
  now: 0,
  threads: new Map(),
  all: EMPTY_BURN,
  timeLeft: null,
  sessionTokens: 0,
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

const newestRun = (projection: Projection) =>
  projection.runs.reduce<Projection["runs"][number] | null>(
    (newest, run) => (newest === null || run.ordinal > newest.ordinal ? run : newest),
    null,
  );

function createMeter(id: string, name: string, startedAt: number): Meter {
  return {
    id,
    name,
    running: true,
    estimated: false,
    startedAt,
    total: NO_TOKENS,
    events: [],
    log: null,
    logTries: 0,
    logRead: false,
    logFinished: false,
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

const sumAgents = (agents: ReadonlyArray<BurnAgent>) => ({
  rate: agents.reduce((sum, agent) => addParts(sum, agent.rate), NO_TOKENS),
  total: agents.reduce((sum, agent) => addParts(sum, agent.total ?? NO_TOKENS), NO_TOKENS),
});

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
        if (!latest.runs.some((run) => isLive(run.status))) finish();
      },
      { immediate: true },
    );
  });
}

function startBurnTracking(): () => void {
  const threads = new Map<string, Tracked>();
  const allowance = createAllowance();
  const environmentIdsAtom = createLocalKeepAliveEnvironmentIdsAtom(
    environmentCatalog.catalogValueAtom,
  );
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
  };

  const syncAgents = (tracked: Tracked, projection: Projection) => {
    const runId = newestRun(projection)?.id ?? null;
    const children: Array<Tracked["children"][number]> = [];
    const session = projection.providerSessions.at(-1);
    const native = projection.providerThreads.find(
      (thread) => thread.id === projection.thread.activeProviderThreadId,
    )?.nativeThreadRef?.nativeId;
    for (const agent of projection.subagents) {
      const running = isActiveAgent(agent.status);
      if (!running && agent.runId !== runId) continue;
      const name = agent.title ?? (agent.prompt.slice(0, 60) || "Sub-agent");
      if (agent.origin === "app_owned") {
        if (agent.childThreadId !== null) {
          children.push({
            id: agent.id,
            name,
            key: scopedThreadKey(scopeThreadRef(tracked.environmentId, agent.childThreadId)),
          });
        }
        continue;
      }
      const startedAt = agent.startedAt ? DateTime.toEpochMillis(agent.startedAt) : Date.now();
      const claude = agent.driver === "claudeAgent";
      if (agent.workflow && agent.workflow.agents.length > 0) {
        const folder = claude ? agent.workflow.runHandles?.transcriptDir : undefined;
        for (const member of agent.workflow.agents) {
          if (member.state === "queued" || member.cached) continue;
          syncNativeAgent(tracked, {
            id: `${agent.id}:${member.index}`,
            name: member.label,
            running: running && member.state === "running",
            startedAt: member.startedAt ?? startedAt,
            path: folder && member.agentId ? `${folder}/agent-${member.agentId}.jsonl` : null,
          });
        }
        continue;
      }
      syncNativeAgent(tracked, {
        id: agent.id,
        name,
        running,
        startedAt,
        path:
          claude && session && native && agent.nativeTaskRef?.nativeId
            ? claudeSubagentLogPath(session.cwd, native, agent.nativeTaskRef.nativeId)
            : null,
      });
    }
    tracked.children = children;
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
      if (usage && usage.updatedAt !== tracked.lastReadingAt) {
        const parts = usageParts(
          usage.inputTokens === undefined ? { inputTokens: usage.usedTokens } : usage,
        );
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
    if (!isListedThreadLineage(tracked.shell.lineage)) return;
    const projection =
      (await settledProjection(tracked.environmentId, tracked.threadId)) ?? tracked.projection;
    await readLogs([...tracked.natives.values()]);
    if (stopped || tracked.endedAt === null || projection === null) return;

    const own = turnTotals(projection.providerTurns);
    const measured = sumAgents([...tracked.natives.values()].map((m) => toAgent(m, Date.now())));
    const helpers = [...tracked.natives.values()].map((meter) => ({
      name: meter.name,
      tokens: totalOf(meter.total),
    }));
    let parts = addParts(own.main, measured.total);
    let helperTokens = Math.max(own.helpers, totalOf(measured.total));
    for (const agent of projection.subagents) {
      if (agent.origin !== "app_owned" || agent.childThreadId === null) continue;
      const child = await settledProjection(tracked.environmentId, agent.childThreadId);
      if (child === null) continue;
      const used = turnTotals(child.providerTurns);
      const tokens = totalOf(used.main) + used.helpers;
      parts = addParts(parts, used.main);
      helperTokens += tokens;
      helpers.push({ name: agent.title ?? "Sub-agent", tokens });
    }
    if (stopped || tracked.endedAt === null) return;
    const mainTokens = totalOf(own.main) || totalOf(tracked.main.total);
    if (mainTokens + helperTokens === 0) return;

    const run = newestRun(projection);
    const attempts = new Set(
      projection.attempts.flatMap((attempt) => (attempt.runId === run?.id ? [attempt.id] : [])),
    );
    const last = turnTotals(
      projection.providerTurns.filter(
        (turn) => turn.runAttemptId !== null && attempts.has(turn.runAttemptId),
      ),
    );
    const receipts = withReceipt(appAtomRegistry.get(receiptsAtom), {
      key: tracked.key,
      environmentId: tracked.environmentId,
      threadId: tracked.threadId,
      title: tracked.shell.title,
      finishedAt: tracked.endedAt,
      tokens: mainTokens + helperTokens,
      lastTaskTokens: totalOf(last.main) + last.helpers,
      summary: receiptSummary({ parts, mainTokens, helperTokens, helpers }),
    });
    saveReceipts(receipts);
    appAtomRegistry.set(receiptsAtom, receipts);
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
      main: createMeter("main", "Main chat", startedAt),
      natives: new Map(),
      children: [],
      lastReading: existing?.lastReading ?? null,
      lastReadingAt: existing?.lastReadingAt ?? null,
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

  const syncThreads = (
    environmentId: EnvironmentId,
    shells: ReadonlyArray<OrchestrationV2ThreadShell>,
  ) => {
    const working = new Set<string>();
    let changed = false;
    for (const shell of shells) {
      if (!isAtWork(shell)) continue;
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

  const readLogs = async (meters: ReadonlyArray<Meter>) => {
    const queue = meters.filter((meter) => meter.log !== null && !meter.logFinished);
    const worker = async () => {
      for (let meter = queue.pop(); meter !== undefined; meter = queue.pop()) {
        const wasRunning = meter.running;
        const events = await meter.log!();
        if (events === null) {
          meter.logTries += 1;
          if (!meter.logRead && meter.logTries >= LOG_TRIES_BEFORE_ESTIMATE) meter.estimated = true;
          if (!wasRunning && meter.logTries >= LOG_TRIES_BEFORE_ESTIMATE) meter.logFinished = true;
          continue;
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
      }
    };
    await Promise.all(Array.from({ length: LOG_READS_AT_ONCE }, worker));
  };

  const agentsOf = (tracked: Tracked, now: number, seen: Set<string>): Array<BurnAgent> => {
    seen.add(tracked.key);
    const agents = [toAgent(tracked.main, now)];
    for (const meter of tracked.natives.values()) agents.push(toAgent(meter, now));
    for (const child of tracked.children) {
      const thread = threads.get(child.key);
      if (thread === undefined || seen.has(child.key)) {
        agents.push({
          id: child.id,
          name: child.name,
          running: false,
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

  const historyOf = (tracked: Tracked, seen: Set<string>): Array<TokenEvent> => {
    if (seen.has(tracked.key)) return [];
    seen.add(tracked.key);
    const events = [...tracked.main.events];
    for (const meter of tracked.natives.values()) events.push(...meter.events);
    for (const child of tracked.children) {
      const thread = threads.get(child.key);
      if (thread) events.push(...historyOf(thread, seen));
    }
    return events;
  };

  const helpersRunning = (agents: ReadonlyArray<BurnAgent>) =>
    agents.filter((agent) => agent.running && agent.id !== "main").length;

  const publish = () => {
    if (stopped) return;
    const now = Date.now();
    const running = active();
    const snapshotThreads = new Map<string, ThreadBurn>();
    let allRate = NO_TOKENS;
    let allHelpers = 0;
    let claudeRate = 0;
    const allAgents: Array<BurnAgent> = [];
    const allHistory: Array<TokenEvent> = [];
    const seenHistory = new Set<string>();
    for (const tracked of running) {
      const agents = agentsOf(tracked, now, new Set());
      const tasks = findLatestTaskList(tracked.projection);
      const run = tracked.projection ? newestRun(tracked.projection) : null;
      // A list the last task left behind says nothing about this one.
      const steps =
        tasks !== null && (tasks.reportedByRunId ?? tasks.runId) === run?.id ? tasks.steps : [];
      snapshotThreads.set(tracked.key, {
        rate: sumAgents(agents).rate,
        runningAgents: helpersRunning(agents),
        agents,
        history: historyOf(tracked, new Set()),
        steps: nestSteps(steps),
        progress: stepProgress(steps),
      });

      const own = [tracked.main, ...tracked.natives.values()].map((meter) => toAgent(meter, now));
      const { rate, total } = sumAgents(own);
      const isChild = tracked.shell.lineage.relationshipToParent === "subagent";
      allRate = addParts(allRate, rate);
      allHelpers += helpersRunning(own) + (isChild ? 1 : 0);
      if (tracked.projection?.providerSessions.at(-1)?.driver === "claudeAgent") {
        claudeRate += totalOf(rate);
      }
      allAgents.push({
        id: tracked.key,
        name: tracked.shell.title,
        running: true,
        estimated: own.some((agent) => agent.estimated),
        rate,
        total: totalOf(total) > 0 ? total : null,
      });
      allHistory.push(...historyOf(tracked, seenHistory));
    }
    appAtomRegistry.set(snapshotAtom, {
      now,
      threads: snapshotThreads,
      all: {
        rate: allRate,
        runningAgents: allHelpers,
        agents: allAgents,
        history: allHistory,
      },
      timeLeft: running[0] ? allowance.timeLeft(running[0].environmentId, claudeRate, now) : null,
      sessionTokens: allowance.sessionTokens(),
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
    if (running[0]) void allowance.measure(running[0].environmentId, now);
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

const SPLIT_KEY = "will-code:burn-split";
const splitAtom = Atom.make(localStorage.getItem(SPLIT_KEY) === "1").pipe(
  Atom.keepAlive,
  Atom.withLabel("will-code-burn-split"),
);
export const useBurnSplit = () => useAtomValue(splitAtom);
export const setBurnSplit = (split: boolean) => {
  localStorage.setItem(SPLIT_KEY, split ? "1" : "0");
  appAtomRegistry.set(splitAtom, split);
};
