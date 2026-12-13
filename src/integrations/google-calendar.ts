// Google Calendar via a service account (no OAuth dance, no refresh tokens): share each family calendar
// with the service account's e-mail ("Make changes to events" to allow adding from the wall / Hermes).
//
// GOOGLE_SERVICE_ACCOUNT_JSON  the key file contents, or a path to it
// GOOGLE_CALENDARS             "calendarId|Label|#color|emoji;calendarId2|Label2|#color2"  (first one receives new events;
//                              the emoji is optional: the wall shows it instead of the initial, so two names starting with a J stay apart)

import { createSign } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { addDays, TZ } from "../dates.ts";

export type CalendarDef = { id: string; label: string; color: string; emoji?: string };
export type CalEvent = {
  id: string; calendar: string; title: string; color: string;
  start: string; end: string; allDay: boolean; location: string; recurring: boolean;
};

/** How a new event repeats. `repeat` is a preset; `rrule` (RFC 5545, e.g. "FREQ=WEEKLY;BYDAY=MO,WE") wins over it. */
export type Repeat = { repeat?: string; rrule?: string; until?: string; count?: number };

export const REPEATS: Record<string, string> = {
  daily: "FREQ=DAILY",
  weekdays: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  weekly: "FREQ=WEEKLY",
  biweekly: "FREQ=WEEKLY;INTERVAL=2",
  monthly: "FREQ=MONTHLY",
  yearly: "FREQ=YEARLY",
};

const RRULE = /^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;(INTERVAL|BYDAY|BYMONTHDAY|BYMONTH|BYSETPOS|WKST)=[A-Z0-9,+-]+)*$/;

/** The `RRULE:` line for Google, null for a one-off event. Throws a readable error on bad input. */
export function recurrenceRule(r: Repeat, start: { date: string; time?: string | null }): string | null {
  const preset = r.repeat?.trim().toLowerCase();
  let rule = r.rrule?.trim().toUpperCase().replace(/^RRULE:/, "") || (preset && preset !== "none" ? REPEATS[preset] : "");
  if (preset && preset !== "none" && !r.rrule && !rule) throw new Error(`Unknown repeat "${r.repeat}"; use one of: ${Object.keys(REPEATS).join(", ")}`);
  if (!rule) return null;
  if (!RRULE.test(rule) || /;(COUNT|UNTIL)=/.test(rule)) throw new Error(`Invalid rrule "${r.rrule}"; e.g. FREQ=WEEKLY;BYDAY=MO,WE (put the end in until/count)`);
  if (r.until) {
    if (r.until < start.date) throw new Error("until is before the first date");
    // All-day: a plain date. Timed: RFC 5545 wants UTC, so the end of that local day.
    rule += start.time ? `;UNTIL=${endOfLocalDayUtc(r.until)}` : `;UNTIL=${r.until.replaceAll("-", "")}`;
  } else if (r.count) {
    rule += `;COUNT=${r.count}`;
  }
  return `RRULE:${rule}`;
}

/** 23:59:59 local time in TZ on `date`, as an RFC 5545 UTC stamp (20270630T215959Z). */
export function endOfLocalDayUtc(date: string): string {
  const guess = new Date(`${date}T23:59:59Z`);
  const off = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" }).formatToParts(guess).find((p) => p.type === "timeZoneName")!.value;
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(off);
  const mins = m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
  return new Date(guess.getTime() - mins * 60_000).toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
}

type ServiceAccount = { client_email: string; private_key: string };

/** Accepts a bare calendar ID or a Google Calendar embed/share URL (`?src=` or `?cid=`). */
export function calendarId(v: string): string {
  if (!/^https?:\/\//i.test(v)) return v;
  const q = new URL(v).searchParams;
  return q.get("src") ?? q.get("cid") ?? v;
}

export function parseCalendars(v: string | undefined): CalendarDef[] {
  return (v ?? "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [raw, label, color, emoji] = s.split("|").map((x) => x.trim());
      const id = calendarId(raw);
      const def: CalendarDef = { id, label: label || id.split("@")[0], color: /^#[0-9a-f]{6}$/i.test(color ?? "") ? color : "#4f8a8b" };
      if (emoji && emoji.length <= 16 && /\p{Extended_Pictographic}/u.test(emoji)) def.emoji = emoji;
      return def;
    });
}

/** Key as JSON, base64-encoded JSON (survives `helm --set`), or a file path. Errors never echo the value. */
export function loadServiceAccount(env: NodeJS.ProcessEnv): ServiceAccount | null {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  let json: string;
  if (raw.startsWith("{")) json = raw;
  else if (/^[A-Za-z0-9+/=\s]+$/.test(raw) && Buffer.from(raw, "base64").toString("utf8").trimStart().startsWith("{")) json = Buffer.from(raw, "base64").toString("utf8");
  else if (raw.length < 500 && !raw.includes("\n") && existsSync(raw)) json = readFileSync(raw, "utf8");
  else throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not JSON, base64 JSON or a file path");
  let sa: Partial<ServiceAccount>;
  try {
    sa = JSON.parse(json);
  } catch {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON");
  }
  if (!sa.client_email || !sa.private_key) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON lacks client_email/private_key");
  return sa as ServiceAccount;
}

/** The event isn't on any of the calendars (anymore). */
export class NotFound extends Error {}

const b64url = (v: string | Buffer) => Buffer.from(v).toString("base64url");

export class GoogleCalendar {
  calendars: CalendarDef[];
  private sa: ServiceAccount | null;
  private token: { value: string; exp: number } | null = null;
  private pendingToken: Promise<string> | null = null;

  constructor(env = process.env) {
    this.calendars = parseCalendars(env.GOOGLE_CALENDARS);
    this.sa = this.calendars.length ? loadServiceAccount(env) : null;
  }

  get enabled(): boolean {
    return Boolean(this.sa && this.calendars.length);
  }

  private accessToken(): Promise<string> {
    if (this.token && this.token.exp > Date.now() + 60_000) return Promise.resolve(this.token.value);
    this.pendingToken ??= this.fetchToken().finally(() => (this.pendingToken = null));
    return this.pendingToken;
  }

  private async fetchToken(): Promise<string> {
    const sa = this.sa!;
    const iat = Math.floor(Date.now() / 1000);
    const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = b64url(
      JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/calendar.events", aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 }),
    );
    const signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(sa.private_key);
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${header}.${claims}.${b64url(signature)}` }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Google token: HTTP ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: body.access_token, exp: Date.now() + body.expires_in * 1000 };
    return body.access_token;
  }

  private async api(path: string, init: RequestInit = {}): Promise<unknown> {
    const res = await fetch(`https://www.googleapis.com/calendar/v3${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${await this.accessToken()}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Google Calendar ${path.split("?")[0]}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    const text = await res.text(); // DELETE answers 204 with no body
    return text ? JSON.parse(text) : null;
  }

  /** Events from `from` (inclusive) for `days` days, recurring events expanded, sorted by start. */
  async events(from: string, days: number): Promise<CalEvent[]> {
    const timeMin = new Date(from + "T00:00:00Z");
    timeMin.setUTCHours(timeMin.getUTCHours() - 14); // cover the TZ offset; filtered below by local date
    const timeMax = new Date(addDays(from, days) + "T14:00:00Z");
    const lists = await Promise.all(
      this.calendars.map(async (cal) => {
        const q = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "250", timeZone: TZ });
        const body = (await this.api(`/calendars/${encodeURIComponent(cal.id)}/events?${q}`)) as { items?: GoogleEvent[] };
        return (body.items ?? []).filter((e) => e.status !== "cancelled").map((e) => toEvent(e, cal));
      }),
    );
    return lists.flat().sort((a, b) => a.start.localeCompare(b.start));
  }

  /** Calendar by label (case-insensitive) or ID; no name = the first one. Unknown name = undefined, never a silent default. */
  pick(name?: string): CalendarDef | undefined {
    const n = name?.trim().toLowerCase();
    if (!n) return this.calendars[0];
    return this.calendars.find((c) => c.id.toLowerCase() === n || c.label.toLowerCase() === n);
  }

  async addEvent(input: { title: string; date: string; time?: string | null; durationMin?: number; calendar?: string } & Repeat): Promise<CalEvent> {
    const cal = this.pick(input.calendar);
    if (!cal) throw new Error(`Unknown calendar: ${input.calendar}`);
    const body: Record<string, unknown> = { summary: input.title };
    const rule = recurrenceRule(input, input);
    if (rule) body.recurrence = [rule];
    if (input.time) {
      const start = `${input.date}T${input.time}:00`;
      const end = new Date(Date.parse(`${input.date}T${input.time}:00Z`) + (input.durationMin ?? 60) * 60_000).toISOString().slice(0, 19);
      body.start = { dateTime: start, timeZone: TZ };
      body.end = { dateTime: end, timeZone: TZ };
    } else {
      body.start = { date: input.date };
      body.end = { date: addDays(input.date, 1) };
    }
    const e = (await this.api(`/calendars/${encodeURIComponent(cal.id)}/events`, { method: "POST", body: JSON.stringify(body) })) as GoogleEvent;
    return toEvent(e, cal);
  }

  /** Finds the calendar an event lives in: the named one, else the first that knows the id (event ids are per calendar). */
  private async locate(id: string, calendar?: string): Promise<{ cal: CalendarDef; event: GoogleEvent }> {
    const candidates = calendar ? [this.pick(calendar)].filter((c): c is CalendarDef => Boolean(c)) : this.calendars;
    if (calendar && !candidates.length) throw new Error(`Unknown calendar: ${calendar}`);
    for (const cal of candidates) {
      try {
        const event = (await this.api(`/calendars/${encodeURIComponent(cal.id)}/events/${encodeURIComponent(id)}`)) as GoogleEvent;
        if (event.status !== "cancelled") return { cal, event };
      } catch (e) {
        if (!/HTTP 404/.test((e as Error).message)) throw e;
      }
    }
    throw new NotFound(`Afspraak ${id} niet gevonden${calendar ? ` in ${calendar}` : ""}`);
  }

  async deleteEvent(input: { id: string; calendar?: string }): Promise<CalEvent> {
    const { cal, event } = await this.locate(input.id, input.calendar);
    await this.api(`/calendars/${encodeURIComponent(cal.id)}/events/${encodeURIComponent(input.id)}`, { method: "DELETE" });
    return toEvent(event, cal);
  }

  /** Changes what is given and keeps the rest. `time: null` makes it an all-day event, `time: "HH:MM"` a timed one. */
  async updateEvent(input: { id: string; calendar?: string; title?: string; location?: string; date?: string; time?: string | null; durationMin?: number }): Promise<CalEvent> {
    const { cal, event } = await this.locate(input.id, input.calendar);
    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) patch.summary = input.title;
    if (input.location !== undefined) patch.location = input.location;

    const wasAllDay = Boolean(event.start.date);
    if (input.date !== undefined || input.time !== undefined || (input.durationMin !== undefined && !wasAllDay)) {
      const date = input.date ?? (event.start.date ?? event.start.dateTime!.slice(0, 10));
      const time = input.time === undefined ? (wasAllDay ? null : event.start.dateTime!.slice(11, 16)) : input.time;
      if (time) {
        const was = wasAllDay ? 60 : Math.round((Date.parse(event.end.dateTime!) - Date.parse(event.start.dateTime!)) / 60_000);
        const end = new Date(Date.parse(`${date}T${time}:00Z`) + (input.durationMin ?? was) * 60_000).toISOString().slice(0, 19);
        patch.start = { dateTime: `${date}T${time}:00`, timeZone: TZ, date: null };
        patch.end = { dateTime: end, timeZone: TZ, date: null };
      } else {
        const span = wasAllDay ? Math.max(1, Math.round((Date.parse(event.end.date!) - Date.parse(event.start.date!)) / 86_400_000)) : 1;
        patch.start = { date, dateTime: null, timeZone: null };
        patch.end = { date: addDays(date, span), dateTime: null, timeZone: null };
      }
    }
    if (!Object.keys(patch).length) throw new Error("Niets om te wijzigen");
    const e = (await this.api(`/calendars/${encodeURIComponent(cal.id)}/events/${encodeURIComponent(input.id)}`, { method: "PATCH", body: JSON.stringify(patch) })) as GoogleEvent;
    return toEvent(e, cal);
  }
}

type GoogleEvent = {
  id: string; status?: string; summary?: string; location?: string; recurringEventId?: string; recurrence?: string[];
  start: { date?: string; dateTime?: string }; end: { date?: string; dateTime?: string };
};

/** Timed events keep their offset (e.g. 2026-12-01T18:00:00+01:00); all-day events are plain dates (end exclusive). */
export function toEvent(e: GoogleEvent, cal: CalendarDef): CalEvent {
  const allDay = Boolean(e.start.date);
  return {
    id: e.id,
    calendar: cal.label,
    color: cal.color,
    title: e.summary || "(geen titel)",
    start: (e.start.dateTime ?? e.start.date)!,
    end: (e.end.dateTime ?? e.end.date)!,
    allDay,
    location: e.location ?? "",
    recurring: Boolean(e.recurringEventId || e.recurrence?.length),
  };
}

export function demoEvents(from: string): CalEvent[] {
  const ev = (d: number, title: string, time: string | null, calendar: string, color: string, mins = 60): CalEvent => {
    const date = addDays(from, d);
    if (!time) return { id: `demo-${d}-${title}`, calendar, color, title, start: date, end: addDays(date, 1), allDay: true, location: "", recurring: false };
    const [h, m] = time.split(":").map(Number);
    const endMin = h * 60 + m + mins;
    const end = `${String(Math.floor(endMin / 60)).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}`;
    return { id: `demo-${d}-${title}`, calendar, color, title, start: `${date}T${time}:00`, end: `${date}T${end}:00`, allDay: false, location: "", recurring: false };
  };
  return [
    ev(0, "Zwemles", "16:30", "Kinderen", "#e8892b"),
    ev(0, "Tandarts", "09:15", "Mama", "#c8507a", 30),
    ev(1, "Basketbaltraining", "18:00", "Kinderen", "#e8892b", 90),
    ev(2, "Oma & opa op bezoek", null, "Gezin", "#4f8a8b"),
    ev(3, "Teamoverleg laat", "19:00", "Papa", "#3d6fb6"),
    ev(4, "Turnen", "13:30", "Kinderen", "#e8892b"),
    ev(5, "Verjaardagsfeestje Lotte", "14:00", "Kinderen", "#e8892b", 180),
    ev(6, "Brunch", "10:30", "Gezin", "#4f8a8b", 120),
  ].sort((a, b) => a.start.localeCompare(b.start));
}
