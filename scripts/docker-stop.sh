#!/usr/bin/env bash

set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/_common.sh"

require_docker

if ! container_exists; then
	echo "$CONTAINER_NAME is not present."
	exit 0
fi

docker container rm -f "$CONTAINER_NAME" >/dev/null
echo "Stopped and removed container $CONTAINER_NAME."
echo "Volume $VOLUME_NAME was kept."
