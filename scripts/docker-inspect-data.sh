#!/usr/bin/env bash

set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/_common.sh"

require_docker

if ! docker volume inspect "$VOLUME_NAME" >/dev/null 2>&1; then
	echo "Volume $VOLUME_NAME does not exist." >&2
	exit 1
fi

MOUNTPOINT="$(docker volume inspect -f '{{.Mountpoint}}' "$VOLUME_NAME")"
echo "Volume:     $VOLUME_NAME"
echo "Mountpoint: $MOUNTPOINT"
echo
echo "Contents:"
docker run --rm -v "$VOLUME_NAME:/data:ro" alpine:3.21 \
	sh -c "find /data -maxdepth 3 -mindepth 1 -printf '%y  %p\n' 2>/dev/null || find /data -maxdepth 3 -mindepth 1"
