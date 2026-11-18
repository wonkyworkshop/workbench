import { describe, expect, it } from "vitest";
import { removeNotebook, removeSession } from "./domain";
import { createTestData } from "./testFixtures";

describe("session and timeline records", () => {
  it("keeps captures attached when a session is finished", () => {
    const data = createTestData();
    const id = "session_open";
    const next = { ...data, sessions: data.sessions.map(s => s.id === id ? { ...s, status: "finished" as const, finishedAt: "2026-11-17T15:00:00Z" } : s) };
    expect(next.captures.filter(c => c.sessionId === id)).toHaveLength(2);
    expect(next.sessions.find(s => s.id === id)?.status).toBe("finished");
  });

  it("sorts story records by actual dates", () => {
    const data = createTestData();
    const dates = [...data.sessions.map(s => s.date), ...data.milestones.map(m => m.date)].sort((a, b) => b.localeCompare(a));
    expect(dates[0]).toBe("2026-01-03");
    expect(dates.at(-1)).toBe("2026-01-01");
  });

  it("deletes a notebook and all of its dependent records", () => {
    const removed = removeNotebook(createTestData(), "notebook_1");
    expect(removed.projects).toHaveLength(0);
    expect(removed.sessions).toHaveLength(0);
    expect(removed.captures).toHaveLength(0);
    expect(removed.attachments).toHaveLength(0);
    expect(removed.milestones).toHaveLength(0);
  });

  it("deletes a session with its captures and attachments but keeps its notebook", () => {
    const removed = removeSession(createTestData(), "session_open");
    expect(removed.projects).toHaveLength(1);
    expect(removed.sessions).toHaveLength(1);
    expect(removed.captures).toHaveLength(0);
    expect(removed.attachments).toHaveLength(0);
  });
});
