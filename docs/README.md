# Workbench documentation

Workbench is a single-user, self-hosted notebook for recording workshop,
software, and electronics sessions. This directory documents the current
implementation and its operating model.

## Contents

- [Architecture](architecture.md) — components, request flow, persistence, and
  concurrency.
- [Development](development.md) — local setup, commands, tests, and the
  differences between development and production.
- [Deployment and operations](deployment.md) — Docker and direct Node.js
  deployment, configuration, security, and routine operations.
- [Data and backups](data-and-backups.md) — data layout, attachment handling,
  export formats, backup, restore, and recovery.
- [HTTP API](api.md) — the server endpoints and response conventions used by
  the web client.
- [Release process](releasing.md) — versioning, changelog requirements,
  publishing, and release verification.

## Quick start

For browser-local development:

```sh
npm ci
npm run dev
```

For the complete authenticated application:

```sh
scripts/docker-build.sh
scripts/docker-start.sh
```

Then open `http://localhost:8080` and create the single Workbench account.

## Source map

| Path | Purpose |
| --- | --- |
| `src/App.tsx` | Main React application, routes, editing, autosave, and exports |
| `src/Auth.tsx` | First-run setup, sign-in, sign-out, and authentication gate |
| `src/domain.ts` | Shared client-side data types and domain helpers |
| `src/storage.ts` | Browser recovery cache and legacy JSON validation |
| `server.mjs` | Express server, authentication, HTTP API, and static assets |
| `backend/repository.mjs` | SQLite repository, attachment storage, video processing, and ZIP archives |
| `scripts/` | Docker build, lifecycle, inspection, and filesystem backup helpers |
| `Dockerfile` | Multi-stage production image |
