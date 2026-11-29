import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { sql } from "drizzle-orm";
import { openDatabase } from "../src/db/client.ts";
import { migrate } from "../src/db/migrate.ts";
import { authOptions, createAuth } from "../src/auth/auth.ts";
import { authorization, requirePrincipal } from "../src/auth/authorization.ts";

const url = process.env.DATABASE_URL;
assert(url);
assert.equal(process.env.AGENT_DISPOSABLE_DATABASE, "true");
const local = new URL(url);
assert(local.hostname === "agent-db-rw" || local.hostname.startsWith("agent-db-rw."));
local.hostname = "127.0.0.1";
local.port = "15432";
const connection = openDatabase(local.toString());
const db = connection.db;

try {
  await migrate(db);
  const config = {
    baseURL: "https://agent-ci.example.invalid",
    secret: randomBytes(32).toString("base64"),
    googleClientId: "ci-only",
    googleClientSecret: "ci-only",
  };
  const auth = createAuth(db, config);
  const testAuth = betterAuth({ ...authOptions(db, config), plugins: [testUtils()] });
  const helpers = (await testAuth.$context).test;
  const a = await helpers.saveUser(
    helpers.createUser({ email: `${randomUUID()}@example.invalid`, emailVerified: true }),
  );
  const b = await helpers.saveUser(
    helpers.createUser({ email: `${randomUUID()}@example.invalid`, emailVerified: true }),
  );
  const aLogin = await helpers.login({ userId: a.id });
  const bLogin = await helpers.login({ userId: b.id });
  await assert.rejects(requirePrincipal(auth, new Headers()));
  const aPrincipal = await requirePrincipal(auth, aLogin.headers);
  const bPrincipal = await requirePrincipal(auth, bLogin.headers);
  assert.equal(aPrincipal.userId, a.id);
  assert.equal(bPrincipal.userId, b.id);
  const aAccess = authorization(db, aPrincipal);
  const bAccess = authorization(db, bPrincipal);
  const registrations = await Promise.all([
    aAccess.registerTenant("CI tenant owner"),
    aAccess.registerTenant("CI tenant owner"),
  ]);
  assert.equal(registrations[0], registrations[1]);
  const tenantId = registrations[0];
  const otherTenant = await bAccess.registerTenant("CI other tenant");
  assert.notEqual(tenantId, otherTenant);
  assert.equal((await aAccess.listTenants()).length, 1);
  assert.equal(await aAccess.requireTenant(tenantId), tenantId);
  await assert.rejects(bAccess.requireTenant(tenantId));
  const botId = randomUUID();
  await db.execute(sql`
    INSERT INTO ap_bots (tenant_id, id, name) VALUES (${tenantId}, ${botId}, 'CI bot')
  `);
  assert.deepEqual(await aAccess.requireBot({ tenantId, botId }), { tenantId, botId });
  await assert.rejects(bAccess.requireBot({ tenantId, botId }));
  await assert.rejects(aAccess.requirePlatformAdmin());
  await db.execute(sql`INSERT INTO ap_platform_admins (user_id) VALUES (${b.id})`);
  await bAccess.requirePlatformAdmin();
  await assert.rejects(bAccess.requireBot({ tenantId, botId }));
  await db.execute(sql`DELETE FROM ap_platform_admins WHERE user_id = ${b.id}`);
  await assert.rejects(bAccess.requirePlatformAdmin());
  await db.execute(sql`DELETE FROM ap_auth_session WHERE user_id = ${a.id}`);
  await assert.rejects(requirePrincipal(auth, aLogin.headers));
  console.log(
    "Better Auth real PostgreSQL sessions, tenant registration and role isolation passed",
  );
} finally {
  await connection.close();
}
