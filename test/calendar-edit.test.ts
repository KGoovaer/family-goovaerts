import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { generateKeyPairSync } from "node:crypto";
import { Store } from "../src/db.ts";
import { createApp, integrationsFromEnv } from "../src/app.ts";

// Real GoogleCalendar against an in-memory stand-in for the Google Calendar API (events per calendar).
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const env = {
  AGENT_TOKEN: "agent-secret",
  GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "sa@p.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
  GOOGLE_CALENDARS: "papa@x|Papa|#111111;kid1@group|Jutta|#222222",
} as NodeJS.ProcessEnv;

type GEvent = { id: string; summary?: string; location?: string; start: any; end: any };
const store: Record<string, Record<string, GEvent>> = {};
const calls: string[] = [];
let server: Server;
let base: string;
const realFetch = globalThis.fetch;

before(async () => {
  server = createServer(createApp(new Store(":memory:"), integrationsFromEnv(env), env));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith(base)) return realFetch(url, init);
    if (u.includes("oauth2")) return Response.json({ access_token: "tok", expires_in: 3600 });
    const m = u.match(/\/calendars\/([^/]+)\/events(?:\/([^/?]+))?/)!;
    const cal = decodeURIComponent(m[1]);
    const id = m[2] && decodeURIComponent(m[2]);
    const method = init?.method ?? "GET";
    calls.push(`${method} ${cal} ${id ?? ""}`.trim());
    const events = (store[cal] ??= {});
    if (method === "POST") {
      const b = JSON.parse(String(init!.body));
      const e = { id: `e${Object.keys(events).length + 1}`, ...b };
      events[e.id] = e;
      return Response.json(e);
    }
    if (!id) return Response.json({ items: Object.values(events) });
    const e = events[id];
    if (!e) return new Response('{"error":{"code":404}}', { status: 404 });
    if (method === "DELETE") { delete events[id]; return new Response(null, { status: 204 }); }
    if (method === "PATCH") {
      const b = JSON.parse(String(init!.body));
      for (const [k, v] of Object.entries(b)) {
        if (v && typeof v === "object") e[k as "start"] = Object.fromEntries(Object.entries({ ...e[k as "start"], ...v }).filter(([, x]) => x !== null));
        else e[k as "summary"] = v as string;
      }
      return Response.json(e);
    }
    return Response.json(e);
  }) as typeof fetch;
});
after(() => { globalThis.fetch = realFetch; server.close(); });

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer agent-secret" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const add = async (b: object) => (await call("POST", "/api/calendar/events", { date: "2026-12-13", ...b })).body;

test("an all-day item can get a time, a title and another day, keeping what isn't changed", async () => {
  const ev = await add({ title: "Dr. Sauer bellen", calendar: "Jutta" });
  assert.equal(ev.allDay, true);

  const timed = await call("PATCH", `/api/calendar/events/${ev.id}`, { time: "10:30", durationMin: 15 });
  assert.equal(timed.status, 200);
  assert.deepEqual([timed.body.allDay, timed.body.start, timed.body.end, timed.body.title, timed.body.calendar], [false, "2026-12-13T10:30:00", "2026-12-13T10:45:00", "Dr. Sauer bellen", "Jutta"]);

  const moved = await call("PATCH", `/api/calendar/events/${ev.id}`, { date: "2027-02-20", title: "Dr. Sauer" });
  assert.deepEqual([moved.body.start, moved.body.end, moved.body.title], ["2027-02-20T10:30:00", "2027-02-20T10:45:00", "Dr. Sauer"]);

  const allDay = await call("PATCH", `/api/calendar/events/${ev.id}`, { time: "" });
  assert.deepEqual([allDay.body.allDay, allDay.body.start, allDay.body.end], [true, "2027-02-20", "2027-02-21"]);
});

test("the calendar is found from the id when not given; naming the wrong one is a 404", async () => {
  const papa = await add({ title: "K3", calendar: "Papa", time: "13:00", durationMin: 120 });
  calls.length = 0;
  assert.equal((await call("PATCH", `/api/calendar/events/${papa.id}`, { title: "K3 en Mega Mindy musical" })).body.calendar, "Papa");
  assert.equal(calls[0], "GET papa@x e1"); // searched in order, found on the first

  const jutta = await add({ title: "Iets", calendar: "Jutta" });
  assert.equal((await call("PATCH", `/api/calendar/events/${jutta.id}`, { title: "x", calendar: "Papa" })).status, 404, "ids are per calendar");
  assert.equal((await call("PATCH", `/api/calendar/events/${jutta.id}`, { title: "x", calendar: "Gezin" })).status, 400);
});

test("delete removes it and says what was removed; deleting twice is a 404", async () => {
  const ev = await add({ title: "Per ongeluk", calendar: "Jutta", time: "13:00" });
  const del = await call("DELETE", `/api/calendar/events/${ev.id}?calendar=Jutta`);
  assert.equal(del.status, 200);
  assert.equal(del.body.deleted.title, "Per ongeluk");
  assert.equal((await call("DELETE", `/api/calendar/events/${ev.id}?calendar=Jutta`)).status, 404);
  assert.equal((await call("DELETE", "/api/calendar/events/bestaatniet")).status, 404);
});

test("bad edits are a 400 and change nothing", async () => {
  const ev = await add({ title: "Blijft", calendar: "Papa" });
  calls.length = 0;
  for (const b of [{}, { date: "morgen" }, { time: "half twee" }, { durationMin: 0 }, { title: " " }]) {
    assert.equal((await call("PATCH", `/api/calendar/events/${ev.id}`, b)).status, 400, JSON.stringify(b));
  }
  assert.ok(!calls.some((c) => c.startsWith("PATCH")));
});

test("editing needs parent rights", async () => {
  const res = await fetch(`${base}/api/calendar/events/e1`, { method: "DELETE" });
  assert.equal(res.status, 401);
});
