// Date bucketing and labels for the schedule, in the gym's time zone (not the server's or the browser's).
// Pure: no server imports, safe in Client Components.

/** The gym's IANA time zone. Fixed for now; make it configurable when the gym has a real location. */
export const GYM_TIME_ZONE = "UTC";

const DAY_MS = 24 * 60 * 60 * 1000;

function parts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p = Object.fromEntries(fmt.formatToParts(date).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), min: Number(p.minute), s: Number(p.second) };
}

/** Milliseconds the zone is ahead of UTC at `date`. */
function zoneOffset(date: Date, timeZone: string): number {
  const p = parts(date, timeZone);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(date.getTime() / 1000) * 1000;
}

/** `YYYY-MM-DD` of `date` in the zone. */
export function dayKey(date: Date, timeZone = GYM_TIME_ZONE): string {
  const p = parts(date, timeZone);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/** The instant a zone-local day starts (DST-safe: offset re-evaluated at the result). */
function startOfDay(key: string, timeZone: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const first = guess - zoneOffset(new Date(guess), timeZone);
  return new Date(guess - zoneOffset(new Date(first), timeZone));
}

/** The instant of `HH:MM` on a zone-local day (e.g. a class start entered at the desk). */
export function zonedTime(key: string, hhmm: string, timeZone = GYM_TIME_ZONE): Date {
  const [h, m] = hhmm.split(":").map(Number);
  const [y, mo, d] = key.split("-").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, m);
  const first = guess - zoneOffset(new Date(guess), timeZone);
  return new Date(guess - zoneOffset(new Date(first), timeZone));
}

/** `[from, to)` covering one zone-local day. */
export function dayRange(key: string, timeZone = GYM_TIME_ZONE): { from: Date; to: Date } {
  const [y, m, d] = key.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d) + DAY_MS);
  return { from: startOfDay(key, timeZone), to: startOfDay(next.toISOString().slice(0, 10), timeZone) };
}

/** `count` consecutive day keys starting at `key`. */
export function nextDays(key: string, count: number): string[] {
  const [y, m, d] = key.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1, d) + i * DAY_MS).toISOString().slice(0, 10));
}

/** Calendar fields of a day key, for labels (computed at noon UTC so no zone can shift the date). */
function keyDate(key: string): Date {
  return new Date(`${key}T12:00:00Z`);
}

export function weekdayShort(key: string): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(keyDate(key));
}

export function dayOfMonth(key: string): string {
  return String(Number(key.slice(8, 10)));
}

export function monthShort(key: string): string {
  return new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(keyDate(key));
}

/** ISO-8601 week number of a day key. */
export function isoWeek(key: string): number {
  const date = keyDate(key);
  const weekday = (date.getUTCDay() + 6) % 7; // Monday = 0
  date.setUTCDate(date.getUTCDate() - weekday + 3); // Thursday of this week
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  return 1 + Math.round((date.getTime() - firstThursday.getTime()) / (7 * DAY_MS) - 3 / 7 + ((firstThursday.getUTCDay() + 6) % 7) / 7);
}

/** e.g. "Week 50 · Dec 11 – 17" or "Week 1 · Dec 29 – Jan 4". */
export function weekLabel(days: string[]): string {
  const first = days[0];
  const last = days[days.length - 1];
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  const end = sameMonth ? dayOfMonth(last) : `${monthShort(last)} ${dayOfMonth(last)}`;
  return `Week ${isoWeek(first)} · ${monthShort(first)} ${dayOfMonth(first)} – ${end}`;
}

/** "07:00" in the zone. */
export function timeOfDay(date: Date, timeZone = GYM_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(date);
}

/** "Mon, Dec 15" in the zone. */
export function longDay(date: Date, timeZone = GYM_TIME_ZONE): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone }).format(date);
}

export function durationMinutes(startsAt: Date, endsAt: Date): number {
  return Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000);
}
