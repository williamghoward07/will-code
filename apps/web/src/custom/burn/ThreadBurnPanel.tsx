/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useState } from "react";

import { BurnDetails } from "./BurnDetails";
import { formatTokens, totalOf } from "./burnModel";
import { type ThreadBurn, useBurnSnapshot, useThreadBurn } from "./burnStore";
import { ChatDot } from "./ChatColor";
import { StepProgress } from "./StepProgress";

function ThreadDetails({ burn }: { readonly burn: ThreadBurn }) {
  const { now } = useBurnSnapshot();
  return (
    <div className="py-1">
      <BurnDetails history={burn.history} agents={burn.agents} now={now} />
    </div>
  );
}

/** Under a running thread's row: how far through its steps it is, and how fast it uses tokens. */
export function ThreadBurnPanel({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const burn = useThreadBurn(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)));
  const [open, setOpen] = useState(false);
  if (burn === null) return null;
  const working = isThreadWorking(thread);
  if (!working && burn.progress === null) return null;
  const rate = formatTokens(totalOf(burn.rate));
  const speed = working ? (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`Using ${rate} tokens a second`}
      onClick={() => setOpen(!open)}
      className="flex h-5 min-w-15 shrink-0 cursor-pointer items-center justify-end gap-1 rounded-md text-2xs text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {burn.slot === null ? null : <ChatDot slot={burn.slot} />}
      {rate} t/s
    </button>
  ) : null;
  return (
    <div
      data-burn-panel=""
      className="px-(--sidebar-row-content-inset) pb-2"
      // The row is draggable, and a press in here is not a drag.
      onPointerDown={(event) => event.stopPropagation()}
    >
      {burn.progress === null ? (
        <div className="flex items-center justify-between text-2xs text-muted-foreground">
          No step list
          {speed}
        </div>
      ) : (
        <StepProgress progress={burn.progress} steps={burn.steps} aside={speed} />
      )}
      {working && open ? <ThreadDetails burn={burn} /> : null}
    </div>
  );
}
