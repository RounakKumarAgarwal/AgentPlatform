// One Discord adapter, many providers' Discord apps (spec §2.1, §4.6, issue #3).
// Each tenant brings its own Discord application and bot token; the platform has none of its own.
// Discord channel ids don't say which app is speaking, so every thread id carries it in the
// server part: "discord:<application id>~<server>:<channel>[:<thread>]". The adapter then runs
// each call with that app's own token, read from an AsyncLocalStorage context.
// - Outbound: the thread id names the app; its connection must be active with stored
//   credentials, otherwise the call fails (no deployment token to fall back to).
// - Inbound: the gateway process forwards each app's events to `/eve/v1/discord?connection=<id>`
//   with that app's token; the adapter accepts the event only if the token matches.
// Channel ids typed in the dashboard stay as Discord shows them ("discord:<server>:<channel>");
// the app part is added when the platform posts there (see `threadIdForDestination`).
import { AsyncLocalStorage } from "node:async_hooks";
import type { DiscordAdapter } from "@chat-adapter/discord";
import { discordCredentialsByApp, discordCredentialsByConnection, type DiscordRuntimeCredentials } from "./connection-credentials.js";

const SEP = "~";
const current = new AsyncLocalStorage<DiscordRuntimeCredentials>();

/** "discord:<server>:<channel>..." → "discord:<app>~<server>:<channel>..." (already qualified ids stay as they are). */
export function qualifyDiscordId(id: string, applicationId: string): string {
  if (!id.startsWith("discord:")) return id;
  const [, server, ...rest] = id.split(":");
  if (server.includes(SEP)) return id;
  return ["discord", `${applicationId}${SEP}${server}`, ...rest].join(":");
}

/** The app a Discord thread or channel id names, and the id as Discord itself knows it. */
export function splitDiscordId(id: string): { applicationId: string | null; plain: string } {
  if (!id.startsWith("discord:")) return { applicationId: null, plain: id };
  const [, server = "", ...rest] = id.split(":");
  const at = server.indexOf(SEP);
  if (at < 0) return { applicationId: null, plain: id };
  return { applicationId: server.slice(0, at), plain: ["discord", server.slice(at + 1), ...rest].join(":") };
}

/** The thread id the platform posts to for a linked channel of a connection. */
export function threadIdForDestination(adapterName: string, externalId: string, externalIdentity: string): string {
  return adapterName === "discord" ? qualifyDiscordId(externalId, externalIdentity) : externalId;
}

/** Methods whose first argument is a Discord thread or channel id: each runs as that id's app. */
const ID_METHODS = [
  "postMessage", "editMessage", "deleteMessage", "addReaction", "removeReaction", "startTyping",
  "fetchMessages", "fetchThread", "setThreadTitle", "fetchChannelMessages", "listThreads",
  "fetchChannelInfo", "postChannelMessage",
] as const;

const NOT_ACTIVE = (app: string | null) =>
  new Error(app ? `Discord app ${app} is not an active connection with stored credentials` : "This Discord id names no app; it can't be sent from");

export function serveManyApps<T extends DiscordAdapter>(adapter: T): T {
  const target = adapter as unknown as Record<string, unknown>;

  // Credentials come only from the current call's connection. Outside one, there are none.
  target.botTokenProvider = async () => current.getStore()?.botToken ?? "";
  for (const field of ["applicationId", "botUserId"] as const) {
    Object.defineProperty(adapter, field, { configurable: true, get: () => current.getStore()?.applicationId ?? "unconfigured" });
  }
  Object.defineProperty(adapter, "publicKey", { configurable: true, get: () => current.getStore()?.publicKey, set: () => undefined });

  // Thread ids made while an app's call runs carry that app; ids are decoded without it.
  const encode = adapter.encodeThreadId.bind(adapter);
  const decode = adapter.decodeThreadId.bind(adapter);
  adapter.encodeThreadId = (data) => {
    const id = encode(data);
    const app = current.getStore()?.applicationId;
    return app ? qualifyDiscordId(id, app) : id;
  };
  adapter.decodeThreadId = (id) => decode(splitDiscordId(id).plain);

  for (const name of ID_METHODS) {
    const original = target[name];
    if (typeof original !== "function") continue;
    target[name] = async (...args: unknown[]) => {
      const app = typeof args[0] === "string" ? splitDiscordId(args[0]).applicationId : null;
      const running = current.getStore();
      if (running && running.applicationId === app) return original.apply(adapter, args);
      const creds = app ? await discordCredentialsByApp(app) : null;
      if (!creds?.active) throw NOT_ACTIVE(app);
      return current.run(creds, () => original.apply(adapter, args));
    };
  }

  const handleWebhook = adapter.handleWebhook.bind(adapter);
  adapter.handleWebhook = async (request, options) => {
    const connectionId = new URL(request.url).searchParams.get("connection");
    const creds = connectionId ? await discordCredentialsByConnection(connectionId) : null;
    if (!creds) return new Response("Unknown connection: use the address shown for this connection in the dashboard", { status: 404 });
    if (!creds.active) return new Response("Connection is not active", { status: 403 });
    return current.run(creds, () => handleWebhook(request, options));
  };
  return adapter;
}
