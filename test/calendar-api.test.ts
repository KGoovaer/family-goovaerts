import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { generateKeyPairSync } from "node:crypto";
import { Store } from "../src/db.ts";
import { createApp, integrationsFromEnv } from "../src/app.ts";

// Real GoogleCalendar against a stubbed Google API: records which calendar each new event is POSTed to.
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const env = {
  AGENT_TOKEN: "agent-secret",
  GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "sa@p.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }),
  GOOGLE_CALENDARS: "papa@x|Papa|#111111;kid1@group|Jutta|#222222;kid2@group|Jenno|#333333",
} as NodeJS.ProcessEnv;

let server: Server;
let base: string;
const posted: string[] = [];
const realFetch = globalThis.fetch;

before(async () => {
  server = createServer(createApp(new Store(":memory:"), integrationsFromEnv(env), env));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith(base)) return realFetch(url, init);
    if (u.includes("oauth2")) return Response.json({ access_token: "tok", expires_in: 3600 });
    if (init?.method === "POST") {
      posted.push(decodeURIComponent(u.split("/calendars/")[1].split("/")[0]));
      return Response.json({ id: "e1", summary: "x", start: { date: "2026-12-05" }, end: { date: "2026-12-06" } });
    }
    return Response.json({ items: [] });
  }) as typeof fetch;
});
after(() => {
  globalThis.fetch = realFetch;
  server.close();
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer agent-secret" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};

test("summary tells Hermes which calendars exist", async () => {
  const s = await call("GET", "/api/summary");
  assert.deepEqual(s.body.calendars, ["Papa", "Jutta", "Jenno"]);
});

test("new events go to the named calendar (case-insensitive), first one by default", async () => {
  posted.length = 0;
  assert.equal((await call("POST", "/api/calendar/events", { title: "Zwemles", date: "2026-12-05", calendar: "jutta" })).status, 201);
  assert.equal((await call("POST", "/api/calendar/events", { title: "Kapper", date: "2026-12-05" })).status, 201);
  assert.deepEqual(posted, ["kid1@group", "papa@x"]);
});

test("unknown calendar is rejected with the valid names instead of landing on the default", async () => {
  posted.length = 0;
  const r = await call("POST", "/api/calendar/events", { title: "Zwemles", date: "2026-12-05", calendar: "Gezin" });
  assert.equal(r.status, 400);
  assert.match(r.body.error, /Papa, Jutta, Jenno/);
  assert.deepEqual(posted, []);
});
