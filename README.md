# Workbench

A responsive, self-hosted notebook for recording software, electronics
and workshop sessions as they happen. The prototype includes rich session notes,
quick notes, decisions, photographs and small files, timelines and milestones,
checkpoints, search, and portable JSON/ZIP backups.

[Documentation](docs/README.md) ·
[Deployment guide](docs/deployment.md) ·
[Changelog](CHANGELOG.md) ·
[Contributing](CONTRIBUTING.md)

## Run locally

Requires Node.js 24 or newer (for the built-in SQLite driver without the Node 22
experimental warning). Video processing also requires FFmpeg on `PATH`; the
Docker image includes it automatically.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite (normally `http://localhost:5173`).
Authentication is bypassed by the Vite development server.

```sh
npm test       # focused domain and persistence checks
npm run build  # type-check and production bundle
npm start      # authenticated production server on port 8080
```

For the authenticated container:

```sh
docker build -t workbench .
docker volume create workbench-data
docker run --rm -p 8080:8080 -v workbench-data:/data workbench
```

### Docker helper scripts

The scripts use `workbench:latest`, a container named `workbench`, a volume named
`workbench-data`, and host port `8080` by default:

```sh
scripts/docker-build.sh          # build the production image
scripts/docker-start.sh          # create the volume and start Workbench
scripts/docker-logs.sh           # follow server logs
scripts/docker-inspect-data.sh   # show the volume location and contents
scripts/docker-stop.sh           # remove the container but keep its data
scripts/docker-backup.sh         # archive a stopped data volume to backups/
scripts/docker-delete-data.sh    # confirmed permanent volume deletion
```

Docker builds made through `scripts/docker-build.sh` embed the semantic version,
source commit, build hash, build time, and data schema version shown under
Settings & About. Set `WORKBENCH_SOURCE_COMMIT` to override the detected commit.

Names and paths can be overridden when needed:

```sh
WORKBENCH_PORT=9000 scripts/docker-start.sh
WORKBENCH_VOLUME=my-workbench-data scripts/docker-inspect-data.sh
WORKBENCH_BACKUP_DIR="$HOME/backups" scripts/docker-backup.sh
```

The first browser to open a new deployment receives a one-time setup screen for
creating the single username and password. The password is hashed with bcrypt.
Mount `/data` persistently: it contains `auth.json`, `workbench.sqlite`, SQLite
journal files and the `attachments/<notebook-id>/` directories. Login sessions use random
HTTP-only, SameSite cookies and expire after 30 days by default. The lifetime can
be set from 1 to 365 days under Settings & About. Failed logins are throttled.

Production deployments should be placed behind an HTTPS reverse proxy. Set
`TRUST_PROXY=1` when TLS terminates at that proxy so secure cookies are issued.
There is intentionally no password-reset email flow; an administrator can stop
the server and remove `auth.json` from the private data volume to perform setup
again.

## Notebook data

The Express server is the source of truth. SQLite stores normalized notebooks,
sessions, captures, milestones and attachment metadata; original attachment
bytes live under `/data/attachments/<notebook-id>/`. Authenticated JSON APIs provide
revision-aware autosave and reject stale writes.

The browser keeps a local recovery cache. A new backend always initializes
empty, and an intentionally empty server is never seeded. Settings / About can
export and restore a complete ZIP backup containing `workbench.json` and every
original attachment. Older JSON backups remain importable.

Each notebook also has an **Export ZIP** action. Its archive contains a
`notebook.json` manifest with the notebook, sessions, captures, milestones and
attachment metadata, plus the original stored attachment bytes under `files/`.

Photos are progressively resized and recompressed in the browser with a default
5 MB limit; ordinary files default to 10 MB. Videos default to 250 MB and are streamed
directly to the server. FFmpeg preserves the original and generates an H.264/AAC
MP4 playback copy plus a JPEG thumbnail, allowing iPhone videos to play in
desktop browsers. Photo, file, video, and backup upload limits can be changed
under Settings & About. The backend
allows the same notebook data to be opened from another authenticated browser,
but does not provide real-time
collaborative merging, multi-user accounts, or general-purpose large-file storage.

## Project status

Workbench is pre-1.0 software. Back up data before every upgrade and review the
[changelog](CHANGELOG.md) for compatibility and migration notes. The latest
release is the only supported version.

Bug reports and contributions are welcome. Read
[CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request and report
security issues privately as described in [SECURITY.md](SECURITY.md).

## License

Workbench is available under the [MIT License](LICENSE).
