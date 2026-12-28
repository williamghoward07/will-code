import { describe, expect, it } from "vite-plus/test";

import {
  burnRate,
  fullAllowance,
  groupSteps,
  helperTokensByTask,
  rateHistory,
  scaleTop,
  stepProgress,
  type TaskStep,
  totalOf,
} from "./burnModel";

const step = (text: string, status: TaskStep["status"]): TaskStep => ({ id: text, text, status });

describe("groupSteps", () => {
  it("measures a step by its substeps, several of which can run at once", () => {
    const groups = groupSteps([
      step("1. Read", "completed"),
      step("2. Build", "pending"),
      step("2.1 Server", "running"),
      step("2.2 Web", "running"),
    ]);
    expect(groups.map((group) => [group.number, group.status, group.substeps.length])).toEqual([
      ["1", "completed", 0],
      ["2", "running", 2],
    ]);
    expect(stepProgress(groups)).toBe(0.75);
  });

  it("leaves out steps from earlier tasks in the same chat", () => {
    const groups = groupSteps([
      step("1. Old", "completed"),
      step("2. Old", "completed"),
      step("2.1 Old", "completed"),
      step("1. New", "running"),
      step("2. New", "pending"),
    ]);
    expect(groups.map((group) => group.label)).toEqual(["New", "New"]);
    expect(stepProgress(groups)).toBe(0.25);
  });
});

describe("helperTokensByTask", () => {
  it("counts an agent once when it reports back after the next task has begun", () => {
    const tasks = new Map([
      ["2000", { reported: 130, counted: 30 }],
      ["1000", { reported: 0, counted: 100 }],
      ["3000", { reported: 50, counted: 0 }],
    ]);
    expect(helperTokensByTask(tasks)).toEqual([
      ["1000", 100],
      ["2000", 30],
      ["3000", 50],
    ]);
  });
});

describe("fullAllowance", () => {
  it("ignores a count that misses what another computer used", () => {
    expect(fullAllowance(380, 76, 500)).toBe(500);
    expect(fullAllowance(28, 76, 500)).toBeNull();
  });
});

describe("rateHistory", () => {
  it("ends at the speeds shown beside the chats, however long each has run", () => {
    const now = 1_000_000;
    const event = (at: number) => ({ at, reread: 6_000, input: 0, output: 0 });
    const sources = [
      { startedAt: now - 600_000, events: [event(now - 500_000), event(now - 30_000)] },
      { startedAt: now - 40_000, events: [event(now - 20_000)] },
    ];
    const shown = sources.map((source) => totalOf(burnRate(source.events, source.startedAt, now)));
    expect(shown).toEqual([50, 100]);
    expect(totalOf(rateHistory(sources, now).rates.at(-1)!)).toBe(150);
  });
});

describe("scaleTop", () => {
  it("fits the peak under a number that halves cleanly", () => {
    expect([0, 1, 9, 10, 1_100, 13_000, 51_000, 999_999].map(scaleTop)).toEqual([
      2, 2, 10, 10, 1_200, 16_000, 60_000, 1_000_000,
    ]);
  });
});
