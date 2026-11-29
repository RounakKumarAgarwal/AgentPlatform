import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { openDatabase } from "../../src/db/client.ts";
import { migrate } from "../../src/db/migrations.ts";
import { memberships, platformAdmins } from "../../src/db/schema.ts";
import { AccessDenied, platformStore } from "../../src/platform/tenants.ts";

if (process.env.AGENT_CI_DATABASE_TEST !== "true") {
  throw new Error("This test creates fixtures in a disposable CI database only");
}
const url = new URL(process.env.DATABASE_URL ?? "");
url.hostname = "127.0.0.1";
url.port = "15432";
const { db, close } = openDatabase(url.toString());
const suffix = randomUUID();
const a = { id: "ci-owner-a-" + suffix };
const b = { id: "ci-owner-b-" + suffix };
const admin = { id: "ci-platform-admin-" + suffix };
const member = { id: "ci-member-" + suffix };
const store = platformStore(db);
try {
  await Promise.all([migrate(db), migrate(db)]);
  await db.insert(platformAdmins).values({ principalId: admin.id });
  const tenantA = await store.registerTenant(a, "CI tenant A");
  const tenantB = await store.registerTenant(b, "CI tenant B");
  const bot = await store.createBot(a, tenantA.id, { name: "CI bot" });
  await db
    .insert(memberships)
    .values({ tenantId: tenantA.id, principalId: member.id, role: "member" });
  assert.equal(bot.requireGroupMention, true);
  assert.equal(bot.attachmentsEnabled, false);
  assert.equal(bot.voiceEnabled, false);
  assert.equal(bot.internetEnabled, false);
  assert.equal((await store.listManagedTenants(a)).length, 1);
  assert.equal((await store.listBots(a, tenantA.id)).length, 1);
  assert.equal((await store.listBots(b, tenantB.id)).length, 0);
  await assert.rejects(store.listBots(b, tenantA.id), AccessDenied);
  await assert.rejects(store.listBots(admin, tenantA.id), AccessDenied);
  await assert.rejects(store.createBot(member, tenantA.id, { name: "Denied" }), AccessDenied);
  await assert.rejects(store.updateBot(b, tenantB.id, bot.id, { name: "Denied" }), AccessDenied);
  await assert.rejects(
    store.createBot(a, tenantA.id, { name: "Denied", internetEnabled: true }),
    AccessDenied,
  );
  const grants = {
    attachmentGranted: true,
    voiceGranted: true,
    internetGranted: true,
    scheduleOverrideGranted: true,
  };
  await assert.rejects(store.setTenantGrants(a, tenantA.id, grants), AccessDenied);
  await assert.rejects(
    store.setScheduleOverride(a, tenantA.id, {
      maxActiveSchedules: 2,
      minScheduleIntervalSeconds: 0,
    }),
    AccessDenied,
  );
  await store.setTenantGrants(admin, tenantA.id, grants);
  await store.updateBot(a, tenantA.id, bot.id, { attachmentsEnabled: true, internetEnabled: true });
  await store.setScheduleOverride(a, tenantA.id, {
    maxActiveSchedules: 2,
    minScheduleIntervalSeconds: 0,
  });
  let caps = await store.getBotCapabilities(a, tenantA.id, bot.id);
  assert.equal(caps.attachments, true);
  assert.equal(caps.voice, false);
  assert.equal(caps.internet, true);
  assert.equal(caps.maxActiveSchedules, 2);
  await store.setTenantGrants(admin, tenantA.id, {
    attachmentGranted: false,
    voiceGranted: false,
    internetGranted: false,
    scheduleOverrideGranted: false,
  });
  caps = await store.getBotCapabilities(a, tenantA.id, bot.id);
  assert.equal(caps.attachments, false);
  assert.equal(caps.internet, false);
  assert.equal(caps.maxActiveSchedules, null);
  assert.equal((await store.listBots(a, tenantA.id))[0].attachmentsEnabled, true);
  await db.delete(memberships).where(eq(memberships.principalId, a.id));
  await assert.rejects(store.listBots(a, tenantA.id), AccessDenied);
  console.log("Real PostgreSQL migrations, tenant/bot isolation, grants and revocation passed");
} finally {
  await close();
}
