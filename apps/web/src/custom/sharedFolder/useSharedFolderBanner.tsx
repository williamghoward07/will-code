/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isListedThreadLineage } from "@t3tools/contracts";
import { useRouter } from "@tanstack/react-router";
import { Atom } from "effect/reactivity";
import { FolderSyncIcon } from "lucide-react";

import type { ComposerBannerStackItem } from "~/components/chat/ComposerBannerStack";
import { Button } from "~/components/ui/button";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useProjects, useQuietThreadShells } from "~/state/entities";

import { openThread } from "../attention/openWaiting";
import { shellKey } from "../attention/attention";
import { othersInFolder } from "./sharedFolder";

const dismissedAtom = Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(
  Atom.keepAlive,
  Atom.withLabel("will-code-shared-folder-dismissed"),
);

/** Adds a notice when sending would put a second agent to work in the same folder. */
export function useSharedFolderBanner(input: {
  readonly items: ReadonlyArray<ComposerBannerStackItem>;
  readonly thread:
    | Pick<
        EnvironmentThreadShell,
        "environmentId" | "id" | "projectId" | "worktreePath" | "lineage"
      >
    | null
    | undefined;
  /** It is at work already, or its next message starts in a folder of its own. */
  readonly skip: boolean;
  readonly onUseWorktree: (() => void) | null;
}): ReadonlyArray<ComposerBannerStackItem> {
  const { items, thread, onUseWorktree } = input;
  const router = useRouter();
  const threads = useQuietThreadShells();
  const projects = useProjects();
  const dismissed = useAtomValue(dismissedAtom);
  if (!thread || input.skip || !isListedThreadLineage(thread.lineage)) return items;
  const folder =
    thread.worktreePath ??
    projects.find(
      ({ environmentId, id }) => environmentId === thread.environmentId && id === thread.projectId,
    )?.workspaceRoot;
  if (folder === undefined) return items;
  const others = othersInFolder({
    threads,
    projects,
    environmentId: thread.environmentId,
    threadId: thread.id,
    folder,
  });
  const first = others[0];
  if (first === undefined) return items;
  const key = [thread.id, ...others.map(shellKey).toSorted()].join("|");
  if (dismissed.has(key)) return items;
  return [
    ...items,
    {
      id: `shared-folder:${key}`,
      variant: "warning",
      icon: <FolderSyncIcon />,
      title:
        others.length === 1
          ? `“${first.title}” is working in this folder`
          : `${others.length} other chats are working in this folder`,
      description: "Two agents here can overwrite each other’s changes.",
      actions:
        onUseWorktree === null ? (
          <Button size="xs" variant="ghost" onClick={() => openThread(router, first)}>
            Open it
          </Button>
        ) : (
          <Button size="xs" variant="ghost" onClick={onUseWorktree}>
            Use a separate copy
          </Button>
        ),
      dismissLabel: "Dismiss shared folder notice",
      onDismiss: () => appAtomRegistry.set(dismissedAtom, new Set([...dismissed, key])),
    },
  ];
}
