/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { useState } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

import {
  addParts,
  formatShare,
  formatTokens,
  NO_TOKENS,
  PART_KEYS,
  type PartKey,
  rateHistory,
  scaleTop,
  type TokenSource,
  totalOf,
} from "./burnModel";
import type { BurnAgent } from "./burnStore";

const PARTS: Record<PartKey, { readonly label: string; readonly color: string }> = {
  reread: { label: "Re-read", color: "oklch(0.65 0.13 255)" },
  input: { label: "New input", color: "oklch(0.76 0.14 75)" },
  output: { label: "Output", color: "oklch(0.65 0.18 320)" },
};

const CHART_HEIGHT = 72;
const LABEL_HEIGHT = 13;
/** Points on each side that a label covers. */
const LABEL_REACH = 8;

export function BurnChart(props: {
  readonly history: ReadonlyArray<TokenSource>;
  readonly now: number;
}) {
  const [hidden, setHidden] = useState<ReadonlySet<PartKey>>(new Set());
  const { span, rates } = rateHistory(props.history, props.now);
  const sum = props.history.flatMap(({ events }) => events).reduce(addParts, NO_TOKENS);
  const total = totalOf(sum);
  if (total === 0) {
    return <p className="text-2xs text-muted-foreground">No tokens counted yet.</p>;
  }

  const shown = PART_KEYS.filter((key) => !hidden.has(key));
  const heights = rates.map((bucket) => shown.reduce((height, key) => height + bucket[key], 0));
  const peak = Math.max(1, ...heights);
  const x = (index: number) => (index / (rates.length - 1)) * 100;
  const top = scaleTop(peak);
  const y = (value: number) => CHART_HEIGHT * (1 - value / top);
  const marks = [top, top / 2, 0];
  const bands = shown.map((key, position) => {
    const below = shown.slice(0, position);
    const base = rates.map((bucket) => below.reduce((height, other) => height + bucket[other], 0));
    const ceiling = rates.map((bucket, index) => base[index]! + bucket[key]);
    const line = ceiling.map((value, index) => `${x(index)},${y(value)}`);
    const floor = base.map((value, index) => `${x(index)},${y(value)}`).toReversed();
    // The label goes where its whole width has the most room inside the band, if any place does.
    let room = { index: 0, floor: 0, ceiling: 0 };
    for (let index = LABEL_REACH; index < rates.length - LABEL_REACH; index += 1) {
      const low = Math.max(...base.slice(index - LABEL_REACH, index + LABEL_REACH + 1));
      const high = Math.min(...ceiling.slice(index - LABEL_REACH, index + LABEL_REACH + 1));
      if (high - low > room.ceiling - room.floor) room = { index, floor: low, ceiling: high };
    }
    const thickness = ((room.ceiling - room.floor) / top) * CHART_HEIGHT;
    return {
      key,
      area: `M${line.join("L")}L${floor.join("L")}Z`,
      line: `M${line.join("L")}`,
      label:
        thickness >= LABEL_HEIGHT
          ? { left: x(room.index), top: y((room.floor + room.ceiling) / 2) }
          : null,
    };
  });

  return (
    <div>
      <div className="relative mt-1.5 ms-8" style={{ height: CHART_HEIGHT }}>
        {marks.map((mark) => (
          <div
            key={mark}
            className="absolute inset-x-0 border-border border-t"
            style={{ top: y(mark) }}
          >
            <span className="absolute end-full -translate-y-1/2 pe-1.5 text-3xs text-muted-foreground leading-none tabular-nums">
              {formatTokens(mark)}
            </span>
          </div>
        ))}
        <svg
          aria-hidden
          className="absolute inset-0 size-full"
          viewBox={`0 0 100 ${CHART_HEIGHT}`}
          preserveAspectRatio="none"
        >
          {bands.map((band) => (
            <g key={band.key}>
              <path d={band.area} fill={PARTS[band.key].color} fillOpacity={0.45} />
              <path
                d={band.line}
                fill="none"
                stroke={PARTS[band.key].color}
                strokeWidth={1.25}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
        </svg>
        {bands.map((band) =>
          band.label === null ? null : (
            <span
              key={band.key}
              aria-hidden
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-medium text-3xs text-foreground"
              style={{ left: `${band.label.left}%`, top: band.label.top }}
            >
              {PARTS[band.key].label} {formatShare(sum[band.key] / total)}
            </span>
          ),
        )}
      </div>
      <div className="ms-8 mt-1 flex justify-between text-3xs text-muted-foreground">
        <span>{Math.round(span / 60_000)} min ago</span>
        <span>peak {formatTokens(peak)} t/s</span>
        <span>now</span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5">
        {PART_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={!hidden.has(key)}
            onClick={() => {
              const next = new Set(hidden);
              if (!next.delete(key)) next.add(key);
              if (next.size < PART_KEYS.length) setHidden(next);
            }}
            className={cn(
              "flex cursor-pointer items-center gap-1 rounded-sm px-0.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring text-3xs tabular-nums hover:text-foreground",
              hidden.has(key) ? "text-muted-foreground line-through opacity-60" : "text-foreground",
            )}
          >
            <span
              aria-hidden
              className="size-1.5 rounded-full"
              style={{ background: PARTS[key].color }}
            />
            {PARTS[key].label} {formatShare(sum[key] / total)}
          </button>
        ))}
      </div>
    </div>
  );
}

function AgentRow({ agent }: { readonly agent: BurnAgent }) {
  const rate = totalOf(agent.rate);
  const about = agent.estimated ? "~" : "";
  return (
    <li className="flex items-center gap-1.5 text-2xs">
      <span
        aria-hidden
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          agent.running ? "bg-info" : "bg-muted-foreground/40",
        )}
      />
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              className={cn("min-w-0 flex-1 truncate", !agent.running && "text-muted-foreground")}
            />
          }
        >
          {agent.name}
        </TooltipTrigger>
        <TooltipPopup side="right">{agent.name}</TooltipPopup>
      </Tooltip>
      <span className="shrink-0 text-muted-foreground tabular-nums">
        {rate >= 1 ? `${about}${formatTokens(rate)} t/s` : agent.running ? "quiet" : "done"}
      </span>
      <span className="w-9 shrink-0 text-end tabular-nums">
        {agent.total === null ? "–" : `${about}${formatTokens(totalOf(agent.total))}`}
      </span>
    </li>
  );
}

export function BurnDetails(props: {
  readonly history: ReadonlyArray<TokenSource>;
  readonly agents: ReadonlyArray<BurnAgent>;
  readonly now: number;
}) {
  return (
    <div className="space-y-2">
      <BurnChart history={props.history} now={props.now} />
      <div>
        <div className="mb-0.5 flex justify-between text-3xs text-muted-foreground">
          <span>Agents</span>
          <span>Speed and tokens used</span>
        </div>
        <ul className="max-h-48 space-y-0.5 overflow-y-auto">
          {props.agents.map((agent) => (
            <AgentRow key={agent.id} agent={agent} />
          ))}
        </ul>
        {props.agents.some((agent) => agent.estimated) ? (
          <p className="mt-0.5 text-3xs text-muted-foreground">
            ~ is an estimate: that agent’s own count can’t be read.
          </p>
        ) : null}
      </div>
    </div>
  );
}
