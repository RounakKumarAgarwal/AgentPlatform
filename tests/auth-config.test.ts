import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { readAuthConfig } from "../src/auth/config.ts";
import { requirePlatformAdmin, requireTenant } from "../src/auth/principal.ts";

test("authentication requires explicit HTTPS issuer, origin and secrets", () => {
  assert.throws(() => readAuthConfig({}));
  const env = {
    BETTER_AUTH_URL: "https://agent.example.com",
    CHATBOT_OIDC_ISSUER: "https://accounts.google.com",
    CHATBOT_OIDC_CLIENT_ID: "ci-client",
    CHATBOT_OIDC_CLIENT_SECRET: "ci-secret",
    BETTER_AUTH_SECRET: "a".repeat(40),
  };
  assert.equal(readAuthConfig(env).issuer, env.CHATBOT_OIDC_ISSUER);
  assert.throws(() => readAuthConfig({ ...env, BETTER_AUTH_URL: "http://agent.example.com" }));
});

test("tenant and platform-administrator roles are mutually scoped", () => {
  const tenant = { role: "tenant", tenantId: "tenant-a", userId: "user-a" } as const;
  const admin = { role: "platform-admin", tenantId: null, userId: "user-b" } as const;
  assert.equal(requireTenant(tenant), "tenant-a");
  assert.throws(() => requirePlatformAdmin(tenant));
  assert.throws(() => requireTenant(admin));
  requirePlatformAdmin(admin);
});
