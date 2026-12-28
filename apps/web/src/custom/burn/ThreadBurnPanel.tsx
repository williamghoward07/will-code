/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { BurnDetails } from "./BurnDetails";
import { BurnDial } from "./BurnDial";
import { burnLevel, formatShare, LEVELS, type NestedStep, totalOf } from "./burnModel";
import { type ThreadBurn, useBurnSnapshot, useBurnSplit, useThreadBurn } from "./burnStore";

function Steps({ steps }: { readonly steps: ReadonlyArray<NestedStep> }) {
  return (
    <ol className="max-h-56 space-y-0.5 overflow-y-auto py-1">
      {steps.map((step) => (
        <li
          key={step.id}
          className={cn(
            "flex gap-1.5 text-2xs",
            step.status === "running" ? "font-medium text-foreground" : "text-muted-foreground",
          )}
          style={{ paddingInlineStart: step.depth * 12 }}
        >
          <span
            aria-hidden
            className={cn(
              "mt-1 size-2 shrink-0 rounded-full border",
              step.status === "completed"
                ? "border-success bg-success"
                : step.status === "running"
                  ? "border-info bg-info/30"
                  : "border-muted-foreground/50",
            )}
          />
          <span className="min-w-0 break-words">
            {step.text}
            <span className="sr-only">
              {step.status === "completed"
                ? ", done"
                : step.status === "running"
                  ? ", in progress"
                  : ", not started"}
            </span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function ProgressBar(props: {
  readonly progress: number;
  readonly steps: ReadonlyArray<NestedStep>;
}) {
  const [open, setOpen] = useState(false);
  const percent = formatShare(props.progress);
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${percent} through its steps`}
        onClick={() => setOpen(!open)}
        className="flex h-5 w-full cursor-pointer items-center gap-1.5 rounded-md text-2xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
          <span
            className="block h-full rounded-full bg-info transition-[width] duration-500 motion-reduce:transition-none"
            style={{ width: `${props.progress * 100}%` }}
          />
        </span>
        <span className="tabular-nums">{percent}</span>
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3 text-muted-foreground", !open && "-rotate-90")}
        />
      </button>
      {open ? <Steps steps={props.steps} /> : null}
    </div>
  );
}

function ThreadDetails({ burn }: { readonly burn: ThreadBurn }) {
  const { now } = useBurnSnapshot();
  return (
    <div className="space-y-1.5 py-1">
      <p className="text-2xs text-muted-foreground">
        {LEVELS[burnLevel(totalOf(burn.rate)).level - 1]!.meaning}
      </p>
      <BurnDetails history={burn.history} agents={burn.agents} agentsLabel="Agents" now={now} />
    </div>
  );
}

/** Under a running thread's row: how far through its steps it is, and how fast it uses tokens. */
export function ThreadBurnPanel({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const burn = useThreadBurn(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)));
  const split = useBurnSplit();
  const [open, setOpen] = useState(false);
  if (burn === null) return null;
  const working = isThreadWorking(thread);
  if (!working && burn.progress === null) return null;
  return (
    <div
      data-burn-panel=""
      className="px-(--sidebar-row-content-inset) pb-1.5"
      // The row is draggable, and a press in here is not a drag.
      onPointerDown={(event) => event.stopPropagation()}
    >
      {burn.progress === null ? null : <ProgressBar progress={burn.progress} steps={burn.steps} />}
      {working ? (
        <BurnDial
          rate={burn.rate}
          runningAgents={burn.runningAgents}
          split={split}
          expanded={open}
          onToggle={() => setOpen(!open)}
        />
      ) : null}
      {working && open ? <ThreadDetails burn={burn} /> : null}
    </div>
  );
}
