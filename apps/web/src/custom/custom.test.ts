import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { nextWaiting, shellKey, sortBoard } from "./attention/attention";
import { othersInFolder } from "./sharedFolder/sharedFolder";
import { openSpace } from "./spaces/spaces";

const environmentId = EnvironmentId.make("pc");
const projectId = ProjectId.make("app");
const NOW = Date.parse("2026-12-28T12:00:00.000Z");

function chat(id: string, extra: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return {
    environmentId,
    id: ThreadId.make(id),
    projectId,
    title: id,
    interactionMode: "default",
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    worktreePath: null,
    latestRun: null,
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    snoozedUntil: null,
    snoozedAt: null,
    lastVisitedAt: null,
    updatedAt: "2026-12-28T11:00:00.000Z",
    source: {},
    ...extra,
  } as unknown as EnvironmentThreadShell;
}

const run = (status: string, completedAt: string | null) =>
  ({
    runId: "run",
    status,
    requestedAt: "2026-12-28T09:00:00.000Z",
    startedAt: "2026-12-28T09:00:00.000Z",
    completedAt,
  }) as unknown as EnvironmentThreadShell["latestRun"];
const working = {
  latestRun: run("running", null),
  runtime: {
    status: "running",
    activeRunId: "run",
  } as unknown as EnvironmentThreadShell["runtime"],
};
const asks = (at: string) => ({ ...working, hasPendingUserInput: true, pendingUserInputAt: at });

describe("sortBoard", () => {
  it("puts each chat in one column, with questions before errors and the longest wait first", () => {
    const board = sortBoard(
      [
        chat("failed", { latestRun: run("failed", "2026-12-28T09:30:00.000Z") }),
        chat("asked later", asks("2026-12-28T11:30:00.000Z")),
        chat("asked first", asks("2026-12-28T10:30:00.000Z")),
        chat("working", working),
        chat("done", { latestRun: run("completed", "2026-12-28T11:00:00.000Z") }),
        chat("done last week", { latestRun: run("completed", "2026-12-20T11:00:00.000Z") }),
        chat("settled", {
          settledOverride: "settled",
          latestRun: run("completed", "2026-12-28T11:00:00.000Z"),
        }),
        chat("archived", { ...asks("2026-12-28T10:00:00.000Z"), archivedAt: "2026-12-28" }),
        chat("on a hidden computer", {
          ...asks("2026-12-28T10:00:00.000Z"),
          environmentId: EnvironmentId.make("mac"),
        }),
      ],
      [EnvironmentId.make("mac")],
      NOW,
    );
    expect(board.waiting.map(({ thread }) => thread.title)).toEqual([
      "asked first",
      "asked later",
      "failed",
    ]);
    expect(board.running.map(({ title }) => title)).toEqual(["working"]);
    expect(board.finished.map(({ title }) => title)).toEqual(["done"]);

    const [first, second, last] = board.waiting.map(({ thread }) => shellKey(thread));
    expect(nextWaiting(board.waiting, null)?.title).toBe("asked first");
    expect(nextWaiting(board.waiting, first!)?.title).toBe("asked later");
    expect(nextWaiting(board.waiting, second!)?.title).toBe("failed");
    expect(nextWaiting(board.waiting, last!)?.title).toBe("asked first");
    expect(nextWaiting([], null)).toBeNull();
  });
});

describe("othersInFolder", () => {
  it("finds only other working chats in the same folder", () => {
    const threads = [
      chat("me", working),
      chat("same folder", working),
      chat("idle"),
      chat("own copy", { ...working, worktreePath: "C:\\copies\\one" }),
      chat("helper", {
        ...working,
        lineage: {
          parentThreadId: ThreadId.make("me"),
          relationshipToParent: "subagent",
          rootThreadId: ThreadId.make("me"),
        },
      }),
    ];
    const find = (folder: string) =>
      othersInFolder({
        threads,
        projects: [{ environmentId, id: projectId, workspaceRoot: "C:\\code\\app" }],
        environmentId,
        threadId: ThreadId.make("me"),
        folder,
      }).map(({ title }) => title);
    expect(find("c:/code/app/")).toEqual(["same folder"]);
    expect(find("C:\\copies\\one")).toEqual(["own copy"]);
    expect(find("C:\\elsewhere")).toEqual([]);
  });
});

describe("openSpace", () => {
  it("matches the shown projects, ignoring ones that are not connected", () => {
    const uni = { id: "1", name: "Uni", projectKeys: ["essay", "on the laptop"] };
    const spaces = [uni];
    expect(openSpace(spaces, ["essay", "on the laptop"], ["essay", "app"])).toBe(uni);
    expect(openSpace(spaces, ["essay", "app"], ["essay", "app"])).toBeNull();
    expect(openSpace(spaces, [], ["essay"])).toBeNull();
    expect(openSpace(spaces, ["on the laptop"], ["app"])).toBeNull();
  });
});
