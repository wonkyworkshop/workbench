import { emptyData, type PersistedEnvelope, type WorkbenchData } from "./domain";

export const STORAGE_KEY = "workbench:v2:data";
export const MAX_STORAGE_CHARS = 3 * 1024 * 1024;

export const envelope = (data: WorkbenchData): PersistedEnvelope => ({
  app: "workbench", version: 1, savedAt: new Date().toISOString(), data
});

export const validateEnvelope = (value: unknown): PersistedEnvelope => {
  if (!value || typeof value !== "object") throw new Error("The backup is not a JSON object.");
  const e = value as Partial<PersistedEnvelope>;
  if (e.app !== "workbench" || e.version !== 1 || !e.data) throw new Error("This is not a supported Workbench backup.");
  const d = e.data as Partial<WorkbenchData>;
  for (const key of ["projects", "sessions", "captures", "attachments", "milestones"] as const) {
    if (!Array.isArray(d[key])) throw new Error(`Backup is missing ${key}.`);
  }
  const projectIds = new Set(d.projects!.map(p => p.id));
  const sessionIds = new Set(d.sessions!.map(s => s.id));
  const today = new Date().toISOString().slice(0, 10);
  if (d.sessions!.some(s => !projectIds.has(s.projectId))) throw new Error("A session refers to a missing notebook.");
  if (d.captures!.some(c => !projectIds.has(c.projectId) || !sessionIds.has(c.sessionId))) throw new Error("A capture has an invalid source.");
  if (d.sessions!.some(s => s.date > today) || d.milestones!.some(m => m.date > today)) throw new Error("Dated records cannot be created in the future.");
  return e as PersistedEnvelope;
};

export const saveData = (data: WorkbenchData, store: Storage = localStorage) => {
  const encoded = JSON.stringify(envelope(data));
  if (encoded.length > MAX_STORAGE_CHARS) throw new Error("This browser notebook has reached its 3 MiB prototype limit. Export a backup or remove an attachment.");
  store.setItem(STORAGE_KEY, encoded);
};

export const loadData = (store: Storage = localStorage): WorkbenchData | null => {
  const encoded = store.getItem(STORAGE_KEY);
  if (encoded === null) return null;
  return validateEnvelope(JSON.parse(encoded)).data;
};

export const startEmpty = (): WorkbenchData => emptyData();
