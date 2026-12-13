// The scheduler's clock: every minute, EVE runs this handler, which runs one pass of the durable
// scheduler in agent/lib/scheduler.ts. All state is in PostgreSQL, so a missed minute (restart,
// downtime) is caught up on the next pass according to each schedule's missed-run policy.
// Each due run starts a session in the schedule's linked channel through EVE's `to(...)`, with the
// bot's trusted scope in `auth`, the same way a team answer is delivered (answer_request).
import { defineSchedule } from "eve/schedules";
import { channel } from "../channels/chat.js";
import { tick } from "../lib/scheduler.js";

export default defineSchedule({
  cron: "* * * * *",
  timezone: "UTC",
  async run({ to, waitUntil }) {
    waitUntil(
      tick(new Date(), async (target, text, auth, idempotencyKey) => {
        await to(channel, target).send(text, { auth, idempotencyKey });
      }).catch((e) => console.error("[scheduler] pass failed:", e)),
    );
  },
});
