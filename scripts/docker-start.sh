#!/usr/bin/env bash

set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/_common.sh"

require_docker

if ! docker image inspect "$IMAGE_NAME" >/dev/null 2>&1; then
	echo "Image $IMAGE_NAME does not exist. Run scripts/docker-build.sh first." >&2
	exit 1
fi

docker volume create "$VOLUME_NAME" >/dev/null

if container_running; then
	echo "$CONTAINER_NAME is already running at http://localhost:$HOST_PORT"
	exit 0
fi

if container_exists; then
	docker container rm "$CONTAINER_NAME" >/dev/null
fi

docker run -d \
	--name "$CONTAINER_NAME" \
	--restart unless-stopped \
	-p "$HOST_PORT:8080" \
	-e "TRUST_PROXY=${TRUST_PROXY:-0}" \
	-v "$VOLUME_NAME:/data" \
	"$IMAGE_NAME" >/dev/null

echo "Workbench started at http://localhost:$HOST_PORT"
LAN_IP="$(ip route get 1.1.1.1 2>/dev/null | awk '{ for (i = 1; i <= NF; i++) if ($i == "src") { print $(i + 1); exit } }' || true)"
if [ -n "$LAN_IP" ]; then
	echo "On your local network: http://$LAN_IP:$HOST_PORT"
fi
echo "Data volume: $VOLUME_NAME"
echo "Follow logs with: scripts/docker-logs.sh"
