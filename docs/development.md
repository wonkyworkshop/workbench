# Development

## Prerequisites

- Node.js 24 or newer. The backend uses the built-in `node:sqlite` module.
- npm, using the lockfile in this repository.
- FFmpeg and ffprobe on `PATH` when testing production video uploads.
- Docker, optionally, for testing the production image and helper scripts.

## Install and run

```sh
npm ci
npm run dev
```

Vite listens on `http://localhost:5173` by default. In this mode authentication
is intentionally bypassed and data is saved to the browser's `localStorage`.
The Express API is not started.

To test the real production path locally:

```sh
npm run build
WORKBENCH_DATA_DIR=.workbench-data npm start
```

Open `http://localhost:8080`. On the first visit, create a username and a
password of at least 12 characters. `.workbench-data/` is ignored by Git.

## Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm test` | Run all Vitest tests once |
| `npm run build` | Type-check the app and build `dist/` |
| `npm run preview` | Preview the Vite bundle without the Express API |
| `npm start` | Start the production Express server; build first |

`npm run preview` is useful for inspecting the static bundle, but it is not a
complete Workbench deployment because authentication and data APIs are absent.

## Tests

The current suite covers:

- local storage serialization, quota failures, and import validation;
- notebook and session deletion transitions;
- SQLite round trips and attachment persistence;
- stale-revision rejection;
- complete ZIP backup and restore.

Run the same checks expected before merging:

```sh
npm test
npm run build
```

Repository tests create isolated temporary directories and do not use the
developer's `.workbench-data/`.

## Build metadata

`vite.config.ts` embeds the following values in the client:

- package version;
- source commit;
- a build hash;
- build timestamp;
- data schema version.

The source commit defaults to `git rev-parse HEAD`. Set
`VITE_SOURCE_COMMIT` for a direct build or `WORKBENCH_SOURCE_COMMIT` when using
`scripts/docker-build.sh` to override it.

## Releases

Forgejo Actions and GitHub Actions run `npm test` and `npm run build` for every
branch push and pull request. Releases use semantic tags and require the tag,
both package files, and a dated `CHANGELOG.md` section to agree.

The complete maintainer procedure and verification checklist are in the
[release process](releasing.md).

A tag such as `v0.2.0` publishes the container as `0.2.0`, `0.2`, `0`, and
`latest` in the Forgejo package registry, then creates a Forgejo release.
Prerelease tags such as `v0.2.0-rc.1` publish only their exact version and are
marked as prereleases. Release notes are generated from Conventional Commit
subjects (`feat:`, `fix:`, `docs:`, and similar); breaking changes use `!` or a
`BREAKING CHANGE:` footer. Clear commit subjects produce more useful notes.

### Forgejo configuration

The Forgejo release workflow uses a commit-pinned Kaniko action to build and
publish the container without exposing a Docker daemon to the job. Add an Actions secret
named `WORKFLOW_TOKEN` containing a Forgejo access token owned by the repository
owner with `write:package` scope. Package-scoped tokens cannot be
restricted to specific repositories in Forgejo, so select all repositories and
grant no unrelated scopes. The temporary workflow token remains responsible
for creating the Forgejo release.

GitHub publishes the equivalent image to GitHub Container Registry and creates
a GitHub Release using its short-lived `GITHUB_TOKEN`; no additional release
secret is required. Repository Actions settings must allow read and write
workflow permissions.

## Code organization

- Keep domain relationships and reusable transformations in `src/domain.ts`.
- Keep browser cache format validation in `src/storage.ts`.
- UI and synchronization currently live in `src/App.tsx`.
- Authentication UI belongs in `src/Auth.tsx`.
- HTTP concerns belong in `server.mjs`.
- SQLite, files, media processing, and archive formats belong in
  `backend/repository.mjs`.

The TypeScript configuration is strict and emits no files during type-checking;
Vite produces the browser bundle.

## Common development pitfalls

### A feature works under Vite but not in production

Vite uses browser-local persistence and skips `AuthGate`. Build and run
`server.mjs` to exercise cookies, revisions, SQLite, upload limits, and CSP.

### Video upload is unavailable

Video upload is production-only. Ensure both `ffmpeg` and `ffprobe` are on
`PATH`, or set `FFMPEG_PATH` and `FFPROBE_PATH`.

### The production UI is stale

`npm start` serves the existing `dist/` directory. Run `npm run build` after
frontend changes.

### A save returns a conflict

Another browser changed the global repository revision. The server deliberately
rejects stale writes rather than merging snapshots.
