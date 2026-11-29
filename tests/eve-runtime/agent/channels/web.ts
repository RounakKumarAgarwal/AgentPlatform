import { createPostgresState } from "@chat-adapter/state-pg";
import { createWebAdapter } from "@chat-adapter/web";
import { chatSdkChannel } from "eve/channels/chat-sdk";

const url = process.env.WORKFLOW_POSTGRES_URL;
if (!url) throw new Error("WORKFLOW_POSTGRES_URL is required");
const { bot, channel, send } = chatSdkChannel({
  userName: "ci-web",
  adapters: {
    web: createWebAdapter({
      userName: "ci-web",
      getUser(request) {
        return request.headers.get("x-ci-auth") === "ci-only" ? { id: "ci-user" } : null;
      },
    }),
  },
  state: createPostgresState({ url, keyPrefix: "ci-eve-runtime" }),
  streaming: false,
  turnPolicy: "queue",
});
bot.onDirectMessage(async (thread, message) => {
  await send(message.text, { thread, idempotencyKey: message.id, auth: null });
});
export default channel;
