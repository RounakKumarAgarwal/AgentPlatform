// Separate process: keeps one live Discord connection (WebSocket) open for every Discord app
// tenants have connected, and forwards each app's events to the EVE server's Discord route
// (`/eve/v1/discord?connection=<id>`), signed with that app's own token. It never handles or
// sends chat messages itself. Every SYNC_MS it rereads the connections, so apps added,
// rotated, revoked or replaced in the dashboard are picked up without a restart.
import { createPostgresState } from "@chat-adapter/state-pg";
import { createDiscordAdapter } from "@chat-adapter/discord";
import { Chat } from "chat";
import { activeDiscordApps, type DiscordRuntimeCredentials } from "../agent/lib/connection-credentials.js";

const webhookBase = process.env.EVE_DISCORD_WEBHOOK_URL ?? "http://localhost:3000/eve/v1/discord";
const SESSION_MS = Number(process.env.GATEWAY_SESSION_MS ?? 30 * 60_000); // each listener reconnects this often
const SYNC_MS = Number(process.env.GATEWAY_SYNC_MS ?? 30_000);

interface Listener {
  token: string;
  abort: AbortController;
  done: Promise<void>;
}
const listeners = new Map<string, Listener>(); // by connection id
let stopping = false;

async function listen(app: DiscordRuntimeCredentials, abort: AbortController): Promise<void> {
  const discord = createDiscordAdapter({
    botToken: app.botToken,
    applicationId: app.applicationId,
    publicKey: app.publicKey ?? "0".repeat(64),
    userName: app.displayName ?? "bot",
  });
  const chat = new Chat({
    userName: app.displayName ?? "bot",
    adapters: { discord },
    state: createPostgresState({ keyPrefix: `gateway-listener:${app.connectionId}` }),
  });
  await chat.initialize();
  const webhookUrl = `${webhookBase}?connection=${app.connectionId}`;
  console.log(`Discord app ${app.applicationId}: listening, forwarding to ${webhookUrl}`);
  while (!abort.signal.aborted) {
    const running: Promise<unknown>[] = [];
    const res = await discord.startGatewayListener({ waitUntil: (task) => running.push(task) }, SESSION_MS, abort.signal, webhookUrl);
    if (!res.ok) {
      console.error(`Discord app ${app.applicationId}: listener failed to start (${res.status}): ${await res.text()}`);
      await new Promise((r) => setTimeout(r, 10_000));
      continue;
    }
    await Promise.allSettled(running);
  }
  await chat.shutdown();
  console.log(`Discord app ${app.applicationId}: stopped`);
}

function stop(connectionId: string) {
  const l = listeners.get(connectionId);
  if (!l) return;
  l.abort.abort();
  listeners.delete(connectionId);
}

async function sync() {
  const apps = await activeDiscordApps();
  const wanted = new Map(apps.map((a) => [a.connectionId, a]));
  // Revoked, replaced or rotated: stop the old listener (a rotated one restarts with the new token).
  for (const [id, l] of listeners) if (wanted.get(id)?.botToken !== l.token) stop(id);
  for (const app of apps) {
    if (listeners.has(app.connectionId)) continue;
    const abort = new AbortController();
    const done = listen(app, abort).catch((err) => {
      console.error(`Discord app ${app.applicationId}: listener crashed`, err);
      if (listeners.get(app.connectionId)?.abort === abort) listeners.delete(app.connectionId); // retried on the next sync
    });
    listeners.set(app.connectionId, { token: app.botToken, abort, done });
  }
}

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    stopping = true;
    for (const id of [...listeners.keys()]) stop(id);
  });
}

console.log("Discord gateway: connecting every Discord app tenants have connected");
let reported = -1;
while (!stopping) {
  await sync().catch((err) => console.error("Discord gateway: could not read connections", err));
  if (listeners.size !== reported) console.log(`Discord gateway: ${(reported = listeners.size)} Discord app(s) connected`);
  await new Promise((r) => setTimeout(r, SYNC_MS));
}
await Promise.allSettled([...listeners.values()].map((l) => l.done));
console.log("Discord gateway stopped");
