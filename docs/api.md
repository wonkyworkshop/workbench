# HTTP API

The API is an internal, same-origin interface used by the Workbench web client.
It is not currently versioned as a public API. All responses are JSON unless an
endpoint returns a file or an empty response.

## Conventions

- Protected endpoints use the `workbench_session` cookie.
- Mutating endpoints perform an origin check.
- Revision-aware mutations accept the current integer revision in `If-Match`.
- A stale revision returns `409 Conflict` and includes the current
  `initialized`, `revision`, and `data` fields.
- Errors generally have the form `{ "error": "Human-readable message" }`.
- `401` means the session is absent or expired.

The canonical snapshot shape is:

```json
{
  "initialized": true,
  "revision": 12,
  "data": {
    "projects": [],
    "sessions": [],
    "captures": [],
    "attachments": [],
    "milestones": []
  }
}
```

## Authentication

### Summary authentication

`GET /summary` uses HTTP Basic authentication. It uses the dedicated
credentials from `WORKBENCH_SUMMARY_USERNAME_FILE` and
`WORKBENCH_SUMMARY_PASSWORD_FILE`. Direct `WORKBENCH_SUMMARY_USERNAME` and
`WORKBENCH_SUMMARY_PASSWORD` values are also supported, though secret files are
preferred. It does not accept the interactive Workbench account or create a
browser session.

The password must contain at least 32 characters. Repeated failed requests are
limited by source address.

### `GET /api/auth/status`

Public. Reports whether an account exists and whether the current request has a
valid session.

```json
{
  "configured": true,
  "authenticated": true,
  "username": "owner",
  "sessionLifetimeDays": 30,
  "uploadLimitsMb": {
    "photo": 5,
    "file": 10,
    "video": 250,
    "backup": 1024
  }
}
```

Authentication and upload settings are returned only for an authenticated request.

## Summary

### `GET /summary`

Protected by dedicated Basic credentials. Returns aggregate counts and the
size of the Workbench data directory. The directory size is cached for five
minutes.

```json
{
  "notebooks": 14,
  "sessions": 86,
  "attachments": 127,
  "storage_bytes": 4832910848
}
```

### `POST /api/auth/setup`

Public but available only before `auth.json` exists.

```json
{
  "username": "owner",
  "password": "at least 12 characters"
}
```

The username must contain 3–64 characters and the password 12–200 characters.
Returns `201 Created`, writes the account configuration, and starts a session.

### `POST /api/auth/login`

Public. Accepts the same JSON fields as setup and starts a session using the
configured lifetime (30 days by default).

Returns `429` after too many failed attempts from the same IP.

### `POST /api/auth/logout`

Clears the current in-memory session and cookie. Returns `204 No Content`.

### `PUT /api/auth/settings`

Protected. Changes authentication or upload settings and renews the current
session. Either setting may be supplied independently.

```json
{
  "sessionLifetimeDays": 30
}
```

The lifetime must be a whole number from 1 to 365 days. The value is persisted
in `auth.json`.

```json
{
  "uploadLimitsMb": {
    "photo": 5,
    "file": 10,
    "video": 250,
    "backup": 1024
  }
}
```

Upload limits are whole megabyte values. Supported ranges are 1–25 MB for
photos, 1–50 MB for files, and 1–2048 MB for videos and backup imports.

## Data

### `GET /api/data`

Protected. Returns the current snapshot with `Cache-Control: no-store`.

### `PUT /api/data`

Protected and revision-aware.

```http
If-Match: 12
Content-Type: application/json
```

```json
{
  "data": {
    "projects": [],
    "sessions": [],
    "captures": [],
    "attachments": [],
    "milestones": []
  }
}
```

The repository validates top-level collections and their relationships, writes
the normalized snapshot in a transaction, persists new data-URL attachments,
removes unreferenced stored files, increments the revision, and returns the new
snapshot.

## Attachments and videos

### `POST /api/videos`

Protected, revision-aware `multipart/form-data` upload.

| Field | Meaning |
| --- | --- |
| `video` | One video file |
| `sessionId` | Target open session |
| `text` | Optional capture note |

The endpoint preserves the original and creates playback and thumbnail
variants. Returns `201 Created` with the new snapshot. Returns `413` when the
configured upload limit is exceeded.

### `GET /api/attachments/:id`

Protected. Returns the original attachment inline.

### `GET /api/attachments/:id/:variant`

Protected. `variant` may be `playback` or `thumbnail` for a processed video.

## Backups and exports

### `GET /api/backup`

Protected. Downloads a complete version 2 Workbench ZIP backup. The response
filename is `workbench-backup-YYYY-MM-DD.zip`.

### `POST /api/backup/import`

Protected, revision-aware `multipart/form-data` upload. The ZIP is sent in the
`backup` field. A successful restore returns the new complete snapshot.

### `GET /api/notebooks/:id/export`

Protected. Downloads a version 1 notebook ZIP containing `notebook.json` and
the notebook's original attachment files. Returns `404` if the notebook does
not exist.

## Status summary

| Status | Typical meaning |
| --- | --- |
| `200` | Successful read, write, login, restore, or download |
| `201` | Account created or video added |
| `204` | Logged out |
| `400` | Invalid input, archive, relationship, revision header, or media |
| `401` | Authentication required |
| `403` | Request origin rejected |
| `404` | Endpoint, notebook, attachment, or video variant not found |
| `409` | Setup already complete/in progress or repository revision conflict |
| `413` | Multipart upload exceeds its configured limit |
| `429` | Login throttled |
| `500` | Authentication configuration, backup generation, or server failure |
