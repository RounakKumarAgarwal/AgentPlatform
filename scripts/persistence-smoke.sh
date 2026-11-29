#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "${AGENT_DISPOSABLE_DEVICE:-}" != true ]; then
  test "${GITHUB_REPOSITORY:-}" = everhush/AgentPlatform
  test "${RUNNER_ENVIRONMENT:-}" = github-hosted
fi
npm ci --no-audit --no-fund
kubectl -n agent-platform port-forward --address 127.0.0.1 svc/agent-db-rw 15432:5432 >/tmp/agent-db-forward.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true' EXIT
for attempt in $(seq 1 30); do
  if (echo >/dev/tcp/127.0.0.1/15432) 2>/dev/null; then break; fi
  sleep 1
done
uri=$(kubectl -n agent-platform get secret agent-db-app -o jsonpath='{.data.uri}' | base64 -d)
export DATABASE_URL="${uri/agent-db-rw:5432/127.0.0.1:15432}"
if [ "$DATABASE_URL" = "$uri" ]; then
  export DATABASE_URL="${uri/agent-db-rw.agent-platform:5432/127.0.0.1:15432}"
fi
test "$DATABASE_URL" != "$uri"
unset uri
export AGENT_DISPOSABLE_DATABASE=true
mkdir -p evidence
node scripts/persistence-integration.ts | tee evidence/persistence-repository.txt
unset DATABASE_URL
