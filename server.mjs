import express from "express";
import helmet from "helmet";
import bcrypt from "bcryptjs";
import multer from "multer";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRepository } from "./backend/repository.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.WORKBENCH_DATA_DIR || path.join(root, ".workbench-data");
const authFile = path.join(dataDir, "auth.json");
const uploadDir = path.join(dataDir, "uploads");
const port = Number(process.env.PORT || 8080);
const sessionLifetime = 24 * 60 * 60 * 1000;
const cookieName = "workbench_session";
const sessions = new Map();
const attempts = new Map();
const dummyHash = bcrypt.hashSync("workbench-dummy-password", 12);
let setupInProgress = false;

await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
await fs.mkdir(uploadDir, { recursive: true, mode: 0o700 });
const repository = await createRepository(dataDir);
const temporaryStorage = multer.diskStorage({
  destination: uploadDir,
  filename: (_request, _file, callback) => callback(null, crypto.randomBytes(24).toString("hex"))
});
const videoUpload = multer({
  storage: temporaryStorage,
  limits: { files: 1, fileSize: Number(process.env.WORKBENCH_VIDEO_MAX_BYTES || 250 * 1024 * 1024) },
  fileFilter: (_request, file, callback) => {
    const accepted = file.mimetype.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(file.originalname);
    callback(accepted ? null : new Error("Only video files are accepted."), accepted);
  }
});
const backupUpload = multer({
  storage: temporaryStorage,
  limits: { files: 1, fileSize: Number(process.env.WORKBENCH_BACKUP_MAX_BYTES || 1024 * 1024 * 1024) },
  fileFilter: (_request, file, callback) => {
    const accepted = file.mimetype === "application/zip" || file.mimetype === "application/x-zip-compressed" || /\.zip$/i.test(file.originalname);
    callback(accepted ? null : new Error("Choose a Workbench ZIP backup."), accepted);
  }
});

async function credentials() {
  try {
    const parsed = JSON.parse(await fs.readFile(authFile, "utf8"));
    if (typeof parsed.username !== "string" || typeof parsed.passwordHash !== "string") throw new Error("invalid");
    return parsed;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    console.error("Unable to read authentication configuration:", error);
    throw new Error("Authentication configuration is invalid.");
  }
}

function cookies(request) {
  return Object.fromEntries((request.headers.cookie || "").split(";").flatMap(part => {
    const separator = part.indexOf("=");
    if (separator < 0) return [];
    return [[part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim())]];
  }));
}

function currentSession(request) {
  const token = cookies(request)[cookieName];
  const session = token && sessions.get(token);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return null;
  }
  return session;
}

function sessionCookie(request, token, maxAge = sessionLifetime) {
  const secure = request.secure || request.headers["x-forwarded-proto"] === "https";
  return [
    `${cookieName}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.floor(maxAge / 1000)}`,
    secure ? "Secure" : ""
  ].filter(Boolean).join("; ");
}

function createSession(request, response, username) {
  const token = crypto.randomBytes(32).toString("base64url");
  sessions.set(token, { username, expiresAt: Date.now() + sessionLifetime });
  response.setHeader("Set-Cookie", sessionCookie(request, token));
}

function sameOrigin(request, response, next) {
  const origin = request.get("origin");
  if (origin) {
    try {
      if (new URL(origin).host !== request.get("host")) return response.status(403).json({ error: "Origin rejected." });
    } catch {
      return response.status(403).json({ error: "Origin rejected." });
    }
  }
  next();
}

function requireAuth(request, response, next) {
  const session = currentSession(request);
  if (!session) return response.status(401).json({ error: "Authentication required." });
  request.workbenchUser = session.username;
  next();
}

function loginAllowed(ip) {
  const now = Date.now();
  const record = attempts.get(ip);
  if (!record || now - record.startedAt > 15 * 60 * 1000) {
    attempts.set(ip, { count: 0, startedAt: now });
    return true;
  }
  return record.count < 8;
}

function recordFailure(ip) {
  const record = attempts.get(ip) || { count: 0, startedAt: Date.now() };
  record.count += 1;
  attempts.set(ip, record);
}

const app = express();
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      imgSrc: ["'self'", "data:", "blob:"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      // LAN deployments commonly use plain HTTP. Upgrading their asset URLs
      // to HTTPS leaves mobile browsers with a page whose scripts cannot load.
      upgradeInsecureRequests: null
    }
  }
}));
app.use(express.json({ limit: "24mb", type: "application/json" }));

app.get("/api/auth/status", async (request, response) => {
  try {
    const configured = Boolean(await credentials());
    const session = currentSession(request);
    response.setHeader("Cache-Control", "no-store");
    response.json({ configured, authenticated: Boolean(session), username: session?.username });
  } catch {
    response.status(500).json({ error: "Authentication configuration could not be loaded." });
  }
});

app.post("/api/auth/setup", sameOrigin, async (request, response) => {
  if (setupInProgress) return response.status(409).json({ error: "Setup is already in progress." });
  setupInProgress = true;
  try {
    if (await credentials()) return response.status(409).json({ error: "Workbench has already been configured." });
    const username = typeof request.body?.username === "string" ? request.body.username.trim() : "";
    const password = typeof request.body?.password === "string" ? request.body.password : "";
    if (username.length < 3 || username.length > 64) return response.status(400).json({ error: "Username must be between 3 and 64 characters." });
    if (password.length < 12 || password.length > 200) return response.status(400).json({ error: "Password must be between 12 and 200 characters." });
    const passwordHash = await bcrypt.hash(password, 12);
    const temporary = `${authFile}.${process.pid}.tmp`;
    await fs.writeFile(temporary, JSON.stringify({ version: 1, username, passwordHash, createdAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
    await fs.rename(temporary, authFile);
    createSession(request, response, username);
    response.status(201).json({ authenticated: true, username });
  } catch (error) {
    console.error("Setup failed:", error);
    response.status(500).json({ error: "Workbench could not save its authentication configuration." });
  } finally {
    setupInProgress = false;
  }
});

app.post("/api/auth/login", sameOrigin, async (request, response) => {
  const ip = request.ip || request.socket.remoteAddress || "unknown";
  if (!loginAllowed(ip)) return response.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
  try {
    const configured = await credentials();
    if (!configured) return response.status(409).json({ error: "Workbench has not been configured yet." });
    const username = typeof request.body?.username === "string" ? request.body.username.trim() : "";
    const password = typeof request.body?.password === "string" ? request.body.password : "";
    const hash = username === configured.username ? configured.passwordHash : dummyHash;
    const valid = await bcrypt.compare(password, hash);
    if (!valid || username !== configured.username) {
      recordFailure(ip);
      return response.status(401).json({ error: "Username or password is incorrect." });
    }
    attempts.delete(ip);
    createSession(request, response, configured.username);
    response.json({ authenticated: true, username: configured.username });
  } catch (error) {
    console.error("Login failed:", error);
    response.status(500).json({ error: "Workbench could not complete sign in." });
  }
});

app.post("/api/auth/logout", sameOrigin, (request, response) => {
  const token = cookies(request)[cookieName];
  if (token) sessions.delete(token);
  response.setHeader("Set-Cookie", sessionCookie(request, "", 0));
  response.status(204).end();
});

app.get("/api/data", requireAuth, (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.json(repository.load());
});

app.put("/api/data", requireAuth, sameOrigin, async (request, response) => {
  const expected = request.get("if-match");
  const revision = expected === undefined ? undefined : Number(expected);
  if (expected !== undefined && !Number.isInteger(revision)) return response.status(400).json({ error: "Invalid revision." });
  try {
    const result = await repository.replace(request.body?.data, revision);
    response.setHeader("Cache-Control", "no-store");
    response.json(result);
  } catch (error) {
    if (error?.code === "CONFLICT") return response.status(409).json({ error: error.message, ...error.current });
    response.status(400).json({ error: error instanceof Error ? error.message : "Notebook data could not be saved." });
  }
});

app.post("/api/videos", requireAuth, sameOrigin, (request, response) => {
  videoUpload.single("video")(request, response, async uploadError => {
    if (uploadError) {
      const tooLarge = uploadError.code === "LIMIT_FILE_SIZE";
      return response.status(tooLarge ? 413 : 400).json({ error: tooLarge ? "Video exceeds the 250 MB limit." : uploadError.message || "Video upload failed." });
    }
    if (!request.file) return response.status(400).json({ error: "Choose a video to upload." });
    const expected = request.get("if-match");
    const revision = expected === undefined ? undefined : Number(expected);
    if (expected !== undefined && !Number.isInteger(revision)) {
      await fs.rm(request.file.path, { force: true });
      return response.status(400).json({ error: "Invalid revision." });
    }
    try {
      const result = await repository.addVideo({
        uploadedPath: request.file.path,
        name: request.file.originalname,
        mime: request.file.mimetype,
        size: request.file.size,
        sessionId: request.body?.sessionId,
        text: request.body?.text,
        expectedRevision: revision
      });
      response.setHeader("Cache-Control", "no-store");
      response.status(201).json(result);
    } catch (error) {
      await fs.rm(request.file.path, { force: true });
      if (error?.code === "CONFLICT") return response.status(409).json({ error: error.message, ...error.current });
      console.error("Video upload failed:", error);
      response.status(400).json({ error: error instanceof Error ? error.message : "Video upload failed." });
    }
  });
});

app.get("/api/attachments/:id", requireAuth, (request, response) => {
  const attachment = repository.attachment(request.params.id);
  if (!attachment) return response.status(404).json({ error: "Attachment not found." });
  response.type(attachment.mime);
  response.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(attachment.name)}`);
  response.setHeader("Cache-Control", "private, max-age=3600");
  response.sendFile(attachment.path);
});

app.get("/api/attachments/:id/:variant", requireAuth, (request, response) => {
  const attachment = repository.attachment(request.params.id, request.params.variant);
  if (!attachment) return response.status(404).json({ error: "Video asset not found." });
  response.type(attachment.mime);
  response.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(attachment.name)}`);
  response.setHeader("Cache-Control", "private, max-age=3600");
  response.sendFile(attachment.path);
});

app.get("/api/backup", requireAuth, async (_request, response) => {
  try {
    const archive = await repository.backupZip();
    response.setHeader("Cache-Control", "no-store");
    response.type("application/zip");
    response.setHeader("Content-Disposition", `attachment; filename="workbench-backup-${new Date().toISOString().slice(0, 10)}.zip"`);
    response.send(archive);
  } catch (error) {
    console.error("Backup failed:", error);
    response.status(500).json({ error: "Backup could not be generated." });
  }
});

app.post("/api/backup/import", requireAuth, sameOrigin, (request, response) => {
  backupUpload.single("backup")(request, response, async uploadError => {
    if (uploadError) {
      const tooLarge = uploadError.code === "LIMIT_FILE_SIZE";
      return response.status(tooLarge ? 413 : 400).json({ error: tooLarge ? "Backup exceeds the server restore limit." : uploadError.message || "Backup upload failed." });
    }
    if (!request.file) return response.status(400).json({ error: "Choose a Workbench ZIP backup." });
    const expected = request.get("if-match");
    const revision = expected === undefined ? undefined : Number(expected);
    if (expected !== undefined && !Number.isInteger(revision)) {
      await fs.rm(request.file.path, { force: true });
      return response.status(400).json({ error: "Invalid revision." });
    }
    try {
      const result = await repository.restoreBackup(request.file.path, revision);
      response.setHeader("Cache-Control", "no-store");
      response.json(result);
    } catch (error) {
      if (error?.code === "CONFLICT") return response.status(409).json({ error: error.message, ...error.current });
      console.error("Backup import failed:", error);
      response.status(400).json({ error: error instanceof Error ? error.message : "Backup could not be imported." });
    } finally {
      await fs.rm(request.file.path, { force: true });
    }
  });
});

app.get("/api/notebooks/:id/export", requireAuth, async (request, response) => {
  try {
    const archive = await repository.notebookZip(request.params.id);
    if (!archive) return response.status(404).json({ error: "Notebook not found." });
    response.type("application/zip");
    response.setHeader("Content-Disposition", `attachment; filename="workbench-notebook-${new Date().toISOString().slice(0, 10)}.zip"`);
    response.send(archive);
  } catch (error) {
    console.error("Notebook export failed:", error);
    response.status(500).json({ error: "Notebook export could not be generated." });
  }
});

setInterval(() => {
  const now = Date.now();
  for (const [token, session] of sessions) if (session.expiresAt <= now) sessions.delete(token);
  for (const [ip, record] of attempts) if (now - record.startedAt > 15 * 60 * 1000) attempts.delete(ip);
}, 15 * 60 * 1000).unref();

app.use(express.static(path.join(root, "dist"), {
  index: false,
  maxAge: "7d",
  setHeaders(response, file) {
    if (file.endsWith("index.html")) response.setHeader("Cache-Control", "no-store");
  }
}));
app.use((request, response, next) => {
  if (request.method !== "GET" || request.path.startsWith("/api/")) return next();
  response.setHeader("Cache-Control", "no-store");
  response.sendFile(path.join(root, "dist", "index.html"));
});
app.use((_request, response) => response.status(404).json({ error: "Not found." }));

app.listen(port, "0.0.0.0", () => {
  console.log(`Workbench listening on http://0.0.0.0:${port}`);
  console.log(`Authentication data: ${authFile}`);
});
