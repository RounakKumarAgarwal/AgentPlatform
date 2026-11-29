# Implementation status

Normative contract: [ideas/chatbot.md](../ideas/chatbot.md), copied verbatim from upstream blob `1a2340c8b8501f1dd009f9ded83bd70021170c97`. Application source is TypeScript/TSX; deployment is Kubernetes only, with Buildah OCI images, no Dockerfile or Docker runtime. Generated JavaScript from the TypeScript build is normal build output, not authored source.

## Validation gates

- Maintain real GitHub Actions evidence for each implementation increment. Do not claim success from a queued or skipped job.
- Preserve the real K3s/CloudNativePG test; repair the expanded GitOps and backup workflow before claiming foundation qualification.
- Use test-only fixtures for CI, never seed production with synthetic accounts or conversations.
- Do not substitute alternative providers or mock successful external operations in production.
- Implement and test tenant authorization, persistence, secret handling, canonical conversations, durable work, and the required EVE Chat SDK integration against the contract.
- Track incomplete acceptance checks and real external integration/video demonstrations as issues. No live provider credentials are supplied by the repository.

## Qualified foundation

Commit `d7c4570701796273dba3ea42ad8c335c98c5096e` passed both CI jobs in [run 46263010078](https://github.com/everhush/AgentPlatform/actions/runs/46263010078), including database and Secret restoration.

## Current increment

Core Drizzle schema, transactional versioned migration, and internal scoped conversation repository are added. CI must validate real PostgreSQL migration concurrency, tenant and bot isolation, message deduplication, history search and provider-only shared knowledge. No public management or chat endpoints are enabled before verified authentication and adapter integration.

The persistence checks passed in [run 46264195554](https://github.com/everhush/AgentPlatform/actions/runs/46264195554), but the subsequent Argo CD reconciliation failed with its Redis Pod in ImagePullBackOff. The next CI run checks Redis readiness explicitly and retains its events on failure. Do not claim full validation of this increment until the remaining checks pass.
