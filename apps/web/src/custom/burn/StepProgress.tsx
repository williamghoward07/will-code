/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { ChevronDownIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import { formatShare, type StepGroup, type StepPart } from "./burnModel";

const STATUS_WORDS = {
  completed: "done",
  running: "in progress",
  pending: "not started",
} as const;

/** One step's length of the bar, filled as far as the step has got. */
function Segment(props: {
  readonly part: StepPart;
  readonly vertical?: boolean;
  readonly thin?: boolean;
}) {
  const { progress, status } = props.part;
  const size = `${progress * 100}%`;
  return (
    <span
      aria-hidden
      className={cn(
        "block shrink-0 overflow-hidden rounded-full bg-muted-foreground/20",
        props.vertical ? "self-stretch" : "h-1.5 min-w-0.5 flex-1",
        props.vertical && (props.thin ? "w-0.5" : "w-1"),
      )}
    >
      <span
        className={cn(
          "block rounded-full transition-all duration-500 ease-out motion-reduce:transition-none",
          status === "completed" ? "bg-success" : "bg-info",
          !props.vertical && "h-full",
          props.vertical && "w-full",
        )}
        style={props.vertical ? { height: size } : { width: size }}
      />
    </span>
  );
}

const textClassName = (status: StepPart["status"]) =>
  status === "running" ? "text-foreground" : "text-muted-foreground";

function StepText({ part }: { readonly part: StepPart }) {
  return (
    <>
      {part.number === null ? null : (
        <span className="shrink-0 text-muted-foreground tabular-nums">{part.number}</span>
      )}
      <span className="min-w-0 flex-1 break-words text-start">
        {part.label}
        <span className="sr-only">, {STATUS_WORDS[part.status]}</span>
      </span>
    </>
  );
}

function StepRow({ group }: { readonly group: StepGroup }) {
  // Follows the step until you choose: open while there is work in it, folded once it is done.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const { substeps, status } = group;
  const open = chosen ?? status === "running";
  const done = substeps.filter((step) => step.status === "completed").length;
  const rowClassName = cn(
    "flex w-full gap-1.5 rounded-sm text-2xs",
    textClassName(status),
    status === "running" && "font-medium",
  );
  return (
    <li className="flex gap-2">
      <Segment part={group} vertical />
      <div className="min-w-0 flex-1 py-0.5">
        {substeps.length === 0 ? (
          <div className={rowClassName}>
            <StepText part={group} />
          </div>
        ) : (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setChosen(!open)}
            className={cn(
              rowClassName,
              "cursor-pointer outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            )}
          >
            <StepText part={group} />
            <span className="shrink-0 font-normal text-muted-foreground tabular-nums">
              {done}/{substeps.length}
            </span>
            <ChevronDownIcon
              aria-hidden
              className={cn("mt-0.5 size-3 shrink-0 text-muted-foreground", !open && "-rotate-90")}
            />
          </button>
        )}
        {open && substeps.length > 0 ? (
          <ol className="mt-1 space-y-0.5">
            {substeps.map((step) => (
              <li key={step.id} className="flex gap-1.5">
                <Segment part={step} vertical thin />
                <span
                  className={cn("flex min-w-0 flex-1 gap-1.5 text-2xs", textClassName(step.status))}
                >
                  <StepText part={step} />
                </span>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </li>
  );
}

/** What is being done now: the one substep under way, or the step when several are. */
function CurrentStep({ steps }: { readonly steps: ReadonlyArray<StepGroup> }) {
  const index = steps.findIndex((step) => step.status === "running");
  const step = steps[index];
  if (step === undefined) return null;
  const underWay = step.substeps.filter((substep) => substep.status === "running");
  const { label } = underWay.length === 1 ? underWay[0]! : step;
  return (
    <p className="flex gap-1.5 text-2xs text-muted-foreground">
      <span className="shrink-0 tabular-nums">
        {index + 1}/{steps.length}
      </span>
      <SharedTooltipTrigger render={<span className="min-w-0 flex-1 truncate" />} label={label}>
        {label}
      </SharedTooltipTrigger>
    </p>
  );
}

/**
 * Closed, a bar with a segment for each step. Open, the same bar runs down the left with each
 * segment beside its step.
 */
export function StepProgress(props: {
  readonly progress: number;
  readonly steps: ReadonlyArray<StepGroup>;
  /** Shown at the end of the bar's line. */
  readonly aside: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const percent = formatShare(props.progress);
  const done = props.steps.filter((step) => step.status === "completed").length;
  return (
    <div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${percent} through its steps, ${done} of ${props.steps.length} done`}
          onClick={() => setOpen(!open)}
          className="flex h-5 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md text-2xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {open ? (
            <span className="flex-1 text-start text-muted-foreground">
              {done} of {props.steps.length} steps done
            </span>
          ) : (
            <span className="flex min-w-0 flex-1 gap-0.5">
              {props.steps.map((step) => (
                <Segment key={step.id} part={step} />
              ))}
            </span>
          )}
          <span className="font-medium tabular-nums">{percent}</span>
        </button>
        {props.aside}
      </div>
      {open ? (
        <ol className="flex flex-col gap-0.5 pt-0.5 pb-1.5">
          {props.steps.map((step) => (
            <StepRow key={step.id} group={step} />
          ))}
        </ol>
      ) : (
        <CurrentStep steps={props.steps} />
      )}
    </div>
  );
}
