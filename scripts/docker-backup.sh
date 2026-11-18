#!/usr/bin/env bash

set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/_common.sh"

require_docker

if container_running; then
	echo "Stop Workbench before taking a filesystem backup:" >&2
	echo "  scripts/docker-stop.sh" >&2
	exit 1
fi

if ! docker volume inspect "$VOLUME_NAME" >/dev/null 2>&1; then
	echo "Volume $VOLUME_NAME does not exist." >&2
	exit 1
fi

BACKUP_DIR="${WORKBENCH_BACKUP_DIR:-$PROJECT_DIR/backups}"
mkdir -p "$BACKUP_DIR"
BACKUP_DIR="$(cd -- "$BACKUP_DIR" && pwd)"
FILENAME="workbench-data-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"

docker run --rm \
	-v "$VOLUME_NAME:/data:ro" \
	-v "$BACKUP_DIR:/backup" \
	alpine:3.21 \
	tar -czf "/backup/$FILENAME" -C /data .

echo "Backup created: $BACKUP_DIR/$FILENAME"
