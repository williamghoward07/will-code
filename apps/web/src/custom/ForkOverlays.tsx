import { useAtomValue } from "@effect/atom-react";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { Dialog } from "~/components/ui/dialog";

import { boardOpenAtom, setBoardOpen } from "./attention/boardOpen";
import { BoardWindow } from "./attention/BoardWindow";
import { registerNextWaitingShortcut } from "./attention/openWaiting";

/** The board and the fork's shortcut, which work with the sidebar closed too. */
export function ForkOverlays() {
  const router = useRouter();
  const open = useAtomValue(boardOpenAtom);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keydown listener for the next waiting chat
  useEffect(() => registerNextWaitingShortcut(router), [router]);
  return (
    <Dialog open={open} onOpenChange={setBoardOpen}>
      <BoardWindow />
    </Dialog>
  );
}
