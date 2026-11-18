import { paragraphDoc, type WorkbenchData } from "./domain";

export const createTestData = (): WorkbenchData => ({
  projects: [{
    id: "notebook_1", title: "Test notebook", description: "Fixture data", icon: "box",
    color: "#86cecb", links: [], createdAt: "2026-01-01T09:00:00.000Z",
    updatedAt: "2026-01-03T12:00:00.000Z", archived: false
  }],
  sessions: [
    {
      id: "session_open", projectId: "notebook_1", title: "Open session", date: "2026-01-03",
      status: "open", content: paragraphDoc(["Notes", "Fixture content"]),
      createdAt: "2026-01-03T10:00:00.000Z", updatedAt: "2026-01-03T12:00:00.000Z"
    },
    {
      id: "session_finished", projectId: "notebook_1", title: "Earlier session", date: "2026-01-02",
      status: "finished", content: paragraphDoc(["Earlier", "Finished fixture content"]),
      createdAt: "2026-01-02T10:00:00.000Z", updatedAt: "2026-01-02T11:00:00.000Z",
      finishedAt: "2026-01-02T11:00:00.000Z"
    }
  ],
  captures: [
    {
      id: "capture_note", projectId: "notebook_1", sessionId: "session_open", kind: "note",
      text: "Fixture note", createdAt: "2026-01-03T11:00:00.000Z"
    },
    {
      id: "capture_photo", projectId: "notebook_1", sessionId: "session_open", kind: "photo",
      text: "Fixture image", attachmentId: "attachment_1", createdAt: "2026-01-03T11:30:00.000Z"
    }
  ],
  attachments: [{
    id: "attachment_1", name: "fixture.svg", mime: "image/svg+xml", size: 110,
    dataUrl: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMCIgaGVpZ2h0PSIxMCI+PHJlY3Qgd2lkdGg9IjEwIiBoZWlnaHQ9IjEwIiBmaWxsPSIjODZjZWNiIi8+PC9zdmc+",
    createdAt: "2026-01-03T11:30:00.000Z"
  }],
  milestones: [{
    id: "milestone_1", projectId: "notebook_1", title: "Fixture milestone", date: "2026-01-01"
  }]
});
