import { betterAuth } from "better-auth";
import { genericOAuth } from "better-auth/plugins/generic-oauth";
import { drizzleAdapter } from "@better-auth/drizzle-adapter";
import { openDatabase, type Database } from "../db/client.ts";
import { readAuthConfig, type AuthConfig } from "./config.ts";
import { authSchema } from "./schema.ts";

export function createAuth(db: Database, config: AuthConfig) {
  return betterAuth({
    baseURL: config.baseUrl,
    secret: config.secret,
    database: drizzleAdapter(db, { provider: "pg", schema: authSchema, transaction: true }),
    trustedOrigins: [new URL(config.baseUrl).origin],
    advanced: { useSecureCookies: new URL(config.baseUrl).protocol === "https:" },
    session: { cookieCache: { enabled: false } },
    emailAndPassword: { enabled: false },
    account: { accountLinking: { enabled: false }, encryptOAuthTokens: true },
    logger: { disabled: true },
    plugins: [
      genericOAuth({
        config: [
          {
            providerId: "oidc",
            discoveryUrl: config.issuer + "/.well-known/openid-configuration",
            requireIdTokenVerification: true,
            clientId: config.clientId,
            clientSecret: config.clientSecret,
            scopes: ["openid", "email", "profile"],
            pkce: true,
          },
        ],
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
let services: { auth: Auth; db: Database } | undefined;

export function serverServices() {
  if (!services) {
    const config = readAuthConfig(process.env);
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is required");
    const { db } = openDatabase(url);
    services = { db, auth: createAuth(db, config) };
  }
  return services;
}
