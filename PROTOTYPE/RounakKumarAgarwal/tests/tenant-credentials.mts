// `npm run test:tenant-credentials`: tenants bring their own messaging accounts (spec §2.1, §4.6).
// Needs PostgreSQL and the platform stand-ins in tests/browser/mock-llm.mjs (port 4010). Checks:
//   - two tenants' Discord apps run side by side, each with its own token, even in one channel
//   - an inbound event is attributed only to the connection whose token signed it
//   - nothing falls back to a deployment-wide credential: unknown, revoked or credential-less
//     connections neither receive nor send, and DISCORD_* / WHATSAPP_* variables are never read
import { randomUUID } from "node:crypto";
import { createDiscordAdapter } from "@chat-adapter/discord";
import { createPostgresState } from "@chat-adapter/state-pg";
import { createWhatsAppAdapter } from "@chat-adapter/whatsapp";
import { Chat } from "chat";
import { and, eq, inArray } from "drizzle-orm";
import * as cc from "../agent/lib/connection-credentials.js";
import * as dash from "../agent/lib/dashboard.js";
import { db, getPool, schema } from "../agent/lib/db/client.js";
import { serveManyApps, splitDiscordId } from "../agent/lib/discord-apps.js";
import { providerRoutes, scopeForAdapter } from "../agent/lib/repo.js";
import { serveManyNumbers } from "../agent/lib/whatsapp-numbers.js";

const MOCK = "http://localhost:4010";
process.env.WHATSAPP_API_URL = `${MOCK}/wa`;
process.env.DISCORD_API_URL = `${MOCK}/discord/api`;
// A deployment-wide credential, as old .env files had. It must never be used.
process.env.DISCORD_BOT_TOKEN = "discord-token-one-0123456789";
process.env.WHATSAPP_ACCESS_TOKEN = "wa-token-a";

const checks: [string, boolean][] = [];
const check = (name: string, ok: boolean) => checks.push([name, ok]);
const run = Date.now().toString(36);
const lastSent = async () => ((await (await fetch(`${MOCK}/__sent`)).json()) as { auth: string; discordChannel?: string }[]).at(-1);
const refused = async (f: () => Promise<unknown>) => f().then(() => false, () => true);

// ---------- Two tenants, each with its own Discord app ----------
const t1 = await dash.createTenant(`Creds A ${run}`, `creds-a-${run}@example.test`);
const t2 = await dash.createTenant(`Creds B ${run}`, `creds-b-${run}@example.test`);
const botA = await dash.createBot(t1.id, { name: "Bot A" });
const botB = await dash.createBot(t2.id, { name: "Bot B" });
// A failed earlier run may have left these test app ids connected.
await db().delete(schema.connections).where(and(eq(schema.connections.platform, "discord"), inArray(schema.connections.externalIdentity, ["900001", "900002"])));
const addA = await cc.addConnection(t1.id, botA.id, { platform: "discord", botToken: "discord-token-one-0123456789" });
const addB = await cc.addConnection(t2.id, botB.id, { platform: "discord", botToken: "discord-token-two-0123456789" });
const connA = addA.ok ? addA.connectionId : "";
const connB = addB.ok ? addB.connectionId : "";
check("each tenant connects its own Discord app", addA.ok && addB.ok);
check("the app's interactions key is kept with its credentials", (await cc.discordCredentialsByApp("900001"))?.publicKey === "a".repeat(64));

// The same adapter set-up as agent/channels/chat.ts, with a Chat that records what arrives.
const discord = serveManyApps(createDiscordAdapter({ botToken: randomUUID(), applicationId: "unconfigured", publicKey: "0".repeat(64), apiUrl: `${MOCK}/discord/api`, userName: "Assistant" }));
const chat = new Chat({ userName: "Assistant", adapters: { discord }, state: createPostgresState({ keyPrefix: `test-creds-${run}` }) });
const arrived: { threadId: string; isMe: boolean }[] = [];
chat.onNewMessage(/.*/, async (thread, message) => {
  arrived.push({ threadId: thread.id, isMe: message.author.isMe === true });
});
await chat.initialize();

const SERVER = "700000000000000001";
const CHANNEL = "700000000000000002";
let n = 0;
const forward = (connection: string | null, token: string, authorId = "555000111") =>
  discord.handleWebhook(
    new Request(`http://eve/eve/v1/discord${connection ? `?connection=${connection}` : ""}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-discord-gateway-token": token },
      body: JSON.stringify({
        type: "GATEWAY_MESSAGE_CREATE",
        timestamp: Date.now(),
        data: { id: `${run}${++n}`, guild_id: SERVER, channel_id: CHANNEL, content: "hello", mentions: [], attachments: [], timestamp: new Date().toISOString(), author: { id: authorId, username: "someone", bot: false } },
      }),
    }),
    { waitUntil: () => undefined },
  );
const settle = () => new Promise((r) => setTimeout(r, 300));

// ---------- Inbound ----------
await forward(connA, "discord-token-one-0123456789");
await forward(connB, "discord-token-two-0123456789");
await settle();
const [fromA, fromB] = arrived;
check("an event through app A gets a thread id naming app A", splitDiscordId(fromA?.threadId ?? "").applicationId === "900001");
check("the same channel through app B is a separate thread", splitDiscordId(fromB?.threadId ?? "").applicationId === "900002" && fromA?.threadId !== fromB?.threadId);
check("app A's thread belongs to tenant A's bot only", (await scopeForAdapter("discord", fromA?.threadId))?.botId === botA.id);
check("app B's thread belongs to tenant B's bot only", (await scopeForAdapter("discord", fromB?.threadId))?.botId === botB.id);
check("a Discord thread that names no app belongs to no bot", (await scopeForAdapter("discord", `discord:${SERVER}:${CHANNEL}`)) === null);
check("an event signed with another app's token is refused", (await forward(connA, "discord-token-two-0123456789")).status === 401);
check("an event without a connection is refused", (await forward(null, "discord-token-one-0123456789")).status === 404);
const before = arrived.length;
await forward(connA, "discord-token-one-0123456789", "900001");
await settle();
check("app A's own messages are recognised as its own and not answered", arrived.length === before);
await forward(connB, "discord-token-two-0123456789", "900001");
await settle();
check("app A's messages seen through app B are another participant's", arrived.length === before + 1 && arrived.at(-1)?.isMe === false);

// ---------- Outbound ----------
await discord.postMessage(fromA!.threadId, "to A's channel");
const sentA = await lastSent();
check("a reply in app A's thread is sent with A's token", sentA?.auth === "Bot discord-token-one-0123456789" && sentA?.discordChannel === CHANNEL);
await discord.postMessage(fromB!.threadId, "to B's channel");
check("a reply in app B's thread is sent with B's token", (await lastSent())?.auth === "Bot discord-token-two-0123456789");
check("an id that names no app can't be sent to (no deployment token)", await refused(() => discord.postMessage(`discord:${SERVER}:${CHANNEL}`, "x")));

// ---------- Team channels ----------
const linked = await dash.addDestination(t1.id, botA.id, { externalId: `discord:${SERVER}:${CHANNEL}`, role: "provider" });
const [route] = await providerRoutes({ tenantId: t1.id, botId: botA.id });
check("a team channel is stored as Discord shows it and posted to as app A", linked.ok && route?.externalId === `discord:${SERVER}:${CHANNEL}` && splitDiscordId(route.threadId).applicationId === "900001");
await discord.postMessage(route.threadId, "handoff");
check("a handoff to the team channel uses app A's token", (await lastSent())?.auth === "Bot discord-token-one-0123456789");

// ---------- Revoked and credential-less connections ----------
await dash.setConnectionStatus(t1.id, botA.id, connA, "revoked");
check("a revoked app can't send", await refused(() => discord.postMessage(fromA!.threadId, "x")));
check("a revoked app's events are refused", (await forward(connA, "discord-token-one-0123456789")).status === 403);
check("a revoked app's conversations belong to no bot", (await scopeForAdapter("discord", fromA?.threadId)) === null);
check("the gateway stops listening for a revoked app", !(await cc.activeDiscordApps()).some((a) => a.connectionId === connA));
check("tenant B is unaffected", (await scopeForAdapter("discord", fromB?.threadId))?.botId === botB.id);
await dash.setConnectionStatus(t1.id, botA.id, connA, "active");
await cc.removeCredentials(t1.id, botA.id, connA);
await dash.setConnectionStatus(t1.id, botA.id, connA, "active");
check("an active connection whose credentials were removed can't send", await refused(() => discord.postMessage(fromA!.threadId, "x")));
check("nor is it listened to", !(await cc.activeDiscordApps()).some((a) => a.connectionId === connA));

// A connection row with no stored credentials (as the old .env bootstrap created).
const [legacy] = await db()
  .insert(schema.connections)
  .values({ tenantId: t2.id, botId: botB.id, platform: "whatsapp", adapterName: "whatsapp", externalIdentity: `77${Date.now() % 1e8}`, credentialRef: "env:WHATSAPP_ACCESS_TOKEN" })
  .returning();
const whatsapp = serveManyNumbers(createWhatsAppAdapter({ accessToken: randomUUID(), appSecret: randomUUID(), phoneNumberId: "unconfigured", verifyToken: randomUUID(), apiUrl: `${MOCK}/wa`, userName: "Assistant" }));
check("a WhatsApp number without stored credentials can't send", await refused(() => whatsapp.postMessage(`whatsapp:${legacy.externalIdentity}:15550009`, "x")));
const waHook = (q: string) => whatsapp.handleWebhook(new Request(`http://eve/eve/v1/whatsapp${q}`, { method: "POST", body: "{}" }), { waitUntil: () => undefined });
check("a WhatsApp webhook without a connection is refused", (await waHook("")).status === 404);
check("a WhatsApp number without stored credentials receives nothing", (await (await waHook(`?connection=${legacy.id}`)).text()) === "ignored");

await chat.shutdown();
for (const t of [t1.id, t2.id]) await cleanupTenant(t);

for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
console.log(`${checks.filter(([, ok]) => ok).length}/${checks.length} passed`);
if (checks.some(([, ok]) => !ok)) process.exitCode = 1;
await getPool().end();

async function cleanupTenant(tenantId: string) {
  const s = schema;
  await db().delete(s.messages).where(eq(s.messages.tenantId, tenantId));
  await db().delete(s.conversations).where(eq(s.conversations.tenantId, tenantId));
  await db().delete(s.participants).where(eq(s.participants.tenantId, tenantId));
  await db().delete(s.destinations).where(eq(s.destinations.tenantId, tenantId));
  await db().delete(s.connections).where(eq(s.connections.tenantId, tenantId));
  await db().delete(s.tenantMembers).where(eq(s.tenantMembers.tenantId, tenantId));
  await db().delete(s.bots).where(eq(s.bots.tenantId, tenantId));
  await db().delete(s.tenants).where(eq(s.tenants.id, tenantId));
}
