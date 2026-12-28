export interface TokenParts {
  readonly reread: number;
  readonly input: number;
  readonly output: number;
}

export interface TokenEvent extends TokenParts {
  readonly at: number;
}

export const NO_TOKENS: TokenParts = { reread: 0, input: 0, output: 0 };

export const PART_KEYS = ["reread", "input", "output"] as const;
export type PartKey = (typeof PART_KEYS)[number];

export const totalOf = (parts: TokenParts) => parts.reread + parts.input + parts.output;

export const addParts = (a: TokenParts, b: TokenParts): TokenParts => ({
  reread: a.reread + b.reread,
  input: a.input + b.input,
  output: a.output + b.output,
});

export const scaleParts = (parts: TokenParts, by: number): TokenParts => ({
  reread: parts.reread * by,
  input: parts.input * by,
  output: parts.output * by,
});

/** Speeds are tokens a second, re-reads included. Taken from three weeks of Will's own sessions. */
export const LEVELS = [
  { from: 0, meaning: "Barely ticking over" },
  { from: 1_000, meaning: "Light: small edits, short chat" },
  { from: 2_500, meaning: "Easy: one chat, no helpers" },
  { from: 4_500, meaning: "Normal: one long chat" },
  { from: 6_500, meaning: "Brisk: one chat working hard" },
  { from: 9_000, meaning: "Like 1 or 2 sub-agents" },
  { from: 15_000, meaning: "Like 3 to 5 sub-agents" },
  { from: 30_000, meaning: "Like 6 to 10 sub-agents" },
  { from: 55_000, meaning: "Like 11 to 20 sub-agents" },
  { from: 100_000, meaning: "Like 20 to 30 sub-agents: frying it" },
] as const;

const TOP_LEVEL_SPAN = 60_000;

export interface BurnLevel {
  readonly level: number;
  /** How far through the level, 0 to 1. */
  readonly position: number;
  readonly from: number;
  /** The speed that starts the next level, or null at the top. */
  readonly to: number | null;
}

export function burnLevel(rate: number): BurnLevel {
  let index = LEVELS.length - 1;
  while (index > 0 && rate < LEVELS[index]!.from) index -= 1;
  const from = LEVELS[index]!.from;
  const to = LEVELS[index + 1]?.from ?? null;
  const span = to === null ? TOP_LEVEL_SPAN : to - from;
  return {
    level: index + 1,
    position: Math.min(1, Math.max(0, (rate - from) / span)),
    from,
    to,
  };
}

/** Green at level 1 through to red at level 10. */
export const levelColor = (level: number) => `oklch(0.7 0.17 ${145 - (level - 1) * 13})`;

export interface RequestUsage {
  readonly inputTokens?: number | undefined;
  readonly cachedInputTokens?: number | undefined;
  readonly outputTokens?: number | undefined;
}

export function usageParts(usage: RequestUsage): TokenParts {
  const reread = usage.cachedInputTokens ?? 0;
  return {
    reread,
    input: Math.max(0, (usage.inputTokens ?? 0) - reread),
    output: usage.outputTokens ?? 0,
  };
}

/**
 * Tokens a new reading adds. A provider reports one request at a time and repeats it as the reply
 * grows, so the same input means only the output moved; anything else is another request.
 */
export function addedByReading(previous: TokenParts | null, next: TokenParts): TokenParts {
  if (
    previous !== null &&
    previous.reread === next.reread &&
    previous.input === next.input &&
    next.output >= previous.output
  ) {
    return { reread: 0, input: 0, output: next.output - previous.output };
  }
  return next;
}

const RATE_WINDOW_MS = 120_000;
const MIN_RATE_WINDOW_MS = 60_000;
export const HISTORY_MS = 30 * 60_000;

/** Average speed over the last two minutes, so it fades to zero when requests stop. */
export function burnRate(
  events: ReadonlyArray<TokenEvent>,
  startedAt: number,
  now: number,
): TokenParts {
  let sum = NO_TOKENS;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]!;
    if (event.at > now - RATE_WINDOW_MS) sum = addParts(sum, event);
  }
  const window = Math.min(RATE_WINDOW_MS, Math.max(MIN_RATE_WINDOW_MS, now - startedAt));
  return scaleParts(sum, 1000 / window);
}

export function bucketHistory(
  events: ReadonlyArray<TokenEvent>,
  now: number,
  buckets = 30,
): ReadonlyArray<TokenParts> {
  const size = HISTORY_MS / buckets;
  const start = now - HISTORY_MS;
  const result: Array<TokenParts> = Array.from({ length: buckets }, () => NO_TOKENS);
  for (const event of events) {
    const index = Math.min(buckets - 1, Math.floor((event.at - start) / size));
    if (index >= 0) result[index] = addParts(result[index]!, event);
  }
  return result;
}

export interface TaskStep {
  readonly id: string;
  readonly text: string;
  readonly status: "pending" | "running" | "completed";
}

export interface NestedStep extends TaskStep {
  readonly depth: number;
}

const stepNumber = (text: string) => /^\s*(\d+(?:\.\d+)*)[.):]?\s/.exec(text)?.[1] ?? null;

/** Agents send a flat list; "3.1" marks a substep of "3". */
export function nestSteps(steps: ReadonlyArray<TaskStep>): ReadonlyArray<NestedStep> {
  return steps.map((step) => ({
    id: step.id,
    text: step.text,
    status: step.status,
    depth: Math.min(2, (stepNumber(step.text)?.split(".").length ?? 1) - 1),
  }));
}

/** Finished steps out of all steps, 0 to 1; one in progress counts half. Null without steps. */
export function stepProgress(steps: ReadonlyArray<TaskStep>): number | null {
  const numbers = steps.map((step) => stepNumber(step.text));
  // A step with substeps is measured by them, or it would count twice.
  const leaves = steps.filter((_, index) => {
    const own = numbers[index];
    return own == null || !numbers.some((other) => other?.startsWith(`${own}.`));
  });
  if (leaves.length === 0) return null;
  const done = leaves.reduce(
    (sum, step) => sum + (step.status === "completed" ? 1 : step.status === "running" ? 0.5 : 0),
    0,
  );
  return done / leaves.length;
}

export function formatTokens(tokens: number): string {
  if (tokens >= 9_950_000) return `${Math.round(tokens / 1_000_000)}M`;
  if (tokens >= 999_500) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 9_950) return `${Math.round(tokens / 1000)}k`;
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return `${Math.round(tokens)}`;
}

export function formatLasting(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return `${Math.floor(hours / 24)} days`;
  const rest = minutes % 60;
  return rest === 0 || hours >= 10 ? `${hours}h` : `${hours}h ${rest}m`;
}

export function formatShare(share: number): string {
  if (share > 0 && share < 0.01) return "<1%";
  return `${Math.round(share * 100)}%`;
}
