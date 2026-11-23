import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import JSZip from "jszip";

const MEGABYTE = 1024 * 1024;
const DEFAULT_UPLOAD_LIMITS_MB = { photo: 5, file: 10, video: 250, backup: 1024 };

function emptyData() {
  return { projects: [], sessions: [], captures: [], attachments: [], milestones: [] };
}

function validateData(value) {
  if (!value || typeof value !== "object") throw new Error("Data must be an object.");
  for (const key of ["projects", "sessions", "captures", "attachments", "milestones"]) {
    if (!Array.isArray(value[key])) throw new Error(`Data is missing ${key}.`);
  }
  const projects = new Set(value.projects.map(item => item.id));
  const sessions = new Set(value.sessions.map(item => item.id));
  const attachments = new Set(value.attachments.map(item => item.id));
  if (value.sessions.some(item => !projects.has(item.projectId))) throw new Error("A session refers to a missing notebook.");
  if (value.captures.some(item => !projects.has(item.projectId) || !sessions.has(item.sessionId))) throw new Error("A capture has an invalid source.");
  if (value.captures.some(item => item.attachmentId && !attachments.has(item.attachmentId))) throw new Error("A capture refers to a missing attachment.");
  if (value.milestones.some(item => !projects.has(item.projectId))) throw new Error("A milestone refers to a missing notebook.");
  return value;
}

function extensionFor(name) {
  const extension = path.extname(name).toLowerCase().replace(/[^a-z0-9.]/g, "");
  return extension.slice(0, 12);
}

function safeSegment(value) {
  return String(value).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 100) || "_unfiled";
}

function storedName(attachment, projectId) {
  return `${safeSegment(projectId)}/${crypto.createHash("sha256").update(String(attachment.id)).digest("hex")}${extensionFor(attachment.name)}`;
}

function videoArtifactNames(name) {
  const parsed = path.posix.parse(name);
  return {
    playback: path.posix.join(parsed.dir, `${parsed.name}.playback.mp4`),
    thumbnail: path.posix.join(parsed.dir, `${parsed.name}.thumbnail.jpg`)
  };
}

function runFfmpeg(arguments_) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.FFMPEG_PATH || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...arguments_], { stdio: ["ignore", "ignore", "pipe"] });
    let errorOutput = "";
    child.stderr.on("data", chunk => { errorOutput += chunk.toString(); });
    child.once("error", reject);
    child.once("close", code => {
      if (code === 0) return resolve();
      const error = new Error(errorOutput.trim() || `FFmpeg exited with code ${code}.`);
      error.code = "FFMPEG_FAILED";
      reject(error);
    });
  });
}

function probeMedia(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.FFPROBE_PATH || "ffprobe", ["-v", "error", "-show_streams", "-of", "json", file], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    let errorOutput = "";
    child.stdout.on("data", chunk => { output += chunk.toString(); });
    child.stderr.on("data", chunk => { errorOutput += chunk.toString(); });
    child.once("error", reject);
    child.once("close", code => {
      if (code !== 0) return reject(new Error(errorOutput.trim() || "The video format could not be inspected."));
      try { resolve(JSON.parse(output).streams ?? []); }
      catch { reject(new Error("The video stream information is invalid.")); }
    });
  });
}

function decodeDataUrl(dataUrl, maximumBytes) {
  const comma = dataUrl.indexOf(",");
  if (!dataUrl.startsWith("data:") || comma < 0) throw new Error("Attachment data is invalid.");
  const descriptor = dataUrl.slice(0, comma);
  const payload = dataUrl.slice(comma + 1);
  const bytes = descriptor.includes(";base64") ? Buffer.from(payload, "base64") : Buffer.from(decodeURIComponent(payload));
  if (bytes.length > maximumBytes) throw new Error("An attachment exceeds the configured upload limit.");
  return bytes;
}

function json(value, fallback) {
  try { return JSON.parse(value); } catch { return fallback; }
}

export async function createRepository(dataDir, options = {}) {
  const uploadLimitsMb = () => options.getUploadLimitsMb?.() ?? DEFAULT_UPLOAD_LIMITS_MB;
  const attachmentDir = path.join(dataDir, "attachments");
  await fsp.mkdir(attachmentDir, { recursive: true, mode: 0o700 });
  const database = new DatabaseSync(path.join(dataDir, "workbench.sqlite"));
  database.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL, icon TEXT, color TEXT,
      checkpoint TEXT, links_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL, date TEXT NOT NULL, desk TEXT, status TEXT NOT NULL, content_json TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at TEXT
    );
    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL,
      stored_name TEXT NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS captures (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, kind TEXT NOT NULL,
      text TEXT, attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL, created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS milestones (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL, note TEXT, date TEXT NOT NULL
    );
    INSERT OR IGNORE INTO meta(key, value) VALUES ('revision', '0'), ('initialized', 'false'), ('schema_version', '1');
  `);

  const getMeta = database.prepare("SELECT value FROM meta WHERE key = ?");
  const setMeta = database.prepare("UPDATE meta SET value = ? WHERE key = ?");
  const selectProjects = database.prepare("SELECT * FROM projects");
  const selectSessions = database.prepare("SELECT * FROM sessions");
  const selectCaptures = database.prepare("SELECT * FROM captures");
  const selectAttachments = database.prepare("SELECT * FROM attachments");
  const selectMilestones = database.prepare("SELECT * FROM milestones");
  const selectAttachment = database.prepare("SELECT * FROM attachments WHERE id = ?");
  const selectSummary = database.prepare(`
    SELECT
      (SELECT COUNT(*) FROM projects) AS notebooks,
      (SELECT COUNT(*) FROM sessions) AS sessions,
      (SELECT COUNT(*) FROM attachments) AS attachments
  `);

  function load() {
    const initialized = getMeta.get("initialized")?.value === "true";
    const revision = Number(getMeta.get("revision")?.value || 0);
    if (!initialized) return { initialized, revision, data: emptyData() };
    return {
      initialized, revision,
      data: {
        projects: selectProjects.all().map(row => ({
          id: row.id, title: row.title, description: row.description, icon: row.icon ?? undefined,
          color: row.color ?? undefined, checkpoint: row.checkpoint ?? undefined,
          links: json(row.links_json, []), createdAt: row.created_at, updatedAt: row.updated_at,
          archived: Boolean(row.archived)
        })),
        sessions: selectSessions.all().map(row => ({
          id: row.id, projectId: row.project_id, title: row.title, date: row.date, desk: row.desk ?? undefined,
          status: row.status, content: json(row.content_json, { type: "doc", content: [] }),
          createdAt: row.created_at, updatedAt: row.updated_at, finishedAt: row.finished_at ?? undefined
        })),
        captures: selectCaptures.all().map(row => ({
          id: row.id, projectId: row.project_id, sessionId: row.session_id, kind: row.kind,
          text: row.text ?? undefined, attachmentId: row.attachment_id ?? undefined, createdAt: row.created_at
        })),
        attachments: selectAttachments.all().map(row => {
          const artifacts = videoArtifactNames(row.stored_name);
          const hasPlayback = row.mime.startsWith("video/") && fs.existsSync(path.join(attachmentDir, artifacts.playback));
          return {
            id: row.id, name: row.name, mime: row.mime, size: row.size,
            dataUrl: `/api/attachments/${encodeURIComponent(row.id)}`,
            ...(hasPlayback ? {
              playbackUrl: `/api/attachments/${encodeURIComponent(row.id)}/playback`,
              thumbnailUrl: `/api/attachments/${encodeURIComponent(row.id)}/thumbnail`
            } : {}),
            createdAt: row.created_at
          };
        }),
        milestones: selectMilestones.all().map(row => ({
          id: row.id, projectId: row.project_id, title: row.title, note: row.note ?? undefined, date: row.date
        }))
      }
    };
  }

  function summary() {
    return selectSummary.get();
  }

  const insertProject = database.prepare("INSERT INTO projects VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const insertSession = database.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const insertAttachment = database.prepare("INSERT INTO attachments VALUES (?, ?, ?, ?, ?, ?)");
  const insertCapture = database.prepare("INSERT INTO captures VALUES (?, ?, ?, ?, ?, ?, ?)");
  const insertMilestone = database.prepare("INSERT INTO milestones VALUES (?, ?, ?, ?, ?)");
  const updateSessionTime = database.prepare("UPDATE sessions SET updated_at = ? WHERE id = ?");
  const updateProjectTime = database.prepare("UPDATE projects SET updated_at = ? WHERE id = ?");

  async function replace(value, expectedRevision) {
    const data = validateData(value);
    const current = load();
    if (expectedRevision !== undefined && expectedRevision !== current.revision) {
      const error = new Error("Data changed in another browser.");
      error.code = "CONFLICT";
      error.current = current;
      throw error;
    }
    const existingRows = new Map(selectAttachments.all().map(row => [row.id, row]));
    const existingFiles = new Map([...existingRows].map(([id, row]) => [id, row.stored_name]));
    const attachmentProjects = new Map(data.captures.flatMap(capture =>
      capture.attachmentId ? [[capture.attachmentId, capture.projectId]] : []
    ));
    const attachmentKinds = new Map(data.captures.flatMap(capture =>
      capture.attachmentId ? [[capture.attachmentId, capture.kind]] : []
    ));
    const nextFiles = new Set();
    for (const attachment of data.attachments) {
      let name = existingFiles.get(attachment.id);
      if (typeof attachment.dataUrl === "string" && attachment.dataUrl.startsWith("data:")) {
        name = storedName(attachment, attachmentProjects.get(attachment.id) || "_unfiled");
        const limitMb = attachmentKinds.get(attachment.id) === "photo" ? uploadLimitsMb().photo : uploadLimitsMb().file;
        const bytes = decodeDataUrl(attachment.dataUrl, limitMb * MEGABYTE);
        await fsp.mkdir(path.dirname(path.join(attachmentDir, name)), { recursive: true, mode: 0o700 });
        await fsp.writeFile(path.join(attachmentDir, name), bytes, { mode: 0o600 });
      }
      if (!name || !fs.existsSync(path.join(attachmentDir, name))) throw new Error(`Attachment “${attachment.name}” has no stored content.`);
      nextFiles.add(name);
      attachment.__storedName = name;
    }

    database.exec("BEGIN IMMEDIATE");
    try {
      database.exec("DELETE FROM captures; DELETE FROM milestones; DELETE FROM sessions; DELETE FROM projects; DELETE FROM attachments;");
      for (const item of data.projects) insertProject.run(item.id, item.title, item.description ?? "", item.icon ?? null, item.color ?? null, item.checkpoint ?? null, JSON.stringify(item.links ?? []), item.createdAt, item.updatedAt, item.archived ? 1 : 0);
      for (const item of data.sessions) insertSession.run(item.id, item.projectId, item.title, item.date, item.desk ?? null, item.status, JSON.stringify(item.content), item.createdAt, item.updatedAt, item.finishedAt ?? null);
      for (const item of data.attachments) insertAttachment.run(item.id, item.name, item.mime, Number(item.size) || 0, item.__storedName, item.createdAt);
      for (const item of data.captures) insertCapture.run(item.id, item.projectId, item.sessionId, item.kind, item.text ?? null, item.attachmentId ?? null, item.createdAt);
      for (const item of data.milestones) insertMilestone.run(item.id, item.projectId, item.title, item.note ?? null, item.date);
      const revision = current.revision + 1;
      setMeta.run(String(revision), "revision");
      setMeta.run("true", "initialized");
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    } finally {
      for (const attachment of data.attachments) delete attachment.__storedName;
    }
    for (const [id, name] of existingFiles) {
      if (!nextFiles.has(name)) {
        const removedPath = path.join(attachmentDir, name);
        await fsp.rm(removedPath, { force: true });
        if (existingRows.get(id)?.mime.startsWith("video/")) {
          const artifacts = videoArtifactNames(name);
          await Promise.all([
            fsp.rm(path.join(attachmentDir, artifacts.playback), { force: true }),
            fsp.rm(path.join(attachmentDir, artifacts.thumbnail), { force: true })
          ]);
        }
        await fsp.rmdir(path.dirname(removedPath)).catch(() => {});
      }
    }
    return load();
  }

  async function addVideo({ uploadedPath, name, mime, size, sessionId, text, expectedRevision }) {
    const current = load();
    if (expectedRevision !== undefined && expectedRevision !== current.revision) {
      const error = new Error("Data changed in another browser.");
      error.code = "CONFLICT";
      error.current = current;
      throw error;
    }
    const session = current.data.sessions.find(item => item.id === sessionId);
    if (!session) throw new Error("The selected session no longer exists.");
    if (session.status !== "open") throw new Error("Videos can only be added to an open session.");
    const project = current.data.projects.find(item => item.id === session.projectId);
    if (!project) throw new Error("The selected notebook no longer exists.");

    const attachmentId = `attachment_${crypto.randomUUID()}`;
    const captureId = `capture_${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const safeName = path.basename(name || "video").slice(0, 180) || "video";
    const storedMime = mime?.startsWith("video/") ? mime : /\.(mov|qt)$/i.test(safeName) ? "video/quicktime" : "video/mp4";
    const stored = storedName({ id: attachmentId, name: safeName }, project.id);
    const originalPath = path.join(attachmentDir, stored);
    const artifacts = videoArtifactNames(stored);
    const playbackPath = path.join(attachmentDir, artifacts.playback);
    const thumbnailPath = path.join(attachmentDir, artifacts.thumbnail);
    await fsp.mkdir(path.dirname(originalPath), { recursive: true, mode: 0o700 });
    await fsp.rename(uploadedPath, originalPath);
    try {
      const streams = await probeMedia(originalPath);
      const videoStream = streams.find(stream => stream.codec_type === "video" && stream.codec_name && stream.codec_name !== "none");
      const audioStream = streams.find(stream => stream.codec_type === "audio" && stream.codec_name && stream.codec_name !== "none");
      if (!videoStream) throw new Error("No supported video stream was found in this file.");
      await runFfmpeg([
        "-i", originalPath,
        "-map", `0:${videoStream.index}`,
        ...(audioStream ? ["-map", `0:${audioStream.index}`] : ["-an"]),
        "-map_metadata", "-1",
        "-vf", "scale=1920:1920:force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
        ...(audioStream ? ["-c:a", "aac", "-b:a", "128k"] : []),
        "-movflags", "+faststart",
        playbackPath
      ]);
      await runFfmpeg([
        "-ss", "0", "-i", originalPath, "-map", `0:${videoStream.index}`, "-frames:v", "1",
        "-vf", "scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-q:v", "3", thumbnailPath
      ]);
      const latestRevision = Number(getMeta.get("revision")?.value || 0);
      if (latestRevision !== current.revision) {
        const error = new Error("Data changed while the video was being processed. Please upload it again.");
        error.code = "CONFLICT";
        error.current = load();
        throw error;
      }
      database.exec("BEGIN IMMEDIATE");
      try {
        insertAttachment.run(attachmentId, safeName, storedMime, Number(size) || 0, stored, now);
        insertCapture.run(captureId, project.id, session.id, "video", text?.trim() || null, attachmentId, now);
        updateSessionTime.run(now, session.id);
        updateProjectTime.run(now, project.id);
        setMeta.run(String(current.revision + 1), "revision");
        database.exec("COMMIT");
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
      return load();
    } catch (error) {
      await Promise.all([originalPath, playbackPath, thumbnailPath].map(file => fsp.rm(file, { force: true })));
      if (error?.code === "FFMPEG_FAILED") {
        console.error("FFmpeg video conversion failed:", error.message);
        throw new Error("This video could not be converted to a compatible playback format.");
      }
      throw error;
    }
  }

  function attachment(id, variant = "original") {
    const row = selectAttachment.get(id);
    if (!row) return null;
    if (variant !== "original") {
      if (!row.mime.startsWith("video/")) return null;
      const artifacts = videoArtifactNames(row.stored_name);
      if (variant === "playback") return { path: path.join(attachmentDir, artifacts.playback), name: `${row.name}.mp4`, mime: "video/mp4" };
      if (variant === "thumbnail") return { path: path.join(attachmentDir, artifacts.thumbnail), name: `${row.name}.jpg`, mime: "image/jpeg" };
      return null;
    }
    return { path: path.join(attachmentDir, row.stored_name), name: row.name, mime: row.mime };
  }

  async function backupData() {
    const snapshot = load();
    const attachments = await Promise.all(snapshot.data.attachments.map(async item => {
      const stored = attachment(item.id);
      const bytes = await fsp.readFile(stored.path);
      return { ...item, dataUrl: `data:${item.mime};base64,${bytes.toString("base64")}` };
    }));
    return { ...snapshot.data, attachments };
  }

  async function backupZip() {
    const snapshot = load().data;
    const zip = new JSZip();
    const manifestAttachments = [];
    for (const item of snapshot.attachments) {
      const stored = attachment(item.id);
      const file = `attachments/${item.id}-${item.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")}`;
      zip.file(file, await fsp.readFile(stored.path), item.mime.startsWith("video/") ? { compression: "STORE" } : undefined);
      const { dataUrl: _dataUrl, playbackUrl: _playbackUrl, thumbnailUrl: _thumbnailUrl, ...metadata } = item;
      manifestAttachments.push({ ...metadata, file });
    }
    zip.file("workbench.json", JSON.stringify({
      app: "workbench-backup", version: 2, savedAt: new Date().toISOString(),
      data: { ...snapshot, attachments: manifestAttachments }
    }, null, 2));
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
  }

  async function restoreBackup(zipPath, expectedRevision) {
    const current = load();
    if (expectedRevision !== undefined && expectedRevision !== current.revision) {
      const error = new Error("Data changed in another browser.");
      error.code = "CONFLICT";
      error.current = current;
      throw error;
    }
    const archive = await JSZip.loadAsync(await fsp.readFile(zipPath));
    const manifestFile = archive.file("workbench.json");
    if (!manifestFile) throw new Error("The backup is missing workbench.json.");
    let manifest;
    try { manifest = JSON.parse(await manifestFile.async("string")); }
    catch { throw new Error("The backup manifest is not valid JSON."); }
    if (manifest?.app !== "workbench-backup" || manifest?.version !== 2 || !manifest.data) throw new Error("This is not a supported Workbench ZIP backup.");
    const data = validateData(manifest.data);
    const attachmentProjects = new Map(data.captures.flatMap(capture => capture.attachmentId ? [[capture.attachmentId, capture.projectId]] : []));
    const attachmentKinds = new Map(data.captures.flatMap(capture => capture.attachmentId ? [[capture.attachmentId, capture.kind]] : []));
    const stagingDir = path.join(dataDir, `.restore-${crypto.randomUUID()}`);
    const previousDir = path.join(dataDir, `.attachments-${crypto.randomUUID()}`);
    await fsp.mkdir(stagingDir, { recursive: true, mode: 0o700 });
    try {
      for (const item of data.attachments) {
        if (typeof item.file !== "string") throw new Error(`Attachment “${item.name}” is missing its backup path.`);
        const archived = archive.file(item.file);
        if (!archived) throw new Error(`Attachment “${item.name}” is missing from the backup.`);
        const bytes = await archived.async("nodebuffer");
        const limits = uploadLimitsMb();
        const kind = attachmentKinds.get(item.id);
        const maximum = (kind === "video" || item.mime?.startsWith("video/") ? limits.video : kind === "photo" ? limits.photo : limits.file) * MEGABYTE;
        if (bytes.length > maximum) throw new Error(`Attachment “${item.name}” exceeds the restore size limit.`);
        const stored = storedName(item, attachmentProjects.get(item.id) || "_unfiled");
        const destination = path.join(stagingDir, stored);
        await fsp.mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
        await fsp.writeFile(destination, bytes, { mode: 0o600 });
        item.__storedName = stored;
        if (item.mime?.startsWith("video/")) {
          const streams = await probeMedia(destination);
          const videoStream = streams.find(stream => stream.codec_type === "video" && stream.codec_name && stream.codec_name !== "none");
          const audioStream = streams.find(stream => stream.codec_type === "audio" && stream.codec_name && stream.codec_name !== "none");
          if (!videoStream) throw new Error(`Video “${item.name}” has no supported video stream.`);
          const artifacts = videoArtifactNames(stored);
          await runFfmpeg([
            "-i", destination, "-map", `0:${videoStream.index}`,
            ...(audioStream ? ["-map", `0:${audioStream.index}`] : ["-an"]),
            "-map_metadata", "-1",
            "-vf", "scale=1920:1920:force_original_aspect_ratio=decrease:force_divisible_by=2",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
            ...(audioStream ? ["-c:a", "aac", "-b:a", "128k"] : []),
            "-movflags", "+faststart", path.join(stagingDir, artifacts.playback)
          ]);
          await runFfmpeg([
            "-ss", "0", "-i", destination, "-map", `0:${videoStream.index}`, "-frames:v", "1",
            "-vf", "scale=640:640:force_original_aspect_ratio=decrease:force_divisible_by=2",
            "-q:v", "3", path.join(stagingDir, artifacts.thumbnail)
          ]);
        }
      }

      const latestRevision = Number(getMeta.get("revision")?.value || 0);
      if (latestRevision !== current.revision) {
        const error = new Error("Data changed while the backup was being prepared. Please import it again.");
        error.code = "CONFLICT";
        error.current = load();
        throw error;
      }
      await fsp.rename(attachmentDir, previousDir);
      await fsp.rename(stagingDir, attachmentDir);
      try {
        database.exec("BEGIN IMMEDIATE");
        database.exec("DELETE FROM captures; DELETE FROM milestones; DELETE FROM sessions; DELETE FROM projects; DELETE FROM attachments;");
        for (const item of data.projects) insertProject.run(item.id, item.title, item.description ?? "", item.icon ?? null, item.color ?? null, item.checkpoint ?? null, JSON.stringify(item.links ?? []), item.createdAt, item.updatedAt, item.archived ? 1 : 0);
        for (const item of data.sessions) insertSession.run(item.id, item.projectId, item.title, item.date, item.desk ?? null, item.status, JSON.stringify(item.content), item.createdAt, item.updatedAt, item.finishedAt ?? null);
        for (const item of data.attachments) insertAttachment.run(item.id, item.name, item.mime, Number(item.size) || 0, item.__storedName, item.createdAt);
        for (const item of data.captures) insertCapture.run(item.id, item.projectId, item.sessionId, item.kind, item.text ?? null, item.attachmentId ?? null, item.createdAt);
        for (const item of data.milestones) insertMilestone.run(item.id, item.projectId, item.title, item.note ?? null, item.date);
        setMeta.run(String(current.revision + 1), "revision");
        setMeta.run("true", "initialized");
        database.exec("COMMIT");
      } catch (error) {
        try { database.exec("ROLLBACK"); } catch { /* transaction may not have started */ }
        await fsp.rm(attachmentDir, { recursive: true, force: true });
        await fsp.rename(previousDir, attachmentDir);
        throw error;
      } finally {
        for (const item of data.attachments) delete item.__storedName;
      }
      await fsp.rm(previousDir, { recursive: true, force: true });
      return load();
    } catch (error) {
      await fsp.rm(stagingDir, { recursive: true, force: true });
      throw error;
    }
  }

  async function notebookZip(projectId) {
    const snapshot = load().data;
    const notebook = snapshot.projects.find(item => item.id === projectId);
    if (!notebook) return null;
    const sessions = snapshot.sessions.filter(item => item.projectId === projectId);
    const captures = snapshot.captures.filter(item => item.projectId === projectId);
    const attachmentIds = new Set(captures.flatMap(item => item.attachmentId ? [item.attachmentId] : []));
    const milestones = snapshot.milestones.filter(item => item.projectId === projectId);
    const attachments = snapshot.attachments.filter(item => attachmentIds.has(item.id));
    const zip = new JSZip();
    const manifestAttachments = [];
    for (const item of attachments) {
      const stored = attachment(item.id);
      const file = `files/${item.id}-${item.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")}`;
      zip.file(file, await fsp.readFile(stored.path));
      const { dataUrl: _dataUrl, playbackUrl: _playbackUrl, thumbnailUrl: _thumbnailUrl, ...metadata } = item;
      manifestAttachments.push({ ...metadata, file });
    }
    zip.file("notebook.json", JSON.stringify({
      app: "workbench-notebook", version: 1, exportedAt: new Date().toISOString(),
      notebook, sessions, captures, milestones, attachments: manifestAttachments
    }, null, 2));
    return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
  }

  return {
    load,
    summary,
    replace,
    addVideo,
    attachment,
    backupData,
    backupZip,
    restoreBackup,
    notebookZip
  };
}
