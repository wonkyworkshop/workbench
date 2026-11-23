import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRepository } from "./repository.mjs";
import { createTestData } from "../src/testFixtures.ts";

const directories = [];

async function repository(options) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "workbench-repository-"));
  directories.push(directory);
  return createRepository(directory, options);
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
    expect(repo.summary()).toEqual({
      notebooks: 1,
      sessions: 2,
      attachments: 1
    });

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

  it("enforces the current configured attachment limits", async () => {
    let limits = { photo: 1, file: 1, video: 1, backup: 1 };
    const repo = await repository({ getUploadLimitsMb: () => limits });
    const data = createTestData();
    const bytes = Buffer.alloc(1024 * 1024 + 1);
    data.attachments[0] = {
      ...data.attachments[0],
      mime: "application/octet-stream",
      size: bytes.length,
      dataUrl: `data:application/octet-stream;base64,${bytes.toString("base64")}`
    };
    data.captures = data.captures.map(capture =>
      capture.attachmentId === data.attachments[0].id ? { ...capture, kind: "file" } : capture
    );

    await expect(repo.replace(data, 0)).rejects.toThrow("configured upload limit");
    limits = { ...limits, file: 2 };
    await expect(repo.replace(data, 0)).resolves.toMatchObject({ revision: 1 });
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
