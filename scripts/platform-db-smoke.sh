#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "${AGENT_DISPOSABLE_DEVICE:-}" != true ]; then
  test "${GITHUB_REPOSITORY:-}" = everhush/AgentPlatform
  test "${RUNNER_ENVIRONMENT:-}" = github-hosted
fi
npm ci --no-audit --no-fund
mkdir -p evidence
uri=$(kubectl -n agent-platform get secret agent-db-app -o jsonpath='{.data.uri}' | base64 -d)
test -n "$uri"
if [ "${GITHUB_ACTIONS:-}" = true ]; then
  printf '::add-mask::%s\n' "$uri"
fi
kubectl -n agent-platform port-forward --address 127.0.0.1 svc/agent-db-rw 15432:5432 >evidence/db-forward.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
for attempt in $(seq 1 30); do
  kill -0 "$pid"
  if grep -q 'Forwarding from 127.0.0.1:15432' evidence/db-forward.log; then break; fi
  sleep 1
done
grep -q 'Forwarding from 127.0.0.1:15432' evidence/db-forward.log
DATABASE_URL="$uri" AGENT_CI_DATABASE_TEST=true node tests/integration/platform.ts | tee evidence/platform-db.txt
