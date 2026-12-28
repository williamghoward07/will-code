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
  const age = now - startedAt;
  const window =
    age < 0 ? RATE_WINDOW_MS : Math.min(RATE_WINDOW_MS, Math.max(MIN_RATE_WINDOW_MS, age));
  return scaleParts(sum, 1000 / window);
}

const MIN_CHART_MS = 3 * 60_000;

/** One agent's tokens. A new agent's speed is averaged over less time, so its start is needed. */
export interface TokenSource {
  readonly startedAt: number;
  readonly events: ReadonlyArray<TokenEvent>;
}

/** The speeds shown beside the chats, added up at points through the history. */
export function rateHistory(sources: ReadonlyArray<TokenSource>, now: number, points = 40) {
  const first = sources.reduce(
    (earliest, { events }) => events.reduce((least, event) => Math.min(least, event.at), earliest),
    now,
  );
  const span = Math.min(HISTORY_MS, Math.max(MIN_CHART_MS, now - first));
  const start = now - span;
  const rates = Array.from({ length: points }, (_, index) => {
    const at = start + (span * index) / (points - 1);
    return sources.reduce(
      (sum, { events, startedAt }) =>
        addParts(
          sum,
          burnRate(
            events.filter((event) => event.at <= at),
            startedAt,
            at,
          ),
        ),
      NO_TOKENS,
    );
  });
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

/** The lowest top for a chart's scale that fits the peak and halves to a round number too. */
export function scaleTop(peak: number): number {
  const unit = 10 ** Math.floor(Math.log10(Math.max(peak, 1)));
  const top = [1, 1.2, 1.6, 2, 3, 4, 5, 6, 8, 10].find((step) => step * unit >= peak) ?? 10;
  return Math.max(2, Math.round(top * unit));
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
