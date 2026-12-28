import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, UsageDay } from "@t3tools/contracts";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";

/** Used until there is enough real usage to measure: roughly what Will's plan came to. */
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
}

export interface TimeLeft {
  readonly kind: WindowKind;
  /** When the allowance runs out at this speed, or null when it resets first. */
  readonly ms: number | null;
  readonly resetsAt: number | null;
}

/** The allowance that runs out first at this speed. */
export function timeLeft(
  windows: ReadonlyArray<AllowanceWindow>,
  tokensOf: (kind: WindowKind) => number,
  rate: number,
  now: number,
): TimeLeft | null {
  if (rate <= 0 || windows.length === 0) return null;
  const all = windows.map((window): TimeLeft & { readonly runsOut: number } => {
    const runsOut = ((tokensOf(window.kind) * (1 - window.usedPercent / 100)) / rate) * 1000;
    const outlasts = window.resetsAt !== null && now + runsOut >= window.resetsAt;
    return {
      kind: window.kind,
      ms: outlasts ? null : runsOut,
      resetsAt: window.resetsAt,
      runsOut,
    };
  });
  const first = all.toSorted(
    (a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity) || a.runsOut - b.runsOut,
  )[0]!;
  return { kind: first.kind, ms: first.ms, resetsAt: first.resetsAt };
}

function readWindows(environmentId: EnvironmentId): ReadonlyArray<AllowanceWindow> {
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
    return [
      {
        kind: window.kind,
        usedPercent: window.usedPercent,
        resetsAt,
        startsAt: resetsAt !== null && minutes ? resetsAt - minutes * 60_000 : null,
      },
    ];
  });
}

const dayOf = (at: number) => UsageDay.make(new Date(at).toLocaleDateString("en-CA"));

async function tokensSince(
  environmentId: EnvironmentId,
  startsAt: number,
  now: number,
): Promise<number | null> {
  const hourly = now - startsAt < DAY_MS;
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
  if (result._tag !== "Success") return null;
  let sum = 0;
  for (const { provider, totals } of result.value.buckets) {
    if (provider !== "claude") continue;
    sum +=
      totals.uncachedInputTokens +
      totals.cachedInputTokens +
      totals.cacheCreationTokens +
      totals.outputTokens;
  }
  return sum > 0 ? sum : null;
}

/** Works out how many tokens each allowance holds: tokens used so far over the percentage used. */
export function createAllowance() {
  const measured = new Map<WindowKind, number>();
  let measuredAt = 0;
  const tokensOf = (kind: WindowKind) => measured.get(kind) ?? TYPICAL_TOKENS[kind];

  return {
    sessionTokens: () => tokensOf("session"),
    timeLeft: (environmentId: EnvironmentId, rate: number, now: number) =>
      timeLeft(readWindows(environmentId), tokensOf, rate, now),
    measure: async (environmentId: EnvironmentId, now: number) => {
      if (now - measuredAt < MEASURE_EVERY_MS) return;
      measuredAt = now;
      for (const window of readWindows(environmentId)) {
        if (window.startsAt === null || window.usedPercent < MEASURE_FROM_PERCENT) continue;
        const tokens = await tokensSince(environmentId, window.startsAt, now);
        if (tokens !== null) measured.set(window.kind, (tokens / window.usedPercent) * 100);
      }
    },
  };
}
