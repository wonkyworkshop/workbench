#!/usr/bin/env bash

set -euo pipefail

IMAGE_NAME="${WORKBENCH_IMAGE:-workbench:latest}"
CONTAINER_NAME="${WORKBENCH_CONTAINER:-workbench}"
VOLUME_NAME="${WORKBENCH_VOLUME:-workbench-data}"
HOST_PORT="${WORKBENCH_PORT:-8080}"

require_docker() {
	if ! command -v docker >/dev/null 2>&1; then
		echo "Docker is required but was not found." >&2
		exit 1
	fi
	if ! docker info >/dev/null 2>&1; then
		echo "Docker is not running or your user cannot access it." >&2
		exit 1
	fi
}

container_exists() {
	docker container inspect "$CONTAINER_NAME" >/dev/null 2>&1
}

container_running() {
	[ "$(docker container inspect -f '{{.State.Running}}' "$CONTAINER_NAME" 2>/dev/null || true)" = "true" ]
}
