#!/usr/bin/env bash
set -euo pipefail

STACK_NAME="play-swarm"
ORCH_URL="http://localhost:4000/health"

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || { echo "Missing required command: $1" >&2; exit 1; }
}

retry_curl() {
  local url="$1"; local tries="${2:-30}"; local delay="${3:-2}"
  for ((i=1; i<=tries; i++)); do
    if curl -sfS "$url" >/dev/null; then
      return 0
    fi
    sleep "$delay"
  done
  return 1
}

main() {
  require_cmd docker
  require_cmd curl

  echo "Checking stack services for '$STACK_NAME'..."
  docker stack services "$STACK_NAME" || { echo "Stack '$STACK_NAME' not found. Deploy first." >&2; exit 1; }

  echo "Waiting for orchestrator health at $ORCH_URL ..."
  if retry_curl "$ORCH_URL" 60 2; then
    echo "Orchestrator is healthy: $(curl -sfS "$ORCH_URL")"
  else
    echo "Orchestrator did not become healthy in time." >&2
    docker service ps ${STACK_NAME}_orchestrator --no-trunc || true
    exit 1
  fi

  echo "Services status:"
  docker service ls | awk 'NR==1 || /'"$STACK_NAME"'/'

  echo "Stack tasks:"
  docker stack ps "$STACK_NAME" || true

  echo "Smoke test passed."
}

main "$@"
