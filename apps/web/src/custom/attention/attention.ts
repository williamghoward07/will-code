import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
} from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import { type EnvironmentId, isListedThreadLineage } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

const FINISHED_FOR_MS = 24 * 60 * 60_000;

export const WAIT_LABELS = {
  approval: "Wants your approval",
  input: "Asked you a question",
  action: "Needs you to do something",
  request: "A guest sent a message",
  plan: "Plan ready to check",
  failed: "Stopped with an error",
} as const;

export type WaitReason = keyof typeof WAIT_LABELS;

export interface WaitingThread {
  readonly thread: EnvironmentThreadShell;
  readonly reason: WaitReason;
  readonly since: number;
}

export interface Board {
  /** Questions and approvals first, then plans and errors, each with the longest wait first. */
  readonly waiting: ReadonlyArray<WaitingThread>;
  readonly running: ReadonlyArray<EnvironmentThreadShell>;
  readonly finished: ReadonlyArray<EnvironmentThreadShell>;
}

export const shellKey = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

const parsed = (value: string | null | undefined) => {
  const at = value ? Date.parse(value) : Number.NaN;
  return Number.isNaN(at) ? null : at;
};

export const finishedAt = (thread: EnvironmentThreadShell) =>
  parsed(thread.latestRun?.completedAt) ?? parsed(thread.updatedAt) ?? 0;

export const startedAt = (thread: EnvironmentThreadShell) =>
  parsed(thread.latestRun?.startedAt) ?? parsed(thread.latestRun?.requestedAt);

function waitReason(thread: EnvironmentThreadShell): WaitReason | null {
  const request = resolveThreadRequest(thread);
  if (request !== null) return request;
  if (thread.settledOverride === "settled" || isThreadWorking(thread)) return null;
  if (hasUnseenRunFailure(thread)) return "failed";
  return thread.interactionMode === "plan" && thread.hasActionableProposedPlan ? "plan" : null;
}

function waitingSince(thread: EnvironmentThreadShell): number {
  const asked = thread.source.pendingRuntimeRequest?.createdAt;
  if (asked !== undefined) return DateTime.toEpochMillis(asked);
  return parsed(thread.pendingUserInputAt) ?? finishedAt(thread);
}

const isLater = ({ reason }: WaitingThread) => reason === "failed" || reason === "plan";

export function sortBoard(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  hiddenEnvironmentIds: ReadonlyArray<EnvironmentId>,
  now: number,
): Board {
  const waiting: Array<WaitingThread> = [];
  const running: Array<EnvironmentThreadShell> = [];
  const finished: Array<EnvironmentThreadShell> = [];
  const nowIso = new Date(now).toISOString();
  for (const thread of threads) {
    if (!isListedThreadLineage(thread.lineage) || thread.archivedAt !== null) continue;
    if (thread.deletedAt !== null || hiddenEnvironmentIds.includes(thread.environmentId)) continue;
    if (effectiveSnoozed(thread, { now: nowIso })) continue;
    const reason = waitReason(thread);
    if (reason !== null) waiting.push({ thread, reason, since: waitingSince(thread) });
    else if (isThreadWorking(thread)) running.push(thread);
    else if (
      thread.settledOverride !== "settled" &&
      thread.latestRun?.completedAt &&
      now - finishedAt(thread) < FINISHED_FOR_MS
    ) {
      finished.push(thread);
    }
  }
  return {
    waiting: waiting.toSorted(
      (a, b) => Number(isLater(a)) - Number(isLater(b)) || a.since - b.since,
    ),
    running: running.toSorted((a, b) => (startedAt(a) ?? 0) - (startedAt(b) ?? 0)),
    finished: finished.toSorted((a, b) => finishedAt(b) - finishedAt(a)),
  };
}

/** The first one waiting, or the one after the chat that is open if that is waiting too. */
export function nextWaiting(
  waiting: ReadonlyArray<WaitingThread>,
  openKey: string | null,
): EnvironmentThreadShell | null {
  const index = waiting.findIndex(({ thread }) => shellKey(thread) === openKey);
  return waiting[(index + 1) % waiting.length]?.thread ?? null;
}
