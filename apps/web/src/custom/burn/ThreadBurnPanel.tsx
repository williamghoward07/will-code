/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useState } from "react";

import { BurnDetails } from "./BurnDetails";
import { BurnDial } from "./BurnDial";
import { burnLevel, LEVELS, totalOf } from "./burnModel";
import { type ThreadBurn, useBurnSnapshot, useBurnSplit, useThreadBurn } from "./burnStore";
import { StepProgress } from "./StepProgress";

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
      {burn.progress === null ? null : <StepProgress progress={burn.progress} steps={burn.steps} />}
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
