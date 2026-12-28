/* oxlint-disable t3code/no-untranslated-copy -- FORK.md: this fork is English only. */
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { AnyRouter } from "@tanstack/react-router";

import { toastManager } from "~/components/ui/toast";
import { isMacPlatform } from "~/lib/utils";
import { registerCommands } from "~/shortcuts/dispatcher";
import { readVisibleThreadShells } from "~/state/entities";
import { buildThreadRouteParams, resolveThreadRouteRef } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";

import { nextWaiting, sortBoard } from "./attention";
import { setBoardOpen } from "./boardOpen";

const isMac = isMacPlatform(navigator.platform);
export const NEXT_WAITING_SHORTCUT = isMac ? "⇧⌘U" : "Ctrl+Shift+U";

export function openThread(router: AnyRouter, thread: EnvironmentThreadShell) {
  setBoardOpen(false);
  void router.navigate({
    to: "/$environmentId/$threadId",
    params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
  });
}

export function openNextWaiting(router: AnyRouter) {
  const open = resolveThreadRouteRef(router.state.matches.at(-1)?.params ?? {});
  const { waiting } = sortBoard(
    readVisibleThreadShells(),
    useUiStateStore.getState().sidebarExcludedEnvironmentIds,
    Date.now(),
  );
  const next = nextWaiting(waiting, open === null ? null : scopedThreadKey(open));
  if (next !== null) openThread(router, next);
  else toastManager.add({ type: "info", title: "No chat needs you right now" });
}

export function registerNextWaitingShortcut(router: AnyRouter): () => void {
  return registerCommands(
    {},
    {
      capture: true,
      onKeyDown: (event) => {
        const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
        if (!mod || !event.shiftKey || event.altKey || event.code !== "KeyU") return false;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) openNextWaiting(router);
        return true;
      },
    },
  );
}
