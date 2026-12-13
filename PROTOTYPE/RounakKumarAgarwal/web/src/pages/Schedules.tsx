import { useState } from "react";
import { api } from "../lib/api";
import { canEdit, type BotView } from "../lib/types";
import { ErrorAlert, Loading, useAction, useLoad } from "../lib/ui";

type Kind = "once" | "calendar" | "interval" | "event";
type Freq = "daily" | "weekly" | "monthly" | "yearly";
interface Run {
  id: string;
  dueAt: string;
  trigger: string;
  status: string;
  attempts: number;
  detail: string | null;
  finishedAt: string | null;
}
interface Schedule {
  id: string;
  name: string;
  prompt: string;
  kind: Kind;
  timezone: string;
  runAt: string | null;
  calendar: { freq: Freq; time: string; weekdays?: number[]; dayOfMonth?: number; month?: number } | null;
  intervalSeconds: number | null;
  eventType: string | null;
  missedRunPolicy: "run_once" | "skip";
  status: string;
  nextRunAt: string | null;
  destinationId: string | null;
  runs: Run[];
}
interface Data {
  schedules: Schedule[];
  usage: { active: number; maxActivePerBot: number; maxTotalActive: number; minIntervalSeconds: number };
  eventTypes: string[];
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const EVENT_LABEL: Record<string, string> = { request_opened: "a question is handed to the team", request_answered: "the team answers a question" };

/** A moment shown in the schedule's own timezone, 24-hour, no seconds: "13 Dec 2026, 21:48 (Asia/Kolkata)". */
export function formatInZone(iso: string | null, tz: string): string {
  if (!iso) return "?";
  const text = new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
  return `${text} (${tz})`;
}

/** A destination as people know it: its label, or the platform plus the end of the channel id. */
export function destinationName(dest: { label: string | null; platform: string; externalId: string }): string {
  if (dest.label) return dest.label;
  const platform = dest.platform.charAt(0).toUpperCase() + dest.platform.slice(1);
  const id = dest.externalId.split(":").pop() ?? dest.externalId;
  return `${platform} channel …${id.slice(-4)}`;
}

function describe(s: Schedule): string {
  if (s.kind === "once") return `once, ${formatInZone(s.runAt, s.timezone)}`;
  if (s.kind === "interval") return `every ${s.intervalSeconds! % 3600 === 0 ? `${s.intervalSeconds! / 3600} h` : `${Math.round(s.intervalSeconds! / 60)} min`}`;
  if (s.kind === "event") return `when ${EVENT_LABEL[s.eventType ?? ""] ?? s.eventType}`;
  const c = s.calendar!;
  const at = `at ${c.time} ${s.timezone}`;
  if (c.freq === "daily") return `daily ${at}`;
  if (c.freq === "weekly") return `weekly on ${(c.weekdays ?? []).map((d) => DAYS[d]).join(", ")} ${at}`;
  if (c.freq === "monthly") return `monthly on day ${c.dayOfMonth} ${at}`;
  return `yearly on ${c.dayOfMonth}/${c.month} ${at}`;
}

/** The bot's schedules: what runs when, each run's outcome, and (admins) create / edit / pause. */
export function Schedules({ view }: { view: BotView }) {
  const data = useLoad(() => api<Data>(`/bots/${view.bot.id}/schedules`), [view.bot.id]);
  const [editing, setEditing] = useState<Schedule | null>(null);
  const [formKey, setFormKey] = useState(0); // a new key clears the form after each save
  const action = useAction();
  const editable = canEdit(view.role);
  if (data.error) return <ErrorAlert error={data.error} />;
  if (!data.data) return <Loading />;
  const d = data.data;
  const setStatus = async (id: string, status: string) => (await action.run(() => api(`/bots/${view.bot.id}/schedules/${id}/status`, { method: "POST", json: { status } }))) && data.reload();
  const channelName = (id: string | null) => {
    const dest = view.destinations.find((x) => x.id === id);
    return dest ? destinationName(dest) : "unlinked channel";
  };
  return (
    <div className="space-y-4 max-w-5xl">
      <p className="text-sm text-base-content/70" data-testid="schedule-usage">
        Each run asks this bot to do its task in the chosen channel, with the bot's own instructions and context, and posts the reply there.
        Active schedules: {d.usage.active} of {d.usage.maxActivePerBot}
        {d.usage.minIntervalSeconds > 0 && <> · minimum interval {d.usage.minIntervalSeconds} s</>}.
      </p>
      <div className="space-y-3">
        {d.schedules.length === 0 && <p className="text-base-content/60">No schedules yet.</p>}
        {d.schedules.map((s) => (
          <div key={s.id} className="card bg-base-100 shadow" data-testid={`schedule-${s.name}`}>
            <div className="card-body gap-2 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{s.name}</h3>
                <span className={`badge ${s.status === "active" ? "badge-success" : "badge-ghost"}`}>{s.status}</span>
                <span className="text-sm text-base-content/70">{describe(s)} → {channelName(s.destinationId)}</span>
                {editable && (
                  <span className="ml-auto flex gap-1">
                    {s.status !== "completed" && <button className="btn btn-ghost btn-xs" onClick={() => setEditing(s)}>Edit</button>}
                    {s.status === "active" && <button className="btn btn-ghost btn-xs" onClick={() => setStatus(s.id, "paused")}>Pause</button>}
                    {(s.status === "paused" || s.status === "deactivated") && <button className="btn btn-ghost btn-xs" onClick={() => setStatus(s.id, "active")}>Resume</button>}
                    {s.status !== "deactivated" && s.status !== "completed" && <button className="btn btn-ghost btn-xs" onClick={() => setStatus(s.id, "deactivated")}>Deactivate</button>}
                  </span>
                )}
              </div>
              <p className="text-sm whitespace-pre-wrap">{s.prompt}</p>
              {s.nextRunAt && s.status === "active" && <p className="text-xs text-base-content/60">Next run: {formatInZone(s.nextRunAt, s.timezone)}</p>}
              {s.runs.length > 0 && (
                <table className="table table-xs">
                  <thead><tr><th>Due</th><th>Finished</th><th>Trigger</th><th>Result</th><th>Attempts</th><th>Detail</th></tr></thead>
                  <tbody>
                    {s.runs.map((r) => (
                      <tr key={r.id}>
                        <td>{formatInZone(r.dueAt, s.timezone)}</td>
                        <td>{r.finishedAt ? formatInZone(r.finishedAt, s.timezone) : "—"}</td>
                        <td>{r.trigger.split(":").slice(0, 2).join(": ")}</td>
                        <td><span className={`badge badge-sm ${r.status === "succeeded" ? "badge-success" : r.status === "failed" ? "badge-error" : "badge-ghost"}`}>{r.status}</span></td>
                        <td>{r.attempts}</td>
                        <td className="text-xs">{r.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        ))}
      </div>
      <ErrorAlert error={action.error} />
      {editable && (
        <ScheduleForm
          key={editing?.id ?? `new-${formKey}`}
          view={view}
          editing={editing}
          eventTypes={d.eventTypes}
          onDone={async () => {
            setEditing(null);
            setFormKey((k) => k + 1);
            await data.reload();
          }}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function toLocalInput(iso: string | null, tz: string): string {
  if (!iso) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function ScheduleForm({ view, editing, eventTypes, onDone, onCancel }: { view: BotView; editing: Schedule | null; eventTypes: string[]; onDone: () => Promise<void>; onCancel: () => void }) {
  const e = editing;
  const [name, setName] = useState(e?.name ?? "");
  const [prompt, setPrompt] = useState(e?.prompt ?? "");
  const [destinationId, setDestinationId] = useState(e?.destinationId ?? view.destinations[0]?.id ?? "");
  const [kind, setKind] = useState<Kind>(e?.kind ?? "calendar");
  const [timezone, setTimezone] = useState(e?.timezone ?? view.bot.timezone ?? "UTC");
  const [localRunAt, setLocalRunAt] = useState(e?.kind === "once" ? toLocalInput(e.runAt, e.timezone) : "");
  const [freq, setFreq] = useState<Freq>(e?.calendar?.freq ?? "daily");
  const [time, setTime] = useState(e?.calendar?.time ?? "09:00");
  const [weekdays, setWeekdays] = useState<number[]>(e?.calendar?.weekdays ?? [1]);
  const [dayOfMonth, setDayOfMonth] = useState(e?.calendar?.dayOfMonth ?? 1);
  const [month, setMonth] = useState(e?.calendar?.month ?? 1);
  const [minutes, setMinutes] = useState(e?.intervalSeconds ? e.intervalSeconds / 60 : 60);
  const [eventType, setEventType] = useState(e?.eventType ?? eventTypes[0]);
  const [missed, setMissed] = useState<"run_once" | "skip">(e?.missedRunPolicy ?? "run_once");
  const action = useAction();
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    const json = {
      name, prompt, destinationId, kind, timezone, missedRunPolicy: missed,
      ...(kind === "once" ? { localRunAt } : {}),
      ...(kind === "calendar" ? { calendar: { freq, time, ...(freq === "weekly" ? { weekdays } : {}), ...(freq === "monthly" || freq === "yearly" ? { dayOfMonth } : {}), ...(freq === "yearly" ? { month } : {}) } } : {}),
      ...(kind === "interval" ? { intervalSeconds: Math.round(minutes * 60) } : {}),
      ...(kind === "event" ? { eventType } : {}),
    };
    const ok = await action.run(() => (e ? api(`/bots/${view.bot.id}/schedules/${e.id}`, { method: "PUT", json }) : api(`/bots/${view.bot.id}/schedules`, { method: "POST", json })));
    if (ok) await onDone();
  };
  if (view.destinations.length === 0) {
    return <div className="alert">Link a channel on the Channels tab first: a schedule posts its results into one of the bot's channels.</div>;
  }
  return (
    <form onSubmit={submit} className="card bg-base-100 shadow">
      <div className="card-body gap-3">
        <h3 className="font-semibold">{e ? `Edit "${e.name}"` : "New schedule"}</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="form-control flex flex-col"><span className="label-text mb-1">Name</span><input className="input input-bordered" value={name} onChange={(x) => setName(x.target.value)} required /></label>
          <label className="form-control flex flex-col">
            <span className="label-text mb-1">Post results in</span>
            <select className="select select-bordered" value={destinationId} onChange={(x) => setDestinationId(x.target.value)}>
              {view.destinations.map((dst) => <option key={dst.id} value={dst.id}>{destinationName(dst)} ({dst.role})</option>)}
            </select>
          </label>
        </div>
        <label className="form-control flex flex-col"><span className="label-text mb-1">Task for the bot</span><textarea className="textarea textarea-bordered" rows={3} value={prompt} onChange={(x) => setPrompt(x.target.value)} placeholder="e.g. Post a short summary of the questions still waiting for the team." required /></label>
        <div role="tablist" className="tabs tabs-box w-fit">
          {(["once", "calendar", "interval", "event"] as const).map((k) => (
            <button type="button" role="tab" key={k} className={`tab ${kind === k ? "tab-active" : ""}`} onClick={() => setKind(k)}>{{ once: "Once", calendar: "Calendar", interval: "Interval", event: "On event" }[k]}</button>
          ))}
        </div>
        {kind !== "interval" && kind !== "event" && (
          <label className="form-control flex flex-col max-w-xs"><span className="label-text mb-1">Timezone (IANA)</span><input className="input input-bordered" value={timezone} onChange={(x) => setTimezone(x.target.value)} /></label>
        )}
        {kind === "once" && <label className="form-control flex flex-col max-w-xs"><span className="label-text mb-1">Date and time</span><input type="datetime-local" className="input input-bordered" value={localRunAt} onChange={(x) => setLocalRunAt(x.target.value)} required /></label>}
        {kind === "calendar" && (
          <div className="flex flex-wrap gap-3 items-end">
            <label className="form-control flex flex-col"><span className="label-text mb-1">Repeats</span>
              <select className="select select-bordered" value={freq} onChange={(x) => setFreq(x.target.value as Freq)}>{["daily", "weekly", "monthly", "yearly"].map((f) => <option key={f}>{f}</option>)}</select>
            </label>
            <label className="form-control flex flex-col"><span className="label-text mb-1">At</span><input type="time" className="input input-bordered w-36" value={time} onChange={(x) => setTime(x.target.value)} required /></label>
            {freq === "weekly" && (
              <div className="flex gap-1" aria-label="Weekdays">
                {DAYS.map((label, i) => (
                  <button type="button" key={label} className={`btn btn-sm ${weekdays.includes(i) ? "btn-primary" : "btn-ghost"}`} onClick={() => setWeekdays(weekdays.includes(i) ? weekdays.filter((w) => w !== i) : [...weekdays, i])}>{label}</button>
                ))}
              </div>
            )}
            {(freq === "monthly" || freq === "yearly") && <label className="form-control flex flex-col"><span className="label-text mb-1">Day</span><input type="number" min={1} max={31} className="input input-bordered w-24" value={dayOfMonth} onChange={(x) => setDayOfMonth(Number(x.target.value))} /></label>}
            {freq === "yearly" && <label className="form-control flex flex-col"><span className="label-text mb-1">Month</span><input type="number" min={1} max={12} className="input input-bordered w-24" value={month} onChange={(x) => setMonth(Number(x.target.value))} /></label>}
          </div>
        )}
        {kind === "interval" && <label className="form-control flex flex-col max-w-xs"><span className="label-text mb-1">Every (minutes)</span><input type="number" min={1} className="input input-bordered" value={minutes} onChange={(x) => setMinutes(Number(x.target.value))} /></label>}
        {kind === "event" && (
          <label className="form-control flex flex-col max-w-sm"><span className="label-text mb-1">Run when</span>
            <select className="select select-bordered" value={eventType} onChange={(x) => setEventType(x.target.value)}>{eventTypes.map((t) => <option key={t} value={t}>{EVENT_LABEL[t] ?? t}</option>)}</select>
          </label>
        )}
        {kind !== "event" && (
          <label className="form-control flex flex-col max-w-sm"><span className="label-text mb-1">If the platform was down at run time</span>
            <select className="select select-bordered" value={missed} onChange={(x) => setMissed(x.target.value as "run_once" | "skip")}><option value="run_once">Run once when it's back</option><option value="skip">Skip the missed run</option></select>
          </label>
        )}
        <div className="flex gap-2">
          <button className="btn btn-primary btn-sm" disabled={action.busy}>{e ? "Save changes" : "Create schedule"}</button>
          {e && <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>}
        </div>
        <ErrorAlert error={action.error} />
      </div>
    </form>
  );
}
