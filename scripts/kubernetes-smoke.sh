#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "${AGENT_DISPOSABLE_DEVICE:-}" != true ]; then
  test "${GITHUB_REPOSITORY:-}" = everhush/AgentPlatform
  test "${RUNNER_ENVIRONMENT:-}" = github-hosted
fi
mkdir -p evidence
kubectl apply --dry-run=server -f infra/base/app.yaml
kubectl apply -f infra/base/app.yaml
kubectl -n agent-platform rollout status deployment/agent-api --timeout=300s
kubectl -n agent-platform get deployment agent-api -o jsonpath='{.spec.template.spec.containers[0].image}' | grep -Fx 'localhost/agent-platform:ci'
kubectl -n agent-platform port-forward --address 127.0.0.1 service/agent-api 13000:3000 >evidence/port-forward.log 2>&1 &
pid=$!
cleanup() { kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; }
trap cleanup EXIT
for attempt in $(seq 1 30); do
  kill -0 "$pid"
  if curl --fail --silent --max-time 5 http://127.0.0.1:13000/api/v1/health >evidence/health.json && jq -e '.status == "ok"' evidence/health.json; then
    kubectl -n agent-platform get pods -o wide >evidence/pods.txt
    kubectl -n agent-platform get cluster agent-db >evidence/database-status.txt
    git rev-parse HEAD >evidence/commit.txt
    exit 0
  fi
  sleep 2
done
echo 'Kubernetes application liveness failed' >&2
exit 1
