export interface RichNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: RichNode[];
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  text?: string;
}

export type RichDoc = RichNode & { type: "doc" };

export interface Project {
  id: string;
  title: string;
  description: string;
  icon?: string;
  color?: string;
  checkpoint?: string;
  links: string[];
  createdAt: string;
  updatedAt: string;
  archived: boolean;
}

export interface Session {
  id: string;
  projectId: string;
  title: string;
  date: string;
  desk?: string;
  status: "open" | "finished";
  content: RichDoc;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface Capture {
  id: string;
  projectId: string;
  sessionId: string;
  kind: "note" | "decision" | "photo" | "video" | "file";
  text?: string;
  attachmentId?: string;
  createdAt: string;
}

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  dataUrl: string;
  playbackUrl?: string;
  thumbnailUrl?: string;
  createdAt: string;
}

export interface Milestone {
  id: string;
  projectId: string;
  title: string;
  note?: string;
  date: string;
}

export interface WorkbenchData {
  projects: Project[];
  sessions: Session[];
  captures: Capture[];
  attachments: Attachment[];
  milestones: Milestone[];
}

export interface PersistedEnvelope {
  app: "workbench";
  version: 1;
  savedAt: string;
  data: WorkbenchData;
}

export const uid = (prefix: string) =>
  `${prefix}_${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}_${Math.random().toString(36).slice(2)}`}`;

export const emptyData = (): WorkbenchData => ({
  projects: [], sessions: [], captures: [], attachments: [], milestones: []
});

export const removeNotebook = (data: WorkbenchData, projectId: string): WorkbenchData => {
  const removedCaptures = data.captures.filter(capture => capture.projectId === projectId);
  const captures = data.captures.filter(capture => capture.projectId !== projectId);
  const removedAttachmentIds = new Set(removedCaptures.flatMap(capture => capture.attachmentId ? [capture.attachmentId] : []));
  const retainedAttachmentIds = new Set(captures.flatMap(capture => capture.attachmentId ? [capture.attachmentId] : []));
  return {
    projects: data.projects.filter(project => project.id !== projectId),
    sessions: data.sessions.filter(session => session.projectId !== projectId),
    captures,
    attachments: data.attachments.filter(attachment => !removedAttachmentIds.has(attachment.id) || retainedAttachmentIds.has(attachment.id)),
    milestones: data.milestones.filter(milestone => milestone.projectId !== projectId)
  };
};

export const removeSession = (data: WorkbenchData, sessionId: string): WorkbenchData => {
  const removedCaptures = data.captures.filter(capture => capture.sessionId === sessionId);
  const captures = data.captures.filter(capture => capture.sessionId !== sessionId);
  const removedAttachmentIds = new Set(removedCaptures.flatMap(capture => capture.attachmentId ? [capture.attachmentId] : []));
  const retainedAttachmentIds = new Set(captures.flatMap(capture => capture.attachmentId ? [capture.attachmentId] : []));
  return {
    ...data,
    sessions: data.sessions.filter(session => session.id !== sessionId),
    captures,
    attachments: data.attachments.filter(attachment => !removedAttachmentIds.has(attachment.id) || retainedAttachmentIds.has(attachment.id))
  };
};

export const plainText = (doc?: RichDoc): string => {
  const walk = (node: unknown): string => {
    if (!node || typeof node !== "object") return "";
    const n = node as { text?: string; content?: unknown[] };
    return `${n.text ?? ""}${n.content?.map(walk).join(" ") ?? ""}`;
  };
  return walk(doc).replace(/\s+/g, " ").trim();
};

export const paragraphDoc = (paragraphs: string[]): RichDoc => ({
  type: "doc",
  content: paragraphs.map((text, i) => ({
    type: i === 0 ? "heading" : "paragraph",
    attrs: i === 0 ? { level: 2 } : undefined,
    content: [{ type: "text", text }]
  }))
});
