#!/usr/bin/env bash

set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd -- "$SCRIPT_DIR/.." && pwd)"
source "$SCRIPT_DIR/_common.sh"

require_docker
SOURCE_COMMIT="${WORKBENCH_SOURCE_COMMIT:-$(git -C "$PROJECT_DIR" rev-parse HEAD 2>/dev/null || printf 'unknown')}"
echo "Building $IMAGE_NAME..."
docker build --build-arg "SOURCE_COMMIT=$SOURCE_COMMIT" -t "$IMAGE_NAME" "$PROJECT_DIR"
echo "Built $IMAGE_NAME"
