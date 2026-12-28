import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "~/rpc/atomRegistry";

export const boardOpenAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("will-code-board-open"),
);

export const setBoardOpen = (open: boolean) => appAtomRegistry.set(boardOpenAtom, open);
