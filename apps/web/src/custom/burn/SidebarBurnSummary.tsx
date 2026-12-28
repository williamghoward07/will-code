/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { useAtomMount } from "@effect/atom-react";
import { ChevronDownIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";

import type { TimeLeft } from "./allowance";
import { BurnDetails } from "./BurnDetails";
import { BurnDial } from "./BurnDial";
import { burnLevel, formatLasting, formatTokens, LEVELS, levelColor, totalOf } from "./burnModel";
import {
  burnTrackingAtom,
  clearReceipts,
  setBurnSplit,
  useBurnSnapshot,
  useBurnSplit,
  useReceipts,
} from "./burnStore";

function describeTimeLeft({ kind, ms, resetsAt }: TimeLeft): string {
  const allowance = kind === "session" ? "5-hour allowance" : "Weekly allowance";
  if (ms !== null) return `${allowance} lasts ${formatLasting(ms)} at this speed`;
  const reset =
    resetsAt === null
      ? ""
      : new Date(resetsAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `${allowance} lasts past its ${reset} reset`;
}

function Fold(props: {
  readonly label: string;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex h-6 w-full cursor-pointer items-center gap-1 rounded-md text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronDownIcon aria-hidden className={cn("size-3", !open && "-rotate-90")} />
        {props.label}
        <span className="ms-auto tabular-nums">{props.aside}</span>
      </button>
      {open ? props.children : null}
    </div>
  );
}

function LevelGuide(props: { readonly level: number; readonly sessionTokens: number }) {
  const lasts = (rate: number) => formatLasting((props.sessionTokens / rate) * 1000);
  return (
    <ol className="space-y-1 pb-1">
      {LEVELS.map(({ from, meaning }, index) => {
        const to = LEVELS[index + 1]?.from ?? null;
        const time =
          to === null
            ? `under ${lasts(from)}`
            : from === 0
              ? `over ${lasts(to)}`
              : `${lasts(to)} to ${lasts(from)}`;
        return (
          <li
            key={from}
            className={cn("flex gap-1.5 text-2xs", index + 1 === props.level && "font-semibold")}
          >
            <span
              className="w-4 shrink-0 text-end font-semibold tabular-nums"
              style={{ color: levelColor(index + 1) }}
            >
              {index + 1}
            </span>
            <span className="min-w-0 flex-1">
              {meaning}
              <span className="block text-3xs text-muted-foreground">
                {formatTokens(from)}
                {to === null ? "+" : ` to ${formatTokens(to)}`} t/s. A full 5 hours’ allowance lasts{" "}
                {time}.
              </span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function FinishedChats() {
  const receipts = useReceipts();
  if (receipts.length === 0) return null;
  return (
    <Fold label="Used by finished chats" aside={receipts.length}>
      <ul className="max-h-64 space-y-1.5 overflow-y-auto pb-1">
        {receipts.map((receipt) => (
          <li key={receipt.key} className="text-2xs">
            <span className="flex gap-1.5">
              <SharedTooltipTrigger
                render={<span className="min-w-0 flex-1 truncate font-medium" />}
                label={receipt.title}
              >
                {receipt.title}
              </SharedTooltipTrigger>
              <span className="shrink-0 font-medium tabular-nums">
                {formatTokens(receipt.tokens)}
              </span>
            </span>
            <span className="block text-3xs text-muted-foreground">
              {receipt.summary}
              {receipt.lastTaskTokens > 0 && receipt.lastTaskTokens < receipt.tokens * 0.95
                ? ` Last task: ${formatTokens(receipt.lastTaskTokens)}.`
                : null}
            </span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={clearReceipts}
        className="mb-1 block cursor-pointer rounded-sm px-0.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring text-3xs text-muted-foreground hover:text-foreground"
      >
        Clear list
      </button>
    </Fold>
  );
}

function RunningTotal() {
  const { all, now, sessionTokens, threads, timeLeft } = useBurnSnapshot();
  const split = useBurnSplit();
  const [open, setOpen] = useState(false);
  if (threads.size === 0) return null;
  return (
    <>
      <div className="flex items-center justify-between text-2xs text-muted-foreground">
        All running chats
        <ToggleGroup
          aria-label="Show the burn rate as"
          value={[split ? "split" : "total"]}
          onValueChange={(value) => {
            if (value[0]) setBurnSplit(value[0] === "split");
          }}
        >
          <Toggle value="total">Total</Toggle>
          <Toggle value="split">Split</Toggle>
        </ToggleGroup>
      </div>
      <BurnDial
        rate={all.rate}
        runningAgents={all.runningAgents}
        split={split}
        expanded={open}
        onToggle={() => setOpen(!open)}
      />
      {timeLeft === null ? null : (
        <p className="pt-0.5 text-center text-2xs text-muted-foreground">
          {describeTimeLeft(timeLeft)}
        </p>
      )}
      {open ? (
        <div className="space-y-1 py-1">
          <BurnDetails history={all.history} agents={all.agents} agentsLabel="Chats" now={now} />
          <Fold label="What each level means">
            <LevelGuide level={burnLevel(totalOf(all.rate)).level} sessionTokens={sessionTokens} />
          </Fold>
        </div>
      ) : null}
    </>
  );
}

/** Above the thread list: the speed of everything running, and what finished chats used. */
export function SidebarBurnSummary() {
  useAtomMount(burnTrackingAtom);
  return (
    <div data-burn-summary="" className="max-h-[40vh] shrink-0 overflow-y-auto px-2 pt-1">
      <RunningTotal />
      <FinishedChats />
    </div>
  );
}
