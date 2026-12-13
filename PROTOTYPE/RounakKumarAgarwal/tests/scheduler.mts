// `npm run test:scheduler`: the durable scheduler (spec §5.1, issue #21) against PostgreSQL, with
// a fake clock and a fake sender standing in for EVE's `to(channel).send(...)`.
import { and, eq, inArray } from "drizzle-orm";
import * as dash from "../agent/lib/dashboard.js";
import { db, getPool, schema } from "../agent/lib/db/client.js";
import { calendarMinGapSeconds, nextCalendarRun, zonedTime } from "../agent/lib/schedule-time.js";
import * as sched from "../agent/lib/scheduler.js";

const run = Date.now().toString(36);
const checks: [string, boolean][] = [];
const check = (name: string, ok: boolean) => checks.push([name, ok]);
const iso = (d: Date | null) => d?.toISOString();
const at = (s: string) => new Date(s);
const minutes = (d: Date, m: number) => new Date(d.getTime() + m * 60_000);

// ---------- Time and daylight saving ----------
check("DST gap: 02:30 on New York's spring-forward night runs at 03:30 local", iso(zonedTime(2026, 3, 8, 2, 30, "America/New_York")) === "2026-03-08T07:30:00.000Z");
check("DST overlap: 01:30 on fall-back night runs once, at the first occurrence", iso(zonedTime(2026, 11, 1, 1, 30, "America/New_York")) === "2026-11-01T05:30:00.000Z");
check("daily 09:00 New York stays 09:00 local across the DST change", iso(nextCalendarRun({ freq: "daily", time: "09:00" }, "America/New_York", at("2026-03-07T15:00:00Z"))) === "2026-03-08T13:00:00.000Z" && iso(nextCalendarRun({ freq: "daily", time: "09:00" }, "America/New_York", at("2026-03-06T15:00:00Z"))) === "2026-03-07T14:00:00.000Z");
check("monthly on the 31st runs on the last day of shorter months", iso(nextCalendarRun({ freq: "monthly", time: "10:00", dayOfMonth: 31 }, "UTC", at("2027-02-01T00:00:00Z"))) === "2027-02-28T10:00:00.000Z");
check("weekly Mon+Fri 18:00 Kolkata", iso(nextCalendarRun({ freq: "weekly", time: "18:00", weekdays: [1, 5] }, "Asia/Kolkata", at("2026-12-12T00:00:00Z"))) === "2026-12-14T12:30:00.000Z" && calendarMinGapSeconds({ freq: "weekly", time: "18:00", weekdays: [1, 5] }) === 3 * 86400);

// ---------- Fixtures: two tenants, a bot each, a linked channel each ----------
const t1 = await dash.createTenant(`Sched A ${run}`, `sched-a-${run}@example.test`);
const t2 = await dash.createTenant(`Sched B ${run}`, `sched-b-${run}@example.test`);
const botA = await dash.createBot(t1.id, { name: "Sched bot A" });
const botB = await dash.createBot(t2.id, { name: "Sched bot B" });
async function channelFor(tenantId: string, botId: string, n: string) {
  const [conn] = await db().insert(schema.connections).values({ tenantId, botId, platform: `sched-${run}-${n}`, adapterName: `sched-${run}-${n}`, externalIdentity: `sched-${run}-${n}`, credentialRef: "test" }).returning();
  const [dest] = await db().insert(schema.destinations).values({ tenantId, botId, connectionId: conn.id, externalId: `sched-${run}-${n}:server:team`, role: "provider", label: "#team" }).returning();
  return dest;
}
const destA = await channelFor(t1.id, botA.id, "a");
const destB = await channelFor(t2.id, botB.id, "b");

const sent: { threadId: string; text: string; botId: string; key: string }[] = [];
let failNext = 0;
const send: sched.SendFn = async (target, text, auth, key) => {
  if (failNext > 0) {
    failNext--;
    throw new Error("platform unavailable");
  }
  sent.push({ threadId: target.threadId, text, botId: auth.attributes.botId, key });
};
const ours = () => sent.filter((s) => s.botId === botA.id || s.botId === botB.id);
const runsOf = async (scheduleId: string) => db().select().from(schema.scheduleRuns).where(eq(schema.scheduleRuns.scheduleId, scheduleId));
const base = (name: string) => ({ name, prompt: `Summarize open requests (${name})`, destinationId: destA.id, timezone: "UTC" });

// ---------- Validation ----------
const t0 = at("2031-01-06T08:00:00Z"); // a Monday, far from real time
const bad = await Promise.all([
  sched.createSchedule(t1.id, botA.id, { ...base("past"), kind: "once", localRunAt: "2031-01-06T07:00" }, "t", t0),
  sched.createSchedule(t1.id, botA.id, { ...base("fast"), kind: "interval", intervalSeconds: 30 }, "t", t0),
  sched.createSchedule(t1.id, botA.id, { ...base("nodays"), kind: "calendar", calendar: { freq: "weekly", time: "09:00", weekdays: [] } }, "t", t0),
  sched.createSchedule(t1.id, botA.id, { ...base("tz"), kind: "calendar", timezone: "Mars/Olympus", calendar: { freq: "daily", time: "09:00" } }, "t", t0),
  sched.createSchedule(t1.id, botA.id, { ...base("otherbot"), destinationId: destB.id, kind: "calendar", calendar: { freq: "daily", time: "09:00" } }, "t", t0),
]);
check("invalid schedules refused (past time, <60 s interval, no weekdays, bad timezone, another bot's channel)", bad.every((r) => !r.ok));

process.env.CHATBOT_MIN_SCHEDULE_INTERVAL_SECONDS = "3600";
const tooOften = await sched.createSchedule(t1.id, botA.id, { ...base("every30"), kind: "interval", intervalSeconds: 1800 }, "t", t0);
check("minimum interval from CHATBOT_MIN_SCHEDULE_INTERVAL_SECONDS enforced", !tooOften.ok);
process.env.CHATBOT_MIN_SCHEDULE_INTERVAL_SECONDS = "0";

// ---------- Limits, checked atomically ----------
process.env.CHATBOT_MAX_ACTIVE_SCHEDULES = "3";
const burst = await Promise.all(Array.from({ length: 6 }, (_, i) => sched.createSchedule(t1.id, botA.id, { ...base(`burst-${i}`), kind: "calendar", calendar: { freq: "daily", time: "23:00" } }, "t", t0)));
const made = burst.filter((r) => r.ok).map((r) => (r.ok ? r.schedule.id : ""));
check("6 concurrent creates with a per-bot limit of 3: exactly 3 succeed", made.length === 3);
await sched.setScheduleStatus(t1.id, botA.id, made[0], "paused", t0);
const afterPause = await sched.createSchedule(t1.id, botA.id, { ...base("slot"), kind: "calendar", calendar: { freq: "daily", time: "23:00" } }, "t", t0);
check("a paused schedule frees its slot", afterPause.ok);
check("resuming past the limit is refused with a clear message", !((await sched.setScheduleStatus(t1.id, botA.id, made[0], "active", t0)) as { ok: boolean }).ok);
await dash.setTenantGrants(t1.id, { scheduleOverrides: false } as never);
check("tenant override refused without the platform admin's grant", !(await sched.setTenantScheduleLimits(t1.id, { maxActivePerBot: 10, minIntervalSeconds: null })).ok);
await db().update(schema.tenants).set({ grants: { scheduleOverrides: true } }).where(eq(schema.tenants.id, t1.id));
await sched.setTenantScheduleLimits(t1.id, { maxActivePerBot: 10, minIntervalSeconds: null });
check("with the grant, the tenant override raises the per-bot limit", (await sched.setScheduleStatus(t1.id, botA.id, made[0], "active", t0)).ok);
const [{ total }] = await db().select({ total: (await import("drizzle-orm")).sql<number>`count(*)::int` }).from(schema.schedules).where(eq(schema.schedules.status, "active"));
process.env.CHATBOT_MAX_TOTAL_ACTIVE_SCHEDULES = String(total);
check("the deployment-wide cap applies even with a tenant override", !(await sched.createSchedule(t1.id, botA.id, { ...base("over-total"), kind: "calendar", calendar: { freq: "daily", time: "23:00" } }, "t", t0)).ok);
process.env.CHATBOT_MAX_TOTAL_ACTIVE_SCHEDULES = "100000";
process.env.CHATBOT_MAX_ACTIVE_SCHEDULES = "100";
// Park the limit fixtures so they don't run below.
for (const id of [...made, afterPause.ok ? afterPause.schedule.id : ""]) if (id) await sched.setScheduleStatus(t1.id, botA.id, id, "deactivated", t0);
check("another tenant can't change this bot's schedules", !(await sched.setScheduleStatus(t2.id, botB.id, made[1], "active", t0)).ok);

// ---------- Dispatch: a one-time schedule ----------
const once = await sched.createSchedule(t1.id, botA.id, { ...base("once"), kind: "once", localRunAt: "2031-01-06T08:05" }, "t", t0);
const onceId = once.ok ? once.schedule.id : "";
await sched.tick(minutes(t0, 4), send, { workerId: "w1" });
check("nothing runs before it's due", !ours().some((s) => s.text.includes("(once)")));
await sched.tick(minutes(t0, 5.5), send, { workerId: "w1" });
const onceSends = ours().filter((s) => s.text.includes("(once)"));
const [onceRow] = await db().select().from(schema.schedules).where(eq(schema.schedules.id, onceId));
check("the due run starts the bot's agent in its linked channel with the stored task", onceSends.length === 1 && onceSends[0].threadId === destA.externalId && onceSends[0].text.includes("Task: Summarize open requests (once)") && onceSends[0].botId === botA.id);
check("a one-time schedule is completed after it runs", onceRow.status === "completed" && onceRow.nextRunAt === null);
await sched.tick(minutes(t0, 5.5), send, { workerId: "w2" });
check("the same due time never runs twice (another worker, same moment)", ours().filter((s) => s.text.includes("(once)")).length === 1);

// ---------- Calendar: advances to the next day ----------
const daily = await sched.createSchedule(t1.id, botA.id, { ...base("daily"), kind: "calendar", timezone: "Asia/Kolkata", calendar: { freq: "daily", time: "14:00" } }, "t", t0);
const dailyId = daily.ok ? daily.schedule.id : "";
check("calendar next run computed in its own timezone (14:00 IST = 08:30 UTC)", daily.ok && iso(daily.schedule.nextRunAt) === "2031-01-06T08:30:00.000Z");
await sched.tick(minutes(t0, 31), send, { workerId: "w1" });
const [dailyRow] = await db().select().from(schema.schedules).where(eq(schema.schedules.id, dailyId));
check("after running, the next run is the next day at the same local time", ours().some((s) => s.text.includes("(daily)")) && iso(dailyRow.nextRunAt) === "2031-01-07T08:30:00.000Z");
await sched.setScheduleStatus(t1.id, botA.id, dailyId, "deactivated", t0);

// ---------- Missed runs after downtime ----------
const catchUp = await sched.createSchedule(t1.id, botA.id, { ...base("catchup"), kind: "interval", intervalSeconds: 3600, missedRunPolicy: "run_once" }, "t", t0);
const skipper = await sched.createSchedule(t1.id, botA.id, { ...base("skipper"), kind: "interval", intervalSeconds: 3600, missedRunPolicy: "skip" }, "t", t0);
const later = minutes(t0, 5 * 60 + 10); // down for 5 hours
await sched.tick(later, send, { workerId: "w1" });
const catchRuns = await runsOf(catchUp.ok ? catchUp.schedule.id : "");
const skipRuns = await runsOf(skipper.ok ? skipper.schedule.id : "");
const [catchRow] = await db().select().from(schema.schedules).where(eq(schema.schedules.id, catchUp.ok ? catchUp.schedule.id : ""));
check("missed-run policy 'run once': 5 missed hours become exactly one run", catchRuns.length === 1 && catchRuns[0].trigger === "missed" && catchRuns[0].status === "succeeded" && ours().filter((s) => s.text.includes("(catchup)")).length === 1);
check("missed-run policy 'skip': recorded as skipped, nothing sent", skipRuns.length === 1 && skipRuns[0].status === "skipped" && !ours().some((s) => s.text.includes("(skipper)")));
check("after catching up, the next run is in the future", !!catchRow.nextRunAt && catchRow.nextRunAt.getTime() > later.getTime());
for (const r of [catchUp, skipper]) if (r.ok) await sched.setScheduleStatus(t1.id, botA.id, r.schedule.id, "deactivated", t0);

// ---------- Retries, then failure ----------
const flaky = await sched.createSchedule(t1.id, botA.id, { ...base("flaky"), kind: "once", localRunAt: "2031-01-06T12:00" }, "t", t0);
const flakyId = flaky.ok ? flaky.schedule.id : "";
const t12 = at("2031-01-06T12:00:30Z");
failNext = 2;
await sched.tick(t12, send, { workerId: "w1" });
let [fr] = await runsOf(flakyId);
check("a failed delivery is retried later, not dropped", fr.status === "queued" && fr.attempts === 1 && fr.nextAttemptAt.getTime() > t12.getTime());
await sched.tick(minutes(t12, 1.5), send, { workerId: "w1" });
await sched.tick(minutes(t12, 7), send, { workerId: "w1" });
[fr] = await runsOf(flakyId);
check("it succeeds on the third attempt (bounded retries with backoff)", fr.status === "succeeded" && fr.attempts === 3);
const doomed = await sched.createSchedule(t1.id, botA.id, { ...base("doomed"), kind: "once", localRunAt: "2031-01-06T13:00" }, "t", t0);
failNext = 99;
for (const m of [0.5, 2, 8, 30]) await sched.tick(minutes(at("2031-01-06T13:00:00Z"), m), send, { workerId: "w1" });
failNext = 0;
const [dr] = await runsOf(doomed.ok ? doomed.schedule.id : "");
check("after 3 attempts it is marked failed with the reason", dr.status === "failed" && dr.attempts === 3 && (dr.detail ?? "").includes("platform unavailable"));

// ---------- Restart recovery, fencing and overlap ----------
const crash = await sched.createSchedule(t1.id, botA.id, { ...base("crash"), kind: "once", localRunAt: "2031-01-06T14:00" }, "t", t0);
const crashId = crash.ok ? crash.schedule.id : "";
const t14 = at("2031-01-06T14:00:30Z");
await sched.tick(minutes(t14, -1), send, { workerId: "w1" }); // not due yet
// Simulate a worker that claimed the run and then died.
await db().transaction(async () => {});
const due14 = at("2031-01-06T14:00:00Z");
await db().insert(schema.scheduleRuns).values({ tenantId: t1.id, botId: botA.id, scheduleId: crashId, dueAt: due14, status: "running", attempts: 1, leaseOwner: "dead-worker", leaseUntil: minutes(t14, -1) });
await db().update(schema.schedules).set({ nextRunAt: null, status: "completed" }).where(eq(schema.schedules.id, crashId));
await sched.tick(t14, send, { workerId: "w1" });
const [cr] = await runsOf(crashId);
check("a run whose worker died is recovered and completed after restart", cr.status === "succeeded" && ours().some((s) => s.text.includes("(crash)")));
const busy = await sched.createSchedule(t1.id, botA.id, { ...base("busy"), kind: "interval", intervalSeconds: 3600 }, "t", t0);
const busyId = busy.ok ? busy.schedule.id : "";
const tb = at("2031-01-06T15:00:00Z");
await db().insert(schema.scheduleRuns).values({ tenantId: t1.id, botId: botA.id, scheduleId: busyId, dueAt: minutes(tb, -600), status: "running", attempts: 1, leaseOwner: "other-worker", leaseUntil: minutes(tb, 30) });
await sched.tick(tb, send, { workerId: "w1" });
const busyRuns = await runsOf(busyId);
check("overlap: a new run is skipped while the previous one is still running", busyRuns.some((r) => r.status === "skipped" && (r.detail ?? "").includes("still running")) && !ours().some((s) => s.text.includes("(busy)")));
check("fencing: the other worker's run is left untouched", busyRuns.some((r) => r.status === "running" && r.leaseOwner === "other-worker"));
await sched.setScheduleStatus(t1.id, botA.id, busyId, "deactivated", t0);

// ---------- Authorization and state rechecked at run time ----------
const paused = await sched.createSchedule(t1.id, botA.id, { ...base("paused-later"), kind: "once", localRunAt: "2031-01-06T16:00" }, "t", t0);
await sched.tick(at("2031-01-06T16:00:10Z"), async () => {
  throw new Error("simulated slow platform");
}, { workerId: "w1" }); // queued for retry
await sched.setScheduleStatus(t1.id, botA.id, paused.ok ? paused.schedule.id : "", "deactivated", t0);
await sched.tick(at("2031-01-06T16:05:00Z"), send, { workerId: "w1" });
const [pr] = await runsOf(paused.ok ? paused.schedule.id : "");
check("a run of a schedule deactivated in the meantime doesn't execute", pr.status === "failed" && (pr.detail ?? "").includes("deactivated"));
const arch = await sched.createSchedule(t1.id, botA.id, { ...base("archived"), kind: "once", localRunAt: "2031-01-06T17:00" }, "t", t0);
await dash.setBotArchived(t1.id, botA.id, true);
await sched.tick(at("2031-01-06T17:00:10Z"), send, { workerId: "w1" });
await dash.setBotArchived(t1.id, botA.id, false);
const [ar] = await runsOf(arch.ok ? arch.schedule.id : "");
check("an archived bot's schedule doesn't run", ar.status === "failed" && (ar.detail ?? "").includes("archived") && !ours().some((s) => s.text.includes("(archived)")));

// ---------- Event-triggered ----------
const ev = await sched.createSchedule(t1.id, botA.id, { ...base("on-request"), kind: "event", eventType: "request_opened" }, "t", t0);
const evId = ev.ok ? ev.schedule.id : "";
const te = at("2031-01-06T18:00:00Z");
await sched.fireEvent({ tenantId: t1.id, botId: botA.id }, "request_opened", "interaction-1", te);
await sched.fireEvent({ tenantId: t1.id, botId: botA.id }, "request_opened", "interaction-1", te);
await sched.fireEvent({ tenantId: t2.id, botId: botB.id }, "request_opened", "interaction-2", te);
await sched.fireEvent({ tenantId: t1.id, botId: botA.id }, "request_answered", "interaction-1", te);
await sched.tick(minutes(te, 1), send, { workerId: "w1" });
const evRuns = await runsOf(evId);
check("an event schedule runs once per event (duplicates and other bots' events ignored)", evRuns.length === 1 && evRuns[0].status === "succeeded" && ours().filter((s) => s.text.includes("(on-request)")).length === 1);
check("event runs say what triggered them", ours().find((s) => s.text.includes("(on-request)"))?.text.includes("triggered by request opened") === true);
await sched.setScheduleStatus(t1.id, botA.id, evId, "deactivated", t0);

// ---------- Fairness across tenants ----------
const tf = at("2031-01-07T06:00:00Z");
const fairA: string[] = [];
for (let i = 0; i < 8; i++) {
  const r = await sched.createSchedule(t1.id, botA.id, { ...base(`fairA-${i}`), kind: "once", localRunAt: "2031-01-07T06:00" }, "t", t0);
  if (r.ok) fairA.push(r.schedule.id);
}
const fairB = await sched.createSchedule(t2.id, botB.id, { name: "fairB", prompt: "Task (fairB)", destinationId: destB.id, kind: "once", localRunAt: "2031-01-07T06:00", timezone: "UTC" }, "t", t0);
const beforeFair = ours().length;
await sched.tick(minutes(tf, 0.5), send, { workerId: "w1", perTenant: 5 });
const fairSends = ours().slice(beforeFair);
check("one tenant can't starve another: 5 of A's 8 runs and B's run go first", fairSends.filter((s) => s.botId === botA.id).length === 5 && fairSends.filter((s) => s.botId === botB.id).length === 1);
await sched.tick(minutes(tf, 1), send, { workerId: "w1", perTenant: 5 });
check("the rest run on the next pass", ours().slice(beforeFair).filter((s) => s.botId === botA.id).length === 8);

// ---------- Listing ----------
const listB = await sched.listSchedules(t2.id, botB.id);
check("a tenant lists only its own bot's schedules, with run history", listB.length === 1 && listB[0].name === "fairB" && listB[0].runs.length === 1);

// ---------- Clean up ----------
for (const t of [t1.id, t2.id]) {
  await db().delete(schema.scheduleRuns).where(eq(schema.scheduleRuns.tenantId, t));
  await db().delete(schema.schedules).where(eq(schema.schedules.tenantId, t));
  await db().delete(schema.conversations).where(eq(schema.conversations.tenantId, t));
  await db().delete(schema.participants).where(eq(schema.participants.tenantId, t));
  await db().delete(schema.destinations).where(eq(schema.destinations.tenantId, t));
  await db().delete(schema.connections).where(eq(schema.connections.tenantId, t));
  await db().delete(schema.bots).where(eq(schema.bots.tenantId, t));
  await db().delete(schema.tenantMembers).where(eq(schema.tenantMembers.tenantId, t));
  await db().delete(schema.tenants).where(eq(schema.tenants.id, t));
}
void and; void inArray;

for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
console.log(`${checks.filter(([, ok]) => ok).length}/${checks.length} passed`);
if (checks.some(([, ok]) => !ok)) process.exitCode = 1;
await getPool().end();
