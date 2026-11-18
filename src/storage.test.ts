import { describe, expect, it } from "vitest";
import { createTestData } from "./testFixtures";
import { loadData, saveData, STORAGE_KEY, validateEnvelope } from "./storage";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

describe("Workbench persistence", () => {
  it("round trips notebooks and attachment bytes", () => {
    const store = new MemoryStorage();
    const data = createTestData();
    saveData(data, store);
    const loaded = loadData(store);
    expect(loaded?.projects).toHaveLength(1);
    expect(loaded?.attachments[0].dataUrl).toMatch(/^data:image/);
  });

  it("does not replace the previous snapshot when a write fails", () => {
    const store = new MemoryStorage();
    const data = createTestData();
    saveData(data, store);
    const before = store.getItem(STORAGE_KEY);
    const failing: Storage = {
      get length() { return store.length; },
      clear: () => store.clear(),
      getItem: key => store.getItem(key),
      key: index => store.key(index),
      removeItem: key => store.removeItem(key),
      setItem: () => { throw new Error("quota"); }
    };
    expect(() => saveData({ ...data, projects: [] }, failing)).toThrow("quota");
    expect(store.getItem(STORAGE_KEY)).toBe(before);
  });

  it("rejects imports with broken relationships", () => {
    const data = createTestData();
    const invalid = { app: "workbench", version: 1, savedAt: new Date().toISOString(), data: { ...data, projects: [] } };
    expect(() => validateEnvelope(invalid)).toThrow(/missing notebook/);
  });

  it("rejects records dated in the future", () => {
    const data = createTestData();
    const invalid = {
      app: "workbench",
      version: 1,
      savedAt: new Date().toISOString(),
      data: { ...data, milestones: data.milestones.map(item => ({ ...item, date: "2999-01-01" })) }
    };
    expect(() => validateEnvelope(invalid)).toThrow(/future/);
  });
});
