# Implementation status

Normative contract: [ideas/chatbot.md](../ideas/chatbot.md), copied verbatim from upstream blob `1a2340c8b8501f1dd009f9ded83bd70021170c97`. Application source is TypeScript/TSX; deployment is Kubernetes only, with Buildah OCI images, no Dockerfile or Docker runtime. Generated JavaScript from the TypeScript build is normal build output, not authored source.

## Validation gates

- Maintain real GitHub Actions evidence for each implementation increment. Do not claim success from a queued or skipped job.
- Preserve the real K3s/CloudNativePG test; repair the expanded GitOps and backup workflow before claiming foundation qualification.
- Use test-only fixtures for CI, never seed production with synthetic accounts or conversations.
- Do not substitute alternative providers or mock successful external operations in production.
- Implement and test tenant authorization, persistence, secret handling, canonical conversations, durable work, and the required EVE Chat SDK integration against the contract.
- Track incomplete acceptance checks and real external integration/video demonstrations as issues. No live provider credentials are supplied by the repository.

## Current known failure

The earlier foundation workflow (run 46252455800) passed static checks, OCI build, K3s/CloudNativePG and HTTP liveness, then timed out starting the disposable S3 deployment. The replacement CI-only S3 service and diagnostics in this increment require a new successful Actions run.

## Tenant/bot persistence increment

Adds a transactional, checksum-verified migration ledger and a deployment init container for schema migrations; real Drizzle/PostgreSQL tenant registration, membership, bot configuration and capability grants; and isolated real database CI tests. The repository interface accepts a server-verified principal, not a client-supplied identity. It is not exposed over HTTP until the required Better Auth boundary is implemented. No production users, administrator IDs or bots are seeded. Further principal/account lifecycle and membership management remain pending.
