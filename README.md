# Agent Platform

A generic multi-tenant platform for configuring and running logical chat agents across messaging platforms.

This repository contains the initial application scaffold, not an implemented agent service. The [living specification](https://github.com/imxade/idea-proposals/blob/master/ideas/chatbot.md) defines the implementation scope.

## Development

Use Node.js 24.11+ (24.x) and npm. The pinned shared Vinext, React, TypeScript, Vite+, Zod, Drizzle ORM and PostgreSQL client toolchain is derived from [VM Interface](https://github.com/everhush/vm_interface/tree/0f201f62f34af0bd38439a52c9b3b70258f91576), excluding VM-specific dependencies.

```sh
npm ci
npm run dev
bash scripts/device-validate.sh checks
```

The liveness endpoint is `/api/v1/health`. It checks only that the starter application responds, not database connectivity, authentication or agent readiness.

## Kubernetes-only deployment

Deployment definitions are Kubernetes YAML under `infra/`: namespace and service account, CloudNativePG PostgreSQL cluster, and API Deployment/ClusterIP Service. Like VM Interface, the project builds an OCI image using Buildah without a Dockerfile, Docker Compose, Docker daemon or existing image store. K3s imports the image into containerd. A managed cluster uses a digest-pinned registry image and operator-specified storage class.

Read [Kubernetes deployment](docs/managed-kubernetes.md) for the disposable local/CI and managed evaluation procedures. The private service is not exposed publicly. The database infrastructure is prepared for future persistence; the starter does not yet use it.

DaisyUI, Better Auth, Vercel EVE, Chat SDK adapters, persistence and authorization remain to be implemented according to the specification. Argo CD and Traefik/Gateway API remain planned deployment integrations, not installed or certified by the scaffold.

## Prototype submissions

Use the separate `prototype-submission` branch; place independent MVP work under `MVP/[username]/`. Do not include credentials or change shared infrastructure for individual submissions.

## License

[Apache License 2.0](LICENSE). See [NOTICE](NOTICE).
