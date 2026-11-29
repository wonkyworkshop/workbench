# Deployment and operations

## Recommended Docker deployment

Build and start Workbench with the repository helpers:

```sh
scripts/docker-build.sh
scripts/docker-start.sh
```

Defaults:

| Resource | Default |
| --- | --- |
| Image | `workbench:latest` |
| Container | `workbench` |
| Volume | `workbench-data` |
| Host port | `8080` |
| Container data path | `/data` |

Open `http://localhost:8080` and complete first-run setup. The Docker image
includes FFmpeg, runs as the unprivileged `node` user, and exposes a health
check against `/api/auth/status`.

Do not start the container without persistent storage mounted at `/data`.
Removing and recreating the container is safe when the volume is retained.

## Helper scripts

| Script | Action |
| --- | --- |
| `scripts/docker-build.sh` | Build the production image |
| `scripts/docker-start.sh` | Create the volume and start/recreate the container |
| `scripts/docker-logs.sh` | Follow container logs |
| `scripts/docker-inspect-data.sh` | Show volume details and list stored data |
| `scripts/docker-stop.sh` | Remove the container while retaining the volume |
| `scripts/docker-backup.sh` | Archive a stopped data volume |
| `scripts/docker-delete-data.sh` | Permanently delete the volume after confirmation |

Override helper defaults with environment variables:

```sh
WORKBENCH_PORT=9000 scripts/docker-start.sh
WORKBENCH_VOLUME=my-workbench-data scripts/docker-start.sh
WORKBENCH_IMAGE=registry.example/workbench:0.2.0 scripts/docker-build.sh
WORKBENCH_CONTAINER=my-workbench scripts/docker-start.sh
WORKBENCH_BACKUP_DIR="$HOME/backups" scripts/docker-backup.sh
```

Use the same overrides for every lifecycle command so each script targets the
same container and volume.

## Direct Node.js deployment

```sh
npm ci
npm run build
NODE_ENV=production WORKBENCH_DATA_DIR=/var/lib/workbench PORT=8080 npm start
```

The service must have read/write access to `WORKBENCH_DATA_DIR`. FFmpeg and
ffprobe must be installed for video upload and for restoring backups containing
videos.

Run the service under a process supervisor. Login sessions are in memory, so a
restart signs in all browsers again.

## Server configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP listen port |
| `WORKBENCH_DATA_DIR` | `.workbench-data` beside `server.mjs` | Database, account, uploads, and attachments |
| `TRUST_PROXY` | unset | Set to `1` when one trusted reverse proxy terminates TLS |
| `WORKBENCH_VIDEO_MAX_BYTES` | `262144000` | Initial video limit for a new account |
| `WORKBENCH_BACKUP_MAX_BYTES` | `1073741824` | Initial backup import limit for a new account |
| `WORKBENCH_JSON_MAX_BYTES` | `83886080` | Hard request-body ceiling for data containing photo and file attachments |
| `WORKBENCH_SUMMARY_USERNAME_FILE` | unset | File containing the summary username |
| `WORKBENCH_SUMMARY_PASSWORD_FILE` | unset | File containing the summary password |
| `WORKBENCH_SUMMARY_USERNAME` | unset | Summary username when a secret file is not used |
| `WORKBENCH_SUMMARY_PASSWORD` | unset | Summary password when a secret file is not used |
| `FFMPEG_PATH` | `ffmpeg` | FFmpeg executable |
| `FFPROBE_PATH` | `ffprobe` | ffprobe executable |

After account setup, upload limits are managed from Settings & About and stored
in `auth.json`. Reverse-proxy body limits must be at least as large as the
configured Workbench limits.

Use dedicated summary credentials. Use a password with at least 32 characters.
Do not reuse the interactive Workbench password. The credentials enable only
`GET /summary`. Secret files are preferred over direct environment variables
because environment values may be visible through process or container
inspection.

## Reverse proxy and HTTPS

Use HTTPS when Workbench is reachable outside a trusted local network. Forward
the original `Host` and protocol, and set `TRUST_PROXY=1` so Express recognizes
the TLS connection and marks the session cookie `Secure`.

Example nginx location:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 1g;
    proxy_read_timeout 15m;
}
```

Only configure `TRUST_PROXY=1` when requests reach Workbench through a trusted
single proxy. Ensure proxy upload and timeout settings accommodate the
Workbench limits and synchronous video conversion.

## Security notes

- Workbench is designed for one account, not public registration or multiple
  users.
- Passwords must contain 12–200 characters and are hashed with bcrypt.
- Eight failed login attempts from an IP within 15 minutes trigger throttling.
- Helmet provides CSP and other browser security headers.
- Cookies are HTTP-only and `SameSite=Strict`.
- There is no email-based password reset.
- Files and the SQLite database contain private notebook data; protect the data
  directory and backups accordingly.

## Account recovery

To reset credentials, stop Workbench, make a backup, and remove only
`auth.json` from the private data directory or volume. Start the server and use
the first-run setup screen again. The database and attachments remain intact.

Do not use `scripts/docker-delete-data.sh` for an account reset; that command
deletes the account, database, and all attachments.

## Upgrades

1. Export an application backup and/or take a stopped-volume backup.
2. Stop the existing container.
3. Build or pull the new image.
4. Start it with the same persistent volume.
5. Verify sign-in, recent notebooks, attachments, and the Settings build
   information.

The current database schema version is `1`. Review release-specific migration
notes before introducing a future image with a newer schema.
