import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { type EnvironmentId, isListedThreadLineage, type ThreadId } from "@t3tools/contracts";

/** Windows paths come with either slash and any letter case. */
function samePath(a: string, b: string): boolean {
  const clean = (path: string) => {
    const slashed = path.replaceAll("\\", "/").replace(/\/+$/, "");
    return /^([a-z]:|\/\/)/i.test(slashed) ? slashed.toLowerCase() : slashed;
  };
  return clean(a) === clean(b);
}

/** The other chats at work in this chat's folder, on the same computer. Their helpers are not listed. */
export function othersInFolder(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<
    Pick<EnvironmentProject, "environmentId" | "id" | "workspaceRoot">
  >;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly folder: string;
}): ReadonlyArray<EnvironmentThreadShell> {
  return input.threads.filter((thread) => {
    if (thread.environmentId !== input.environmentId || thread.id === input.threadId) return false;
    if (!isListedThreadLineage(thread.lineage) || !isThreadWorking(thread)) return false;
    const folder =
      thread.worktreePath ??
      input.projects.find(
        ({ environmentId, id }) =>
          environmentId === thread.environmentId && id === thread.projectId,
      )?.workspaceRoot;
    return folder !== undefined && samePath(folder, input.folder);
  });
}
