/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { useRouter } from "@tanstack/react-router";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useQuietThreadShells } from "~/state/entities";
import { useUiStateStore } from "~/uiStateStore";

import { type Board, sortBoard } from "./attention";
import { NEXT_WAITING_SHORTCUT, openNextWaiting } from "./openWaiting";

export function useBoard(): Board {
  const threads = useQuietThreadShells();
  const hidden = useUiStateStore((store) => store.sidebarExcludedEnvironmentIds);
  return sortBoard(threads, hidden, Date.parse(`${useNowMinute()}:00.000Z`));
}

/** Counts every project, also those the open space leaves out. */
export function NeedsYouButton() {
  const router = useRouter();
  const count = useBoard().waiting.length;
  if (count === 0) return null;
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="xs"
          variant="ghost"
          aria-label={`${count} ${count === 1 ? "chat needs" : "chats need"} you. Open the next one`}
          onClick={() => openNextWaiting(router)}
        />
      }
      label={`Open the next one (${NEXT_WAITING_SHORTCUT})`}
    >
      <span aria-hidden className="size-2 rounded-full bg-warning" />
      <span className="tabular-nums">{count === 1 ? "1 needs you" : `${count} need you`}</span>
    </SharedTooltipTrigger>
  );
}
