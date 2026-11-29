import { z } from "zod";

export type AuthConfig = {
  baseUrl: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  secret: string;
};

function httpsUrl(input: string) {
  const url = new URL(input);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("Authentication URLs must be explicit HTTPS URLs");
  }
  return url;
}

export function readAuthConfig(env: NodeJS.ProcessEnv): AuthConfig {
  const values = z
    .object({
      BETTER_AUTH_URL: z.url(),
      BETTER_AUTH_SECRET: z.string().min(32),
      CHATBOT_OIDC_ISSUER: z.url(),
      CHATBOT_OIDC_CLIENT_ID: z.string().min(1),
      CHATBOT_OIDC_CLIENT_SECRET: z.string().min(1),
    })
    .parse(env);
  const base = httpsUrl(values.BETTER_AUTH_URL);
  if (base.pathname !== "/") throw new Error("Authentication base URL must be an origin");
  const issuer = httpsUrl(values.CHATBOT_OIDC_ISSUER);
  return {
    baseUrl: base.origin,
    issuer: issuer.href.replace(/\/$/, ""),
    clientId: values.CHATBOT_OIDC_CLIENT_ID,
    clientSecret: values.CHATBOT_OIDC_CLIENT_SECRET,
    secret: values.BETTER_AUTH_SECRET,
  };
}
