#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "${AGENT_DISPOSABLE_DEVICE:-}" != true ]; then
  test "${GITHUB_REPOSITORY:-}" = everhush/AgentPlatform
  test "${RUNNER_ENVIRONMENT:-}" = github-hosted
fi
revision=$(git rev-parse HEAD)
repo=https://github.com/everhush/AgentPlatform.git
# Only a published commit can be reconciled by Argo CD's repository server.
git ls-remote "$repo" >/dev/null
kubectl create namespace argocd
kubectl apply -n argocd --server-side --force-conflicts -f https://raw.githubusercontent.com/argoproj/argo-cd/v3.6.3/manifests/install.yaml
kubectl -n argocd rollout status deploy/argocd-repo-server --timeout=300s
kubectl -n argocd rollout status statefulset/argocd-application-controller --timeout=300s
kubectl wait crd/applications.argoproj.io --for=condition=Established --timeout=180s
# CI credentials are generated at runtime and never included in evidence.
kubectl create namespace agent-backup-ci
kubectl create namespace velero
kubectl create namespace traefik
user=ci-backup
password=$(openssl rand -hex 24)
kubectl -n agent-backup-ci create secret generic minio-root --from-literal=MINIO_ROOT_USER="$user" --from-literal=MINIO_ROOT_PASSWORD="$password"
kubectl -n agent-platform create secret generic barman-storage --from-literal=access-key="$user" --from-literal=secret-key="$password"
kubectl -n agent-platform label secret barman-storage velero.io/exclude-from-backup=true
credential=$(mktemp)
chmod 600 "$credential"
trap 'rm -f "$credential"' EXIT
printf '[default]\naws_access_key_id=%s\naws_secret_access_key=%s\n' "$user" "$password" >"$credential"
kubectl -n velero create secret generic velero-storage --from-file=cloud="$credential"
rm -f "$credential"
unset password
kubectl apply -f infra/ci/storage.yaml
kubectl -n agent-backup-ci rollout status deploy/backup-s3 --timeout=300s
kubectl -n agent-backup-ci wait job/create-backup-buckets --for=condition=Complete --timeout=300s
sync_wait() {
  local name="$1"
  for attempt in $(seq 1 180); do
    status=$(kubectl -n argocd get application "$name" -o jsonpath='{.status.sync.status}' 2>/dev/null || true)
    health=$(kubectl -n argocd get application "$name" -o jsonpath='{.status.health.status}' 2>/dev/null || true)
    if [ "$status" = Synced ] && [ "$health" = Healthy ]; then return 0; fi
    sleep 3
  done
  kubectl -n argocd get application "$name" -o jsonpath='{.status.conditions}' >&2
  echo "Argo CD application $name did not become Synced and Healthy" >&2
  return 1
}
git_app() {
  local name="$1" path="$2" ns="$3"
  kubectl apply -f - <<EOF
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: $name
  namespace: argocd
spec:
  project: default
  source:
    repoURL: $repo
    targetRevision: $revision
    path: $path
  destination:
    server: https://kubernetes.default.svc
    namespace: $ns
  syncPolicy:
    automated:
      selfHeal: true
      prune: false
    syncOptions:
      - ServerSideApply=true
      - CreateNamespace=true
EOF
  sync_wait "$name"
}
helm_app() {
  local name="$1" ns="$2" chartrepo="$3" chart="$4" version="$5" values="$6"
  kubectl apply -f - <<EOF
apiVersion: argoproj.io/v1alpha1
kind: Application
metadata:
  name: $name
  namespace: argocd
spec:
  project: default
  sources:
    - repoURL: $chartrepo
      chart: $chart
      targetRevision: "$version"
      helm:
        releaseName: $name
        valueFiles:
          - \$values/$values
    - repoURL: $repo
      targetRevision: $revision
      ref: values
  destination:
    server: https://kubernetes.default.svc
    namespace: $ns
  syncPolicy:
    automated:
      selfHeal: true
      prune: false
    syncOptions:
      - ServerSideApply=true
      - CreateNamespace=true
EOF
  sync_wait "$name"
}
# Adopt the integrity-checked CNPG installation from provision-ci.sh.
git_app cnpg infra/operators/cnpg cnpg-system
git_app cert-manager infra/operators/cert-manager cert-manager
kubectl -n cert-manager rollout status deploy/cert-manager-webhook --timeout=300s
git_app gateway-api infra/operators/gateway-api default
kubectl wait crd/gateways.gateway.networking.k8s.io --for=condition=Established --timeout=180s
git_app barman infra/operators/barman cnpg-system
kubectl -n cnpg-system rollout status deploy/barman-cloud --timeout=300s
helm_app traefik traefik https://traefik.github.io/charts traefik 43.0.0 infra/gitops/traefik-values.yaml
helm_app velero velero https://vmware-tanzu.github.io/helm-charts velero 12.2.5 infra/gitops/velero-values-ci.yaml
kubectl -n velero rollout status deploy/velero --timeout=300s
git_app agent-platform infra/overlays/ci agent-platform
kubectl -n agent-platform rollout status deploy/agent-api --timeout=300s
kubectl -n agent-platform wait cluster agent-db --for=condition=Ready --timeout=600s
kubectl -n agent-platform wait gateway agent-gateway --for=condition=Programmed --timeout=180s
mkdir -p evidence
kubectl -n argocd get applications >evidence/gitops-applications.txt
kubectl -n agent-platform get gateway,httproute >evidence/gateway-status.txt
