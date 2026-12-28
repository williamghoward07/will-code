/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { BotIcon } from "lucide-react";
import type { CSSProperties } from "react";

import { cn } from "~/lib/utils";

import {
  burnLevel,
  formatTokens,
  LEVELS,
  levelColor,
  PART_KEYS,
  type PartKey,
  type TokenParts,
  totalOf,
} from "./burnModel";

export const PARTS: Record<PartKey, { readonly label: string; readonly color: string }> = {
  reread: { label: "Re-read", color: "oklch(0.65 0.13 255)" },
  input: { label: "New input", color: "oklch(0.76 0.14 75)" },
  output: { label: "Output", color: "oklch(0.65 0.18 320)" },
};

const BOX_WIDTH = 104;
// Levels crowd together and shrink with distance, as if printed on a wheel.
const WHEEL = [
  { x: 0, scale: 1, opacity: 1 },
  { x: 67, scale: 0.8, opacity: 0.6 },
  { x: 85, scale: 0.58, opacity: 0.35 },
  { x: 97, scale: 0.42, opacity: 0.18 },
  { x: 104, scale: 0.3, opacity: 0 },
] as const;
const SLIDE = "duration-500 ease-out motion-reduce:transition-none";

export function BurnDial(props: {
  readonly rate: TokenParts;
  readonly runningAgents: number;
  readonly split: boolean;
  readonly expanded: boolean;
  readonly onToggle: () => void;
}) {
  const rate = totalOf(props.rate);
  const { level, position, from, to } = burnLevel(rate);
  const needle = `calc(50% + ${(position - 0.5) * BOX_WIDTH}px)`;
  const agents = `${props.runningAgents} ${props.runningAgents === 1 ? "sub-agent" : "sub-agents"} running`;
  return (
    <button
      type="button"
      aria-expanded={props.expanded}
      aria-label={`Burn rate level ${level} of 10, ${formatTokens(rate)} tokens a second, ${agents}`}
      onClick={props.onToggle}
      className="flex w-full cursor-pointer items-center rounded-md text-foreground tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      style={{ "--burn": levelColor(level) } as CSSProperties}
    >
      <span aria-hidden className="relative block h-12 min-w-0 flex-1 overflow-hidden">
        <span
          className={cn(
            "absolute top-0 -translate-x-1/2 whitespace-nowrap font-semibold text-(--burn) text-3xs transition-[left,color]",
            SLIDE,
          )}
          style={{ left: needle }}
        >
          {formatTokens(rate)} t/s
        </span>
        <span
          className={cn(
            "absolute top-3.5 left-1/2 h-5.5 -translate-x-1/2 overflow-hidden rounded-md border border-(--burn) transition-[border-color]",
            SLIDE,
          )}
          style={{ width: BOX_WIDTH }}
        >
          <span
            className={cn("absolute inset-y-0 left-0 flex transition-[width]", SLIDE)}
            style={{ width: `${position * 100}%` }}
          >
            {props.split ? (
              PART_KEYS.map((key) => (
                <span
                  key={key}
                  className="h-full opacity-80"
                  // Re-reads are nearly everything, so the others keep a sliver you can see.
                  style={{
                    flex: `${props.rate[key]} 0 ${props.rate[key] > 0 ? 3 : 0}px`,
                    background: PARTS[key].color,
                  }}
                />
              ))
            ) : (
              <span className="h-full flex-1 bg-(--burn) opacity-30" />
            )}
          </span>
        </span>
        {LEVELS.map(({ from: start }, index) => {
          const distance = index + 1 - level;
          const place = WHEEL[Math.min(WHEEL.length - 1, Math.abs(distance))]!;
          return (
            <span
              key={start}
              className={cn(
                "absolute top-[25px] left-1/2 font-semibold text-base leading-none transition-[transform,opacity]",
                SLIDE,
              )}
              style={{
                transform: `translate(-50%, -50%) translateX(${Math.sign(distance) * place.x}px) scale(${place.scale})`,
                opacity: place.opacity,
              }}
            >
              {index + 1}
            </span>
          );
        })}
        <span
          className={cn(
            "absolute top-3 h-6.5 w-0.5 -translate-x-1/2 rounded-full bg-(--burn) transition-[left,background-color]",
            SLIDE,
          )}
          style={{ left: needle }}
        />
        <span
          className="absolute bottom-0 -translate-x-1/2 text-3xs text-muted-foreground leading-none"
          style={{ left: `calc(50% - ${BOX_WIDTH / 2}px)` }}
        >
          {formatTokens(from)}
        </span>
        <span
          className="absolute bottom-0 -translate-x-1/2 text-3xs text-muted-foreground leading-none"
          style={{ left: `calc(50% + ${BOX_WIDTH / 2}px)` }}
        >
          {to === null ? "max" : formatTokens(to)}
        </span>
      </span>
      {props.runningAgents > 0 ? (
        <span className="flex shrink-0 items-center gap-0.5 ps-1 text-2xs text-muted-foreground">
          <BotIcon aria-hidden className="size-3" />
          {props.runningAgents}
        </span>
      ) : null}
    </button>
  );
}
