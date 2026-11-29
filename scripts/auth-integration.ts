import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { eq } from "drizzle-orm";
import { openDatabase } from "../src/db/client.ts";
import { migrate } from "../src/db/migrate.ts";
import { createAuth } from "../src/auth/server.ts";
import { principals, user } from "../src/auth/schema.ts";
import {
  provisionPlatformAdmin,
  resolvePrincipal,
  requirePlatformAdmin,
} from "../src/auth/principal.ts";

assert.equal(process.env.AGENT_DISPOSABLE_DATABASE, "true");
assert(process.env.DATABASE_URL);
const url = new URL(process.env.DATABASE_URL);
assert(url.hostname === "agent-db-rw" || url.hostname.startsWith("agent-db-rw."));
url.hostname = "127.0.0.1";
url.port = "15432";
const connection = openDatabase(url.toString());
const db = connection.db;
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "test-key", alg: "RS256", use: "sig" };
const clientId = "ci-oidc-client";
const clientSecret = randomBytes(32).toString("hex");
const baseUrl = "http://127.0.0.1:19001";
let issuer = "";
let subject = "ci-tenant";
let challenge = "";
let nonce = "";
let code = "";
let pkceVerified = false;
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

async function handle(req: IncomingMessage, res: ServerResponse) {
  const path = new URL(req.url ?? "/", issuer).pathname;
  const json = (value: unknown, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(value));
  };
  if (path === "/.well-known/openid-configuration") {
    json({
      issuer,
      authorization_endpoint: issuer + "/authorize",
      token_endpoint: issuer + "/token",
      userinfo_endpoint: issuer + "/userinfo",
      jwks_uri: issuer + "/jwks",
      response_types_supported: ["code"],
      id_token_signing_alg_values_supported: ["RS256"],
      code_challenge_methods_supported: ["S256"],
      subject_types_supported: ["public"],
    });
    return;
  }
  if (path === "/jwks") {
    json({ keys: [jwk] });
    return;
  }
  const profile = {
    sub: subject,
    email: subject + "@example.test",
    email_verified: true,
    name: subject,
  };
  if (path === "/token" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += String(chunk);
    const form = new URLSearchParams(body);
    const basic =
      req.headers.authorization ===
      "Basic " + Buffer.from(clientId + ":" + clientSecret).toString("base64");
    const post = form.get("client_id") === clientId && form.get("client_secret") === clientSecret;
    const verifier = form.get("code_verifier");
    pkceVerified =
      !!verifier && createHash("sha256").update(verifier).digest("base64url") === challenge;
    if (!pkceVerified || (!basic && !post) || form.get("code") !== code) {
      json({ error: "invalid_grant" }, 400);
      return;
    }
    code = "";
    const now = Math.floor(Date.now() / 1000);
    const claims = { ...profile, iss: issuer, aud: clientId, iat: now, exp: now + 300, nonce };
    const unsigned = encode({ alg: "RS256", kid: "test-key", typ: "JWT" }) + "." + encode(claims);
    const signature = sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url");
    json({
      access_token: "ci-access-token",
      token_type: "Bearer",
      expires_in: 300,
      id_token: unsigned + "." + signature,
    });
    return;
  }
  if (path === "/userinfo" && req.headers.authorization === "Bearer ci-access-token") {
    json(profile);
    return;
  }
  json({ error: "not_found" }, 404);
}

const provider = createServer((req, res) => {
  void handle(req, res).catch(() => {
    res.writeHead(500);
    res.end();
  });
});
await new Promise<void>((resolve, reject) => {
  provider.once("error", reject);
  provider.listen(0, "127.0.0.1", resolve);
});
const address = provider.address();
assert(address && typeof address !== "string");
issuer = "http://127.0.0.1:" + address.port;

try {
  await migrate(db);
  const auth = createAuth(db, {
    baseUrl,
    issuer,
    clientId,
    clientSecret,
    secret: randomBytes(32).toString("hex"),
  });
  await assert.rejects(resolvePrincipal(db, auth, new Headers()), /Verified sign-in/);

  async function login(newSubject: string) {
    subject = newSubject;
    const cookies = new Map<string, string>();
    function capture(response: Response) {
      for (const raw of response.headers.getSetCookie()) {
        const pair = raw.split(";")[0];
        const separator = pair.indexOf("=");
        cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
      }
    }
    const cookie = () => Array.from(cookies, ([key, value]) => key + "=" + value).join("; ");
    const start = await auth.handler(
      new Request(baseUrl + "/api/auth/sign-in/social", {
        method: "POST",
        headers: { Origin: baseUrl, "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "oidc",
          callbackURL: baseUrl + "/",
          disableRedirect: true,
        }),
      }),
    );
    assert.equal(start.status, 200, "OIDC authorization initialization failed");
    capture(start);
    const result = (await start.json()) as { url: string };
    const target = new URL(result.url);
    assert.equal(target.origin, issuer);
    assert.equal(target.searchParams.get("code_challenge_method"), "S256");
    challenge = target.searchParams.get("code_challenge") ?? "";
    nonce = target.searchParams.get("nonce") ?? "";
    const state = target.searchParams.get("state");
    assert(challenge && state);
    code = randomBytes(24).toString("hex");
    pkceVerified = false;
    const callback = new URL(baseUrl + "/api/auth/callback/oidc");
    callback.searchParams.set("code", code);
    callback.searchParams.set("state", state);
    const response = await auth.handler(new Request(callback, { headers: { Cookie: cookie() } }));
    assert.equal(response.status, 302, "OIDC callback failed");
    assert.equal(
      response.headers.get("location"),
      baseUrl + "/",
      "Unexpected callback destination",
    );
    assert(pkceVerified, "Token exchange did not validate PKCE");
    capture(response);
    const headers = new Headers({ Cookie: cookie() });
    const session = await auth.api.getSession({ headers });
    assert(session?.user.emailVerified, "No verified session");
    return { headers, userId: session.user.id };
  }

  const first = await login("ci-tenant-a");
  const [a, repeated] = await Promise.all([
    resolvePrincipal(db, auth, first.headers),
    resolvePrincipal(db, auth, first.headers),
  ]);
  assert.equal(a.role, "tenant");
  assert.equal(a.tenantId, repeated.tenantId);
  const second = await login("ci-tenant-b");
  const b = await resolvePrincipal(db, auth, second.headers);
  assert.equal(b.role, "tenant");
  assert.notEqual(a.tenantId, b.tenantId);
  assert.throws(() => requirePlatformAdmin(a));
  const operator = await login("ci-operator");
  await provisionPlatformAdmin(db, operator.userId);
  requirePlatformAdmin(await resolvePrincipal(db, auth, operator.headers));
  await db.update(principals).set({ active: false }).where(eq(principals.userId, first.userId));
  await assert.rejects(resolvePrincipal(db, auth, first.headers), /Account disabled/);
  const [identity] = await db.select().from(user).where(eq(user.id, first.userId));
  assert(identity.emailVerified);
  console.log("Signed OIDC callback, PKCE, verified session, role isolation and revocation passed");
} finally {
  await connection.close();
  await new Promise<void>((resolve, reject) => {
    provider.close((error) => (error ? reject(error) : resolve()));
  });
}
