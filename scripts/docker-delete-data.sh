#!/usr/bin/env bash

set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
source "$SCRIPT_DIR/_common.sh"

require_docker

if container_exists; then
	echo "The $CONTAINER_NAME container still exists." >&2
	echo "Run scripts/docker-stop.sh before deleting its data." >&2
	exit 1
fi

if ! docker volume inspect "$VOLUME_NAME" >/dev/null 2>&1; then
	echo "Volume $VOLUME_NAME does not exist."
	exit 0
fi

echo "This permanently deletes the account, database, and every attachment."
echo "Volume: $VOLUME_NAME"
read -r -p "Type DELETE to continue: " confirmation

if [ "$confirmation" != "DELETE" ]; then
	echo "Cancelled."
	exit 0
fi

docker volume rm "$VOLUME_NAME"
echo "Deleted volume $VOLUME_NAME."
