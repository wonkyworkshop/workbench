import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRepository } from "./repository.mjs";
import { createTestData } from "../src/testFixtures.ts";

const directories = [];

async function repository() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "workbench-repository-"));
  directories.push(directory);
  return createRepository(directory);
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => fs.rm(directory, { recursive: true, force: true })));
});

describe("SQLite repository", () => {
  it("round trips normalized notebook records and file bytes", async () => {
    const repo = await repository();
    const initial = repo.load();
    expect(initial.initialized).toBe(false);

    const saved = await repo.replace(createTestData(), 0);
    expect(saved.revision).toBe(1);
    expect(saved.data.projects).toHaveLength(1);
    expect(saved.data.attachments[0].dataUrl).toMatch(/^\/api\/attachments\//);

    const backup = await repo.backupData();
    expect(backup.attachments[0].dataUrl).toMatch(/^data:image/);
    const attachment = repo.attachment("attachment_1");
    expect(attachment.path).toContain(`${path.sep}attachments${path.sep}notebook_1${path.sep}`);
    await expect(fs.readFile(attachment.path)).resolves.toBeInstanceOf(Buffer);
  });

  it("rejects a stale revision without replacing current data", async () => {
    const repo = await repository();
    await repo.replace(createTestData(), 0);
    await expect(repo.replace(createTestData(), 0)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(repo.load().data.projects).toHaveLength(1);
  });

  it("restores a complete ZIP backup with original attachments", async () => {
    const repo = await repository();
    await repo.replace(createTestData(), 0);
    const archive = await repo.backupZip();
    const backupPath = path.join(directories.at(-1), "backup.zip");
    await fs.writeFile(backupPath, archive);

    const restored = await repo.restoreBackup(backupPath, 1);
    expect(restored.revision).toBe(2);
    expect(restored.data.projects).toHaveLength(1);
    expect(restored.data.attachments[0].name).toBe("fixture.svg");
    await expect(fs.readFile(repo.attachment("attachment_1").path)).resolves.toBeInstanceOf(Buffer);
  });

});
