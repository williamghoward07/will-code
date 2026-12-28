import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, USAGE_CONTRACT_VERSION, UsageDay } from "@t3tools/contracts";
import { type LimitPace, paceOf, paceRemainingPercent } from "@t3tools/shared/usageLimits";
import { mergeUsage } from "@t3tools/shared/usageMerge";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { fullAllowance } from "./burnModel";

/**
 * What Will's plan came to across both computers, used until there is enough to measure.
 * shortcut: a much smaller plan would never be measured, so update these if the plan changes.
 */
const TYPICAL_TOKENS = { session: 116_000_000, weekly: 658_000_000 } as const;
type WindowKind = keyof typeof TYPICAL_TOKENS;

const MEASURE_FROM_PERCENT = 5;
const MEASURE_EVERY_MS = 10 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

export interface AllowanceWindow {
  readonly kind: WindowKind;
  readonly usedPercent: number;
  readonly resetsAt: number | null;
  readonly startsAt: number | null;
  /** How much of its time has gone, 0 to 100. */
  readonly timeGone: number | null;
  readonly pace: LimitPace | null;
}

export interface Limits {
  readonly windows: ReadonlyArray<AllowanceWindow>;
  /** The one that runs out before it resets at this speed, soonest first, if any does. */
  readonly runsOut: { readonly kind: WindowKind; readonly ms: number } | null;
}

function soonestOut(
  windows: ReadonlyArray<AllowanceWindow>,
  tokensOf: (kind: WindowKind) => number,
  rate: number,
  now: number,
): Limits["runsOut"] {
  if (rate <= 0) return null;
  const running = windows.flatMap(({ kind, usedPercent, resetsAt }) => {
    const ms = ((tokensOf(kind) * (1 - usedPercent / 100)) / rate) * 1000;
    return resetsAt !== null && now + ms >= resetsAt ? [] : [{ kind, ms }];
  });
  return running.toSorted((a, b) => a.ms - b.ms)[0] ?? null;
}

function readWindows(environmentId: EnvironmentId, now: number): ReadonlyArray<AllowanceWindow> {
  const providers = appAtomRegistry.get(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const limits = providers.find(
    (provider) => provider.driver === "claudeAgent" && provider.usageLimits?.windows.length,
  )?.usageLimits;
  return (limits?.windows ?? []).flatMap((window): ReadonlyArray<AllowanceWindow> => {
    if ((window.kind !== "session" && window.kind !== "weekly") || window.modelIds?.length) {
      return [];
    }
    const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : null;
    const minutes = window.windowDurationMins;
    const timeLeft = paceRemainingPercent(window, now);
    return [
      {
        kind: window.kind,
        usedPercent: window.usedPercent,
        resetsAt,
        startsAt: resetsAt !== null && minutes ? resetsAt - minutes * 60_000 : null,
        timeGone: timeLeft === null ? null : 100 - timeLeft,
        pace: paceOf(window, now),
      },
    ];
  });
}

const dayOf = (at: number) => UsageDay.make(new Date(at).toLocaleDateString("en-CA"));

/** Claude tokens used since then on every computer, because the percentage used covers them all. */
async function tokensSince(
  environmentIds: ReadonlyArray<EnvironmentId>,
  startsAt: number,
  now: number,
): Promise<number> {
  const hourly = now - startsAt < DAY_MS;
  const answers = await Promise.all(
    environmentIds.map(async (environmentId) => {
      const result = await executeAtomQuery(
        appAtomRegistry,
        serverEnvironment.usageSummary({
          environmentId,
          input: {
            sinceDay: dayOf(startsAt),
            untilDay: dayOf(now),
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            ...(hourly
              ? {
                  resolution: "hour" as const,
                  sinceTime: new Date(startsAt).toISOString(),
                  untilTime: new Date(now).toISOString(),
                }
              : {}),
          },
        }),
        { reportFailure: false },
      );
      return result._tag === "Success"
        ? [{ environmentId, label: environmentId, summary: result.value }]
        : [];
    }),
  );
  const merged = mergeUsage(answers.flat(), USAGE_CONTRACT_VERSION);
  return merged.providers.find(({ provider }) => provider === "claude")?.totalTokens ?? 0;
}

/** Works out how many tokens each allowance holds: tokens used so far over the percentage used. */
export function createAllowance() {
  const measured = new Map<WindowKind, number>();
  let measuredAt = 0;
  const tokensOf = (kind: WindowKind) => measured.get(kind) ?? TYPICAL_TOKENS[kind];

  return {
    limits: (environmentId: EnvironmentId, rate: number, now: number): Limits => {
      const windows = readWindows(environmentId, now);
      return { windows, runsOut: soonestOut(windows, tokensOf, rate, now) };
    },
    measure: async (
      environmentId: EnvironmentId,
      environmentIds: ReadonlyArray<EnvironmentId>,
      now: number,
    ) => {
      if (now - measuredAt < MEASURE_EVERY_MS) return;
      measuredAt = now;
      for (const window of readWindows(environmentId, now)) {
        if (window.startsAt === null || window.usedPercent < MEASURE_FROM_PERCENT) continue;
        const tokens = await tokensSince(environmentIds, window.startsAt, now);
        const full = fullAllowance(tokens, window.usedPercent, TYPICAL_TOKENS[window.kind]);
        if (full !== null) measured.set(window.kind, full);
      }
    },
  };
}
