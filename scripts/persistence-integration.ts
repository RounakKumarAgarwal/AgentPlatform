import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { botVault } from "../src/secrets/vault.ts";
import { sql } from "drizzle-orm";
import { openDatabase } from "../src/db/client.ts";
import { migrate } from "../src/db/migrate.ts";
import { conversationRepository } from "../src/db/conversation-repository.ts";
import { bots, connections, destinations, tenants } from "../src/db/schema.ts";

const url = process.env.DATABASE_URL;
assert(url, "DATABASE_URL is required for real PostgreSQL integration");
assert.equal(process.env.AGENT_DISPOSABLE_DATABASE, "true");
const localUrl = new URL(url);
assert(localUrl.hostname === "agent-db-rw" || localUrl.hostname.startsWith("agent-db-rw."));
localUrl.hostname = "127.0.0.1";
localUrl.port = "15432";
const connection = openDatabase(localUrl.toString());
const db = connection.db;
try {
  await Promise.all([migrate(db), migrate(db)]);
  const a = { tenantId: randomUUID(), botId: randomUUID() };
  const b = { tenantId: randomUUID(), botId: a.botId };
  const c = { tenantId: a.tenantId, botId: randomUUID() };
  await db.insert(tenants).values([
    { id: a.tenantId, name: "CI tenant A" },
    { id: b.tenantId, name: "CI tenant B" },
  ]);
  await db
    .insert(bots)
    .values([a, b, c].map(({ tenantId, botId }) => ({ tenantId, id: botId, name: "CI bot" })));
  const connectionId = randomUUID();
  const providerId = randomUUID();
  const customerId = randomUUID();
  for (const scope of [a, b, c]) {
    await db.insert(connections).values({
      ...scope,
      id: connectionId,
      adapter: "ci-only",
      externalIdentity: "same-external-id",
      active: true,
    });
    await db.insert(destinations).values([
      {
        ...scope,
        id: providerId,
        connectionId,
        externalKey: "provider",
        provider: true,
        active: true,
      },
      { ...scope, id: customerId, connectionId, externalKey: "customer", active: true },
    ]);
  }
  const repo = conversationRepository(db, a);
  const other = conversationRepository(db, b);
  const sibling = conversationRepository(db, c);
  const [first, duplicate] = await Promise.all([
    repo.resolve(providerId, "thread"),
    repo.resolve(providerId, "thread"),
  ]);
  assert.equal(first, duplicate);
  const customer = await repo.resolve(customerId, "thread");
  const foreign = await other.resolve(providerId, "thread");
  const siblingConversation = await sibling.resolve(providerId, "thread");
  assert.notEqual(first, customer);
  assert.notEqual(first, foreign);
  assert.notEqual(first, siblingConversation);

  const input = {
    sourceEvent: "message-1",
    direction: "incoming" as const,
    body: "Unique lighthouse policy",
    senderId: "private-platform-account",
    eventTime: new Date("2024-01-01T00:00:00Z"),
  };
  const writes = await Promise.all([repo.append(first, input), repo.append(first, input)]);
  assert.equal(writes.filter((w) => !w.duplicate).length, 1);
  assert.equal(writes[0].message.id, writes[1].message.id);
  await assert.rejects(repo.append(first, { ...input, body: "conflicting" }));
  const own = await repo.append(customer, { ...input, body: "private lighthouse" });
  await other.append(foreign, input);
  await sibling.append(siblingConversation, input);
  assert.equal((await repo.history(first, 10)).length, 1);
  assert.equal((await repo.search(first, "lighthouse", 10)).length, 1);
  assert.equal((await repo.search(first, "nonexistent", 10)).length, 0);
  assert(!JSON.stringify(await repo.history(first, 10)).includes(input.senderId));
  await assert.rejects(repo.history(foreign, 10));
  await assert.rejects(repo.search(siblingConversation, "lighthouse", 10));
  await assert.rejects(repo.append(foreign, input));
  await assert.rejects(repo.retainKnowledge(customer, own.message.id, "private"));
  await assert.rejects(repo.retainKnowledge(first, own.message.id, "incorrect source"));
  await repo.retainKnowledge(first, writes[0].message.id, "General lighthouse policy");
  assert.equal((await repo.sharedKnowledge()).length, 1);
  assert.equal((await other.sharedKnowledge()).length, 0);
  assert.equal((await sibling.sharedKnowledge()).length, 0);
  const key = randomBytes(32).toString("base64");
  const vault = botVault(db, a, key);
  const foreignVault = botVault(db, b, key);
  const origin = "https://service.example.invalid";
  const token = randomUUID();
  await vault.save("TOKEN", token, origin, { kind: "provider", destinations: [providerId] });
  assert.equal(await vault.resolveForRequest(first, "TOKEN", origin), token);
  await assert.rejects(vault.resolveForRequest(customer, "TOKEN", origin));
  await assert.rejects(vault.resolveForRequest(first, "TOKEN", "https://other.example.invalid"));
  await assert.rejects(foreignVault.resolveForRequest(foreign, "TOKEN", origin));
  await assert.rejects(vault.resolveForRequest(siblingConversation, "TOKEN", origin));
  assert(!JSON.stringify(await vault.list()).includes(token));
  const stored = await db.execute<{ ciphertext: string }>(
    sql`SELECT ciphertext FROM ap_bot_secrets WHERE tenant_id = ${a.tenantId}`,
  );
  assert.equal(stored.length, 1);
  assert(!stored[0].ciphertext.includes(token));
  await assert.rejects(
    vault.save("TOKEN", "replacement", origin, { kind: "provider", destinations: [customerId] }),
  );
  assert.equal(await vault.resolveForRequest(first, "TOKEN", origin), token);
  await vault.save("TOKEN", "rotated", origin, { kind: "all" });
  assert.equal(await vault.resolveForRequest(customer, "TOKEN", origin), "rotated");
  await db.execute(sql`
    UPDATE ap_destinations SET active = false
    WHERE tenant_id = ${a.tenantId} AND bot_id = ${a.botId} AND id = ${customerId}
  `);
  await assert.rejects(vault.resolveForRequest(customer, "TOKEN", origin));
  await vault.remove("TOKEN");
  await assert.rejects(vault.resolveForRequest(first, "TOKEN", origin));
  console.log("Encrypted bot vault, rotation, revocation and destination checks passed");
  console.log(
    "PostgreSQL migrations, isolation, deduplication, history and knowledge checks passed",
  );
} finally {
  await connection.close();
}
