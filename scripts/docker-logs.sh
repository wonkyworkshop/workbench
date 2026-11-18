#!/usr/bin/env bash

set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/_common.sh"

require_docker

if ! container_exists; then
	echo "$CONTAINER_NAME is not present. Start it first." >&2
	exit 1
fi

docker logs --follow --tail 100 "$CONTAINER_NAME"
