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

const scaleParts = (parts: TokenParts, by: number): TokenParts => ({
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

const MIN_CHART_MS = 3 * 60_000;

/** The dial's own two-minute average at points through the history, so the line ends at the dial. */
export function rateHistory(events: ReadonlyArray<TokenEvent>, now: number, points = 40) {
  const first = events.reduce((earliest, event) => Math.min(earliest, event.at), now);
  const span = Math.min(HISTORY_MS, Math.max(MIN_CHART_MS, now - first));
  const start = now - span;
  const rates = Array.from({ length: points }, (_, index) =>
    burnRate(
      events.filter((event) => event.at <= start + (span * index) / (points - 1)),
      first,
      start + (span * index) / (points - 1),
    ),
  );
  return { span, rates };
}

export interface TaskStep {
  readonly id: string;
  readonly text: string;
  readonly status: "pending" | "running" | "completed";
}

export interface StepPart {
  readonly id: string;
  readonly number: string | null;
  readonly label: string;
  readonly status: TaskStep["status"];
  /** 0 to 1. */
  readonly progress: number;
}

export interface StepGroup extends StepPart {
  readonly substeps: ReadonlyArray<StepPart>;
}

const STATUS_PROGRESS = { pending: 0, running: 0.5, completed: 1 } as const;

const average = (parts: ReadonlyArray<StepPart>) =>
  parts.reduce((sum, part) => sum + part.progress, 0) / parts.length;

function toPart(step: TaskStep): StepPart {
  const match = /^\s*(\d+(?:\.\d+)*)[.):]?\s+(.+)$/s.exec(step.text);
  return {
    id: step.id,
    number: match?.[1] ?? null,
    label: match?.[2] ?? step.text,
    status: step.status,
    progress: STATUS_PROGRESS[step.status],
  };
}

/**
 * Agents send a flat list in which "3.1" marks a substep of "3". A step with substeps is measured
 * by them, however many run at once. A chat keeps adding to one list, so the newest "1" starts the
 * current task and anything before it is an earlier one.
 */
export function groupSteps(steps: ReadonlyArray<TaskStep>): ReadonlyArray<StepGroup> {
  const all = steps.map(toPart);
  const parts = all.slice(
    Math.max(
      0,
      all.findLastIndex((part) => part.number === "1"),
    ),
  );
  const numbers = new Set(parts.map((part) => part.number));
  const parentOf = (part: StepPart) => {
    const top = part.number?.split(".")[0] ?? null;
    return top !== part.number && numbers.has(top) ? top : null;
  };
  return parts
    .filter((part) => parentOf(part) === null)
    .map((part) => {
      const substeps =
        part.number === null ? [] : parts.filter((other) => parentOf(other) === part.number);
      if (substeps.length === 0 || part.status === "completed") return { ...part, substeps };
      const progress = average(substeps);
      const started = part.status === "running" || progress > 0;
      return {
        ...part,
        substeps,
        progress,
        status: progress === 1 ? "completed" : started ? "running" : "pending",
      };
    });
}

/** Every main step is an equal share of the whole. Null without steps. */
export const stepProgress = (groups: ReadonlyArray<StepGroup>) =>
  groups.length === 0 ? null : average(groups);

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

/** What a task's own sub-agents used, by the provider's count and by ours. */
export interface HelperCounts {
  reported: number;
  counted: number;
}

/**
 * One figure for each task, by when it began. The two counts cover the same agents, but an agent
 * still going when the next task starts is reported there and counted where it began.
 */
export function helperTokensByTask(
  tasks: ReadonlyMap<string, HelperCounts>,
): Array<readonly [task: string, tokens: number]> {
  let unreported = 0;
  return [...tasks]
    .toSorted(([a], [b]) => Number(a) - Number(b))
    .map(([task, { reported, counted }]) => {
      const late = Math.min(unreported, Math.max(0, reported - counted));
      unreported += Math.max(0, counted - reported) - late;
      return [task, Math.max(reported, counted) - late] as const;
    });
}

/**
 * How many tokens an allowance holds, or null when far fewer were found than usual: some were then
 * used where they cannot be seen, such as on a computer that is asleep.
 */
export function fullAllowance(tokens: number, usedPercent: number, usual: number): number | null {
  const full = (tokens / usedPercent) * 100;
  return full < usual * 0.7 ? null : full;
}
