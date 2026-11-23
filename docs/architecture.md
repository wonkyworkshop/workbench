# Architecture

## Overview

Workbench is a React single-page application served by a small Express server.
The production server owns the canonical data and stores structured records in
SQLite. Original attachment bytes are stored on disk. The browser retains a
best-effort local cache for recovery and faster startup, but that cache is not
authoritative in production.

```text
Browser
  React + React Router + Tiptap
       |
       | same-origin JSON, multipart uploads, and downloads
       v
Express server (server.mjs)
  authentication | API | static dist/
       |
       v
Repository (backend/repository.mjs)
  SQLite metadata + attachment files + FFmpeg
```

There is no separate database service, queue, or object store.

## Frontend

`src/main.tsx` mounts the application under `AuthGate` and `BrowserRouter`.

`src/App.tsx` contains the main UI and client synchronization logic:

- notebooks (`Project` in the internal type names);
- work sessions and rich-text session notes;
- notes, decisions, photos, videos, and files captured against sessions;
- milestones, checkpoints, search, and exports;
- a 350 ms debounced autosave;
- polling for newer server revisions every two seconds while the page is
  visible and locally saved.

Tiptap stores rich text as a JSON document rather than HTML. Most application
state uses the interfaces in `src/domain.ts`.

### Runtime modes

The frontend has two persistence modes:

| Mode | Source of truth | Authentication | Important limitations |
| --- | --- | --- | --- |
| `npm run dev` | Browser `localStorage` | Bypassed | No server video upload or ZIP restore |
| Production | Express API and SQLite | Required | Browser storage is only a recovery cache |

The development cache key is `workbench:v2:data`; writes larger than roughly
3 MiB of encoded JSON are rejected. Production attachment limits are separate
and are described in [Data and backups](data-and-backups.md).

## Server

`server.mjs` is responsible for:

- first-run account setup and password verification;
- in-memory login sessions and login throttling;
- dedicated read-only Basic authentication for the aggregate summary;
- same-origin checks on mutating requests;
- API routing and upload limits;
- security headers through Helmet;
- serving the Vite production bundle and SPA fallback.

The server creates one repository at startup. `backend/repository.mjs` owns all
database and attachment operations.

## Persistence model

SQLite uses these tables:

- `meta` — repository revision, initialization state, and schema version;
- `projects` — notebooks and their descriptive metadata;
- `sessions` — dated rich-text work sessions;
- `captures` — notes, decisions, and references to attachments;
- `attachments` — file metadata and opaque stored paths;
- `milestones` — dated notebook milestones.

Foreign keys are enabled. Deleting a notebook cascades to its sessions,
captures, and milestones. Attachment cleanup is coordinated by the repository
because bytes also exist outside SQLite.

SQLite runs in WAL mode. The data directory therefore may contain
`workbench.sqlite`, `workbench.sqlite-wal`, and `workbench.sqlite-shm`; all of
them must remain together while the server is running.

Original files are stored below:

```text
<data-dir>/attachments/<notebook-id>/<sha256-of-attachment-id>.<extension>
```

The stored name does not trust the uploaded filename. The original filename and
MIME type remain in SQLite for downloads and display.

## Revision and synchronization model

Every successful repository mutation increments a global integer revision.
Clients send their last observed revision in the `If-Match` header.

1. The browser loads `GET /api/data` and remembers its revision.
2. An edit triggers `PUT /api/data` with `If-Match`.
3. If the revision still matches, the repository replaces the normalized
   snapshot in one SQLite transaction and returns the new revision.
4. If another client wrote first, the server returns `409 Conflict` with the
   current snapshot.

This prevents silent stale overwrites. It is optimistic concurrency, not
collaborative merging: users must reload or otherwise resolve a conflict.
Polling allows an idle, clean browser to adopt a newer snapshot.

## Attachments and video

Photos and ordinary files enter the normal data snapshot as data URLs. The
repository decodes new data URLs, writes the bytes to disk, and returns
authenticated attachment URLs in subsequent snapshots.

Video uses a dedicated multipart endpoint so large files do not pass through
JSON or browser storage. The server:

1. streams the upload to a temporary file;
2. validates it with `ffprobe`;
3. preserves the original;
4. creates an H.264/AAC MP4 playback copy with `ffmpeg`;
5. creates a JPEG thumbnail;
6. commits attachment and capture records if the revision is still current.

Video processing is synchronous from the caller's perspective. A concurrent
write during conversion causes a conflict and the generated files are removed.

## Authentication and trust boundaries

Workbench has one account. The password hash is stored in `auth.json` using
bcrypt. Session tokens:

- are random 256-bit values;
- exist only in server memory;
- are sent in an HTTP-only, `SameSite=Strict` cookie;
- expire after 30 days by default, with a configurable 1–365 day lifetime stored
  in `auth.json`;
- are lost when the process restarts.

Mutating endpoints compare the request `Origin`, when supplied, with `Host`.
Attachment routes require authentication. Production deployments exposed
beyond a trusted LAN should use an HTTPS reverse proxy.
