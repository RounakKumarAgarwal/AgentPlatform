# Agent Platform

A generic multi-tenant platform for configuring and running logical chat agents across messaging platforms.

This repository contains the initial application boilerplate, not an implemented agent service. The [living specification](https://github.com/imxade/idea-proposals/blob/master/ideas/chatbot.md) defines the implementation scope.

## Development

Use Node.js 24.11+ (24.x) and npm. Shared toolchain versions and the dependency lock are derived from [vm_interface](https://github.com/everhush/vm_interface/tree/0f201f62f34af0bd38439a52c9b3b70258f91576), excluding VM-specific dependencies.

```sh
npm ci
npm run dev
```

Open the URL printed by Vinext. The liveness endpoint is `/api/v1/health`; it checks only that the starter application responds, not database, authentication or agent readiness.

```sh
npm run check
npm test
npm run build
npm run start -- --host 0.0.0.0 --port 3000
```

## Stack

The scaffold uses TypeScript, Vinext, React, Vite+, Zod, Drizzle ORM and PostgreSQL client dependencies. DaisyUI, Better Auth, Vercel EVE, Chat SDK adapters, application persistence and authorization remain to be implemented according to the specification. Kubernetes deployment will use K3s for local validation, CloudNativePG for PostgreSQL, Argo CD for GitOps and Traefik/Gateway API for public HTTPS.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE).
