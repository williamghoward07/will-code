/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { useAtomMount } from "@effect/atom-react";
import { ChevronDownIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import type { AllowanceWindow, Limits } from "./allowance";
import { BurnChart } from "./BurnDetails";
import { formatLasting, formatShare, formatTokens, totalOf } from "./burnModel";
import { burnTrackingAtom, clearReceipts, useBurnSnapshot, useReceipts } from "./burnStore";
import { ChatDot, chatColor } from "./ChatColor";

const LIMIT_NAMES = { session: "5-hour", weekly: "Weekly" } as const;

function describeReset(resetsAt: number): string {
  return new Date(resetsAt).toLocaleString([], {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function LimitRow({ window }: { readonly window: AllowanceWindow }) {
  const { kind, pace, resetsAt, timeGone, usedPercent } = window;
  const used = `${Math.round(usedPercent)}%`;
  const details = [
    `${used} used`,
    timeGone === null ? null : `${timeGone}% of the time gone`,
    resetsAt === null ? null : `resets ${describeReset(resetsAt)}`,
  ]
    .filter((part) => part !== null)
    .join(", ");
  return (
    <SharedTooltipTrigger
      render={
        <div
          role="img"
          aria-label={`${LIMIT_NAMES[kind]} limit: ${details}`}
          className="flex items-center gap-1.5 text-2xs text-muted-foreground tabular-nums"
        />
      }
      label={details}
    >
      <span className="w-10 shrink-0">{LIMIT_NAMES[kind]}</span>
      <span className="relative h-1 flex-1 rounded-full bg-muted-foreground/20">
        <span
          className={cn(
            "absolute inset-y-0 left-0 rounded-full",
            pace === "ahead" ? "bg-warning" : "bg-muted-foreground/60",
          )}
          style={{ width: `${Math.min(100, usedPercent)}%` }}
        />
        {timeGone === null ? null : (
          <span
            className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style={{ left: `${timeGone}%` }}
          />
        )}
      </span>
      <span className="w-14 shrink-0 text-end">{used} used</span>
    </SharedTooltipTrigger>
  );
}

/** The mark on each bar is where even use would be by now. Past it, the limit is going too fast. */
function LimitsLeft({ limits }: { readonly limits: Limits }) {
  if (limits.windows.length === 0) return null;
  const { runsOut } = limits;
  return (
    <div className="pt-0.5">
      {limits.windows.map((window) => (
        <LimitRow key={window.kind} window={window} />
      ))}
      <p className="text-2xs text-muted-foreground">
        {runsOut === null
          ? "At this speed, neither runs out before it resets."
          : `At this speed, the ${LIMIT_NAMES[runsOut.kind].toLowerCase()} limit lasts ${formatLasting(runsOut.ms)}.`}
      </p>
    </div>
  );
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

interface RunningChat {
  readonly id: string;
  readonly name: string;
  readonly slot: number;
  readonly rate: number;
  readonly share: number;
  readonly estimated: boolean;
}

/** One bar for the speed of everything running, in a piece for each chat. */
function ChatShares({ chats }: { readonly chats: ReadonlyArray<RunningChat> }) {
  return (
    <span className="flex h-2 gap-0.5 overflow-hidden">
      {chats.every(({ rate }) => rate === 0) ? (
        <span className="flex-1 rounded-full bg-muted-foreground/20" />
      ) : (
        // In colour order, so neighbours stay easy to tell apart and pieces never swap places.
        chats
          .filter(({ rate }) => rate > 0)
          .toSorted((a, b) => a.slot - b.slot)
          .map((chat) => (
            <SharedTooltipTrigger
              key={chat.id}
              render={
                <span
                  className={cn("min-w-1 basis-0 rounded-full", chatColor(chat.slot))}
                  style={{ flexGrow: chat.share }}
                />
              }
              label={`${chat.name}: ${formatTokens(chat.rate)} t/s, ${formatShare(chat.share)}`}
            />
          ))
      )}
    </span>
  );
}

function ChatList({ chats }: { readonly chats: ReadonlyArray<RunningChat> }) {
  return (
    <ul className="max-h-48 space-y-0.5 overflow-y-auto">
      {chats
        .toSorted((a, b) => b.rate - a.rate)
        .map((chat) => (
          <li key={chat.id} className="flex items-center gap-1.5 text-2xs">
            <ChatDot slot={chat.slot} />
            <SharedTooltipTrigger
              render={<span className="min-w-0 flex-1 truncate" />}
              label={chat.name}
            >
              {chat.name}
            </SharedTooltipTrigger>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {chat.estimated ? "~" : ""}
              {formatTokens(chat.rate)} t/s
            </span>
            <span className="w-8 shrink-0 text-end tabular-nums">{formatShare(chat.share)}</span>
          </li>
        ))}
    </ul>
  );
}

function RunningTotal() {
  const { all, limits, now, threads } = useBurnSnapshot();
  const [open, setOpen] = useState(false);
  if (all.agents.length === 0) return null;
  const total = totalOf(all.rate);
  const chats = all.agents.map((agent): RunningChat => {
    const rate = totalOf(agent.rate);
    return {
      id: agent.id,
      name: agent.name,
      slot: threads.get(agent.id)?.slot ?? 0,
      rate,
      share: total === 0 ? 0 : rate / total,
      estimated: agent.estimated,
    };
  });
  const count = `${chats.length} ${chats.length === 1 ? "chat" : "chats"} running`;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${count}, using ${formatTokens(total)} tokens a second. Show each chat’s share`}
        onClick={() => setOpen(!open)}
        className="block w-full cursor-pointer rounded-md pb-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex items-baseline justify-between text-2xs text-muted-foreground">
          <span>
            <span className="font-semibold text-base text-foreground tabular-nums">
              {formatTokens(total)}
            </span>{" "}
            t/s
          </span>
          {count}
        </span>
        <ChatShares chats={chats} />
      </button>
      {limits === null ? null : <LimitsLeft limits={limits} />}
      {open ? (
        <div className="space-y-2 py-1.5">
          <ChatList chats={chats} />
          <BurnChart history={all.history} now={now} />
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
