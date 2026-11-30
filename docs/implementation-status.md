# Implementation status

Normative contract: [ideas/chatbot.md](../ideas/chatbot.md), the canonical living specification, originally copied verbatim from upstream blob `1a2340c8b8501f1dd009f9ded83bd70021170c97`. Future specification changes belong in this repository. Application source is TypeScript/TSX; deployment is Kubernetes only, with Buildah OCI images, no Dockerfile or Docker runtime. Generated JavaScript from the TypeScript build is normal build output, not authored source.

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

Both jobs passed at main commit `b49419078b7005e23601553952da87a4b937021f` in [run 46265414335](https://github.com/everhush/AgentPlatform/actions/runs/46265414335), including real database and Secret restoration.

The next increment adds the internal encrypted bot vault and migration 2. It validates origin and conversation scope, masks listed values and supports rotation/revocation. It has no exposed plaintext API. The authenticated management layer, trusted network executor, background task binding and actual EVE integration remain to be implemented. CI must qualify this increment before it is considered complete.

The next persistence increment adds durable task records, idempotent enqueue, lease acquisition/renewal, checkpoints, bounded attempts, fencing, explicit reconciliation of expired leases and cancellation. It does not yet run EVE tasks or implement scheduler, dependency graph, event cursors, outbox, handler registration or user-facing controls. These require further increments and validation.

Authentication increment: pinned Better Auth with Drizzle adapter, OAuth configuration requiring real deployment credentials, durable user/session/account tables and tenant registration/membership/platform roles. CI exercises real Better Auth sessions using its test-only helpers and PostgreSQL; it does not claim real Google OAuth completion. No public tenant management endpoints or dashboards are enabled in this increment. Production platform admin grants require a documented privileged provisioning operation, and Kubernetes auth configuration requires deployment-specific secrets.

Management increment: authenticated tenant registration/listing, bot creation and settings, effective capability grants, platform administrator tenant and paginated user directory APIs, origin checks for mutations, and explicit privileged administrator provisioning. This does not yet include a complete web dashboard, connection lifecycle, vault management UI, AI configuration, or live OAuth/browser validation. Use the Kubernetes application container's `node src/auth/provision-admin.ts grant|revoke VERIFIED_USER_ID` only as a trusted deployment operator; the ID must belong to an existing verified user. No administrator is granted implicitly.

Dashboard increment: real Google sign-in client, tenant registration and bot settings forms, platform-admin grant controls and a paginated searchable Users page with visible-email copying. Kubernetes CI injects disposable authentication configuration and tests real session cookies and authenticated Vinext HTTP routes. The production overlay must provide `agent-auth-config` ConfigMap (`base-url`) and `agent-auth-credentials` Secret (`secret`, `google-client-id`, `google-client-secret`), with a configured Google redirect URL. The absence of credentials disables authentication rather than using substitutes. Actual Google login, browser interaction/Playwright, complete bot connection/vault UI and chat remain unqualified.

Qualified dashboard and authenticated HTTP workflow: [run 46270286785](https://github.com/everhush/AgentPlatform/actions/runs/46270286785) at `941746c793ce95cb66bb6db612c1ac44598dd821`. Vault management adds authenticated metadata listing, atomic multiline create/rotate and deletion, provider-destination selection and a masked dashboard. Configure the independent Kubernetes Secret `agent-vault-key` with key `key` containing a canonical base64-encoded 32-byte key; back it up independently and retain it for recovery. Missing configuration disables vault operations. The executor and actual connection management remain disabled; approved origins alone do not constitute a qualified network policy. Live provider operations and browser interaction still require qualification.
