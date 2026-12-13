// Next-run calculation for schedules, in the schedule's own IANA timezone (spec §5.1), with no
// date library: Intl gives each instant's local wall time and UTC offset.
// Daylight saving:
//   - a local time that doesn't exist (clocks jump forward) runs at the same wall time shifted
//     by the gap, e.g. 02:30 on a spring-forward night runs at 03:30;
//   - a local time that happens twice (clocks fall back) runs once, at its first occurrence.
import type { CalendarRule } from "./db/schema.js";

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", weekday: "short" });
    formatters.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The local wall-clock fields of an instant in a timezone. */
export function wallTime(at: Date, tz: string) {
  const parts = Object.fromEntries(formatter(tz).formatToParts(at).map((p) => [p.type, p.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: WEEKDAYS.indexOf(parts.weekday),
  };
}

/** Offset (ms) of the timezone from UTC at an instant. */
function offsetAt(ms: number, tz: string): number {
  const w = wallTime(new Date(ms), tz);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(ms / 1000) * 1000;
}

/** The instant a local wall time happens in a timezone (DST rules in the header). */
export function zonedTime(year: number, month: number, day: number, hour: number, minute: number, tz: string): Date {
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  const candidates = new Set([asUtc - offsetAt(asUtc - 36e5 * 14, tz), asUtc - offsetAt(asUtc + 36e5 * 14, tz), asUtc - offsetAt(asUtc, tz)]);
  const exact = [...candidates]
    .filter((ms) => {
      const w = wallTime(new Date(ms), tz);
      return w.year === year && w.month === month && w.day === day && w.hour === hour && w.minute === minute;
    })
    .sort((a, b) => a - b);
  if (exact.length) return new Date(exact[0]); // ambiguous: first occurrence
  // Doesn't exist (spring forward): keep the offset from before the jump, landing after the gap.
  return new Date(asUtc - offsetAt(asUtc - 36e5 * 14, tz));
}

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

function matchesDay(rule: CalendarRule, year: number, month: number, day: number, weekday: number): boolean {
  const clamp = (d: number) => Math.min(d, daysInMonth(year, month)); // 31st → last day of shorter months
  switch (rule.freq) {
    case "daily":
      return true;
    case "weekly":
      return (rule.weekdays ?? []).includes(weekday);
    case "monthly":
      return day === clamp(rule.dayOfMonth ?? 1);
    case "yearly":
      return month === (rule.month ?? 1) && day === clamp(rule.dayOfMonth ?? 1);
  }
}

/** The first calendar occurrence strictly after `after`. */
export function nextCalendarRun(rule: CalendarRule, tz: string, after: Date): Date | null {
  const [hour, minute] = rule.time.split(":").map(Number);
  const start = wallTime(after, tz);
  // Walk local calendar days (UTC date arithmetic on the local date avoids DST drift).
  for (let i = 0; i <= 3000; i++) {
    const d = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    if (!matchesDay(rule, y, m, day, d.getUTCDay())) continue;
    const at = zonedTime(y, m, day, hour, minute, tz);
    if (at.getTime() > after.getTime()) return at;
  }
  return null;
}

/** The first interval occurrence strictly after `after`: anchor + k × interval. */
export function nextIntervalRun(anchor: Date, intervalSeconds: number, after: Date): Date {
  const step = intervalSeconds * 1000;
  if (after.getTime() < anchor.getTime()) return anchor;
  const k = Math.floor((after.getTime() - anchor.getTime()) / step) + 1;
  return new Date(anchor.getTime() + k * step);
}

/** The shortest gap between two runs of a calendar rule (for the minimum-interval check). */
export function calendarMinGapSeconds(rule: CalendarRule): number {
  const day = 86400;
  if (rule.freq === "daily") return day;
  if (rule.freq === "monthly") return 28 * day;
  if (rule.freq === "yearly") return 365 * day;
  const days = [...new Set(rule.weekdays ?? [])].sort((a, b) => a - b);
  if (days.length <= 1) return 7 * day;
  let gap = 7;
  for (let i = 0; i < days.length; i++) gap = Math.min(gap, ((days[(i + 1) % days.length] - days[i] + 7) % 7) || 7);
  return gap * day;
}
