# Data and backups

## Canonical data

In production, the server data directory is the source of truth:

```text
<data-dir>/
├── auth.json
├── workbench.sqlite
├── workbench.sqlite-wal       # may exist while running
├── workbench.sqlite-shm       # may exist while running
├── attachments/
│   └── <notebook-id>/
│       ├── <opaque-name>.<ext>
│       ├── <opaque-name>.playback.mp4
│       └── <opaque-name>.thumbnail.jpg
└── uploads/                   # temporary upload staging
```

`auth.json` contains the username, password hash, and configurable security and
upload settings. SQLite contains notebook records and attachment metadata.
`attachments/` contains original bytes and generated video assets.

The browser also caches the most recent data snapshot in `localStorage` under
`workbench:v2:data`. This is a convenience and recovery cache; it is not a
substitute for backing up the server data directory.

## Domain relationships

Internally, a notebook is represented as a `Project`.

```text
Notebook/Project
├── Session
│   └── Capture
│       └── Attachment (optional)
└── Milestone
```

A capture is a note, decision, photo, video, or file associated with a session.
Rich session content is stored as Tiptap JSON.

## Size limits

| Content | Limit |
| --- | --- |
| Browser development snapshot | About 3 MiB encoded JSON |
| Photo after browser processing | 5 MiB by default (1–25 MiB) |
| Ordinary file selected in the UI | 10 MiB by default (1–50 MiB) |
| Video upload | 250 MiB by default (1–2048 MiB) |
| Backup upload | 1 GiB by default (1–2048 MiB) |

Photos are progressively resized and recompressed in the browser. Videos are
uploaded directly and do not become data URLs. Production limits are configured
under **Settings & About → Upload limits**, persisted in `auth.json`, and also
applied while restoring attachments from a backup.

## Application ZIP backup

Use **Settings & About → Export backup** for a portable backup. In production,
the ZIP contains:

```text
workbench.json
attachments/
└── <attachment-id>-<original-name>
```

The manifest identifies itself as:

```json
{
  "app": "workbench-backup",
  "version": 2
}
```

Restore the ZIP from Settings. Restore replaces the complete current dataset,
including attachments. It validates relationships and size limits, stages
files before changing live data, and uses the current repository revision to
reject a concurrent restore.

Videos are restored from their originals; playback copies and thumbnails are
regenerated with FFmpeg. Large video backups can therefore take time to
restore.

Older version 1 JSON exports remain useful in browser-local development, but
the production restore endpoint accepts the version 2 ZIP format.

## Notebook export

Each notebook can be exported independently. Its ZIP contains:

```text
notebook.json
files/
└── <attachment-id>-<original-name>
```

The manifest uses `app: "workbench-notebook"` and `version: 1`. It includes the
selected notebook, its sessions, captures, milestones, and attachment metadata.
This is an interchange/export artifact; the current UI restores complete
Workbench backup ZIPs, not individual notebook exports.

## Filesystem backup

For disaster recovery of a Docker deployment:

```sh
scripts/docker-stop.sh
scripts/docker-backup.sh
scripts/docker-start.sh
```

The backup script archives the whole Docker volume to
`backups/workbench-data-<UTC timestamp>.tar.gz` by default. It requires the
container to be stopped so SQLite and attachment files form a consistent
snapshot.

To use another destination:

```sh
WORKBENCH_BACKUP_DIR="$HOME/secure-backups" scripts/docker-backup.sh
```

Treat filesystem archives as secrets because they contain the password hash,
database, and every original attachment.

## Restore strategy

Prefer the in-application ZIP for moving data between healthy Workbench
instances. Prefer a complete filesystem archive for disaster recovery,
including account configuration.

Before restoring a filesystem archive:

1. stop the Workbench process;
2. preserve the current data directory or volume;
3. restore the archive as one unit, including SQLite journal files if present;
4. ensure ownership permits the runtime user to read and write all files;
5. restart and verify authentication, recent records, and several attachments.

Do not copy a live `workbench.sqlite` file by itself. WAL data may contain
committed changes not yet checkpointed into the main database.

## Retention recommendations

- Keep more than one dated backup.
- Store at least one copy away from the Workbench host.
- Periodically test restoration to a separate instance.
- Back up before upgrades, credential recovery, or storage maintenance.
- Verify that backups include large original videos, not only generated
  playback files.
