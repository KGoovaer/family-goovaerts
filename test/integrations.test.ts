import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { calendarId, parseCalendars, toEvent, GoogleCalendar } from "../src/integrations/google-calendar.ts";
import { parseCollections } from "../src/integrations/recycle.ts";
import { wmoToCondition } from "../src/integrations/weather.ts";
import { parseEntities } from "../src/integrations/home-assistant.ts";
import { Immich } from "../src/integrations/immich.ts";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

test("calendar config: id|label|color; separated by ;", () => {
  assert.deepEqual(parseCalendars("a@gmail.com|Papa|#3d6fb6; fam@group.calendar.google.com|Gezin"), [
    { id: "a@gmail.com", label: "Papa", color: "#3d6fb6" },
    { id: "fam@group.calendar.google.com", label: "Gezin", color: "#4f8a8b" },
  ]);
});

test("calendar config: optional emoji (4th field) tells two people with the same initial apart", () => {
  assert.deepEqual(parseCalendars("a@gmail.com|Jutta|#e0822c|🦊;b@gmail.com|Jenno|#3a9d6a|🐢;c@gmail.com|Papa|#3d6fb6|x"), [
    { id: "a@gmail.com", label: "Jutta", color: "#e0822c", emoji: "🦊" },
    { id: "b@gmail.com", label: "Jenno", color: "#3a9d6a", emoji: "🐢" },
    { id: "c@gmail.com", label: "Papa", color: "#3d6fb6" }, // not an emoji → ignored
  ]);
});

test("google events map timed and all-day", () => {
  const cal = { id: "x", label: "Gezin", color: "#123456" };
  assert.equal(toEvent({ id: "1", start: { date: "2026-12-01" }, end: { date: "2026-12-02" } }, cal).allDay, true);
  const t = toEvent({ id: "2", summary: "Zwemmen", start: { dateTime: "2026-12-01T16:30:00+01:00" }, end: { dateTime: "2026-12-01T17:30:00+01:00" } }, cal);
  assert.deepEqual([t.title, t.allDay, t.start], ["Zwemmen", false, "2026-12-01T16:30:00+01:00"]);
});

test("google calendar signs a service-account JWT and lists events from every calendar", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sa = JSON.stringify({ client_email: "sa@p.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
  const cal = new GoogleCalendar({ GOOGLE_SERVICE_ACCOUNT_JSON: sa, GOOGLE_CALENDARS: "a|A|#111111;b|B|#222222" });
  const calls: string[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push(String(url));
    if (String(url).includes("oauth2")) {
      const assertion = new URLSearchParams(String(init!.body)).get("assertion")!;
      assert.equal(assertion.split(".").length, 3);
      return Response.json({ access_token: "tok", expires_in: 3600 });
    }
    const which = String(url).includes("/calendars/a/") ? "A" : "B";
    return Response.json({ items: [{ id: which, summary: which, start: { dateTime: which === "A" ? "2026-12-01T18:00:00+01:00" : "2026-12-01T08:00:00+01:00" }, end: { dateTime: "2026-12-01T19:00:00+01:00" } }, { id: "c", status: "cancelled", start: { date: "2026-12-01" }, end: { date: "2026-12-02" } }] });
  }) as typeof fetch;
  try {
    const events = await cal.events("2026-12-01", 7);
    assert.deepEqual(events.map((e) => e.title), ["B", "A"]);
    assert.equal(calls.filter((c) => c.includes("oauth2")).length, 1, "token reused");
  } finally {
    globalThis.fetch = orig;
  }
});

test("recycle collections: Dutch names, replaced pickups and events skipped", () => {
  const items = [
    { type: "collection", timestamp: "2026-12-03T00:00:00.000Z", fraction: { name: { nl: "GFT", en: "Organic" }, color: "#5a9e3a" } },
    { type: "collection", timestamp: "2026-12-02T00:00:00.000Z", fraction: { name: { nl: "PMD" }, color: "#2f6fc4" } },
    { type: "collection", timestamp: "2026-12-04T00:00:00.000Z", fraction: { name: { nl: "Rest" } }, exception: { replacedBy: {} } },
    { type: "event", timestamp: "2026-12-05T00:00:00.000Z", event: { title: { nl: "Containerpark dicht" } } },
  ];
  assert.deepEqual(parseCollections(items), [
    { date: "2026-12-02", name: "PMD", color: "#2f6fc4" },
    { date: "2026-12-03", name: "GFT", color: "#5a9e3a" },
  ]);
});

test("WMO codes map to HA conditions", () => {
  assert.equal(wmoToCondition(0), "sunny");
  assert.equal(wmoToCondition(0, false), "clear-night");
  assert.equal(wmoToCondition(61), "rainy");
  assert.equal(wmoToCondition(73), "snowy");
});

test("HA entity list with optional labels; junk dropped", () => {
  assert.deepEqual(parseEntities("light.keuken=Keuken, scene.film , bad entry"), [
    { id: "light.keuken", label: "Keuken" },
    { id: "scene.film", label: null },
  ]);
});

test("HA without HA_ENTITIES lists lights/scenes (no doors, no covers) and only toggles those", async () => {
  const { HomeAssistant } = await import("../src/integrations/home-assistant.ts");
  const ha = new HomeAssistant("http://ha", "t", undefined);
  const states = [
    { entity_id: "switch.boiler", state: "on", attributes: {} },
    { entity_id: "scene.film", state: "scening", attributes: { friendly_name: "Film" } },
    { entity_id: "light.keuken", state: "on", attributes: { friendly_name: "Keuken" } },
    { entity_id: "light.dead", state: "unavailable", attributes: {} },
    { entity_id: "weather.home", state: "rainy", attributes: {} },
    { entity_id: "cover.garagedoor_controller", state: "closed", attributes: { friendly_name: "Garagedoor controller" } },
    { entity_id: "cover.x", state: "closed", attributes: { device_class: "gate" } },
    { entity_id: "light.relay_1", state: "off", attributes: { friendly_name: "Garagedoor controller" } },
    { entity_id: "cover.sunroof", state: "closed", attributes: {} },
  ];
  const posted: string[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    if (String(url).endsWith("/api/states")) return Response.json(states);
    posted.push(String(url));
    return Response.json([]);
  }) as typeof fetch;
  try {
    assert.deepEqual((await ha.devices()).map((d) => d.id), ["light.keuken", "scene.film"]);
    assert.equal(await ha.weatherEntity(), "weather.home");
    await ha.toggle("light.keuken");
    await assert.rejects(ha.toggle("switch.boiler"), /not on the wall list/);
    assert.deepEqual(posted, ["http://ha/api/services/light/toggle"]);
  } finally {
    globalThis.fetch = orig;
  }
});

test("HA_EXTRA_ENTITIES adds switches after the automatic list and makes them toggleable", async () => {
  const { HomeAssistant } = await import("../src/integrations/home-assistant.ts");
  const ha = new HomeAssistant("http://ha", "t", undefined, undefined, undefined, "switch.kerstboom=Kerstboom, light.keuken");
  const states = [
    { entity_id: "switch.kerstboom", state: "on", attributes: { friendly_name: "Kerstboom lichtjes" } },
    { entity_id: "switch.boiler", state: "on", attributes: {} },
    { entity_id: "light.keuken", state: "off", attributes: { friendly_name: "Keuken" } },
  ];
  const posted: string[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string) => {
    if (String(url).endsWith("/api/states")) return Response.json(states);
    posted.push(String(url));
    return Response.json([]);
  }) as typeof fetch;
  try {
    const devs = await ha.devices();
    assert.deepEqual(devs.map((d) => [d.id, d.name, d.on]), [["light.keuken", "Keuken", false], ["switch.kerstboom", "Kerstboom", true]]);
    await ha.toggle("switch.kerstboom");
    await assert.rejects(ha.toggle("switch.boiler"), /not on the wall list/);
    assert.deepEqual(posted, ["http://ha/api/services/switch/toggle"]);
  } finally {
    globalThis.fetch = orig;
  }
});

test("service account: JSON, base64 JSON; bad values fail without echoing them", async () => {
  const { loadServiceAccount } = await import("../src/integrations/google-calendar.ts");
  const sa = { client_email: "a@b", private_key: "SECRET-KEY-MATERIAL" };
  assert.equal(loadServiceAccount({ GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa) })!.client_email, "a@b");
  assert.equal(loadServiceAccount({ GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(JSON.stringify(sa)).toString("base64") })!.client_email, "a@b");
  const mangled = '["type":"service_account" "private_key":"SECRET-KEY-MATERIAL"]';
  assert.throws(() => loadServiceAccount({ GOOGLE_SERVICE_ACCOUNT_JSON: mangled }), (e: Error) => !e.message.includes("SECRET"));
});

test("a broken integration config doesn't stop the app", async () => {
  const { integrationsFromEnv } = await import("../src/app.ts");
  const integ = integrationsFromEnv({ GOOGLE_CALENDARS: "x|X", GOOGLE_SERVICE_ACCOUNT_JSON: "[not json" });
  assert.equal(integ.calendar, null);
});

test("calendar ID from embed URL", () => {
  assert.equal(calendarId("https://calendar.google.com/calendar/embed?src=me%40gmail.com&ctz=Europe%2FBrussels"), "me@gmail.com");
  assert.equal(calendarId("fam@group.calendar.google.com"), "fam@group.calendar.google.com");
});

test("on this day asks Immich for a plain date (v3 rejects a timestamp)", async () => {
  const server = createServer((req, res) => {
    const forParam = new URL(req.url!, "http://x").searchParams.get("for") ?? "";
    res.setHeader("Content-Type", "application/json");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(forParam)) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ message: "Validation failed" }));
    }
    res.end(JSON.stringify([{ type: "on_this_day", data: { year: 2022 }, assets: [{ id: "a1", type: "IMAGE", localDateTime: "2022-12-02T10:00:00" }] }]));
  });
  await new Promise<void>((r) => server.listen(0, r));
  try {
    const im = new Immich(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, "key", null);
    assert.deepEqual(await im.onThisDay("2026-12-02"), [{ id: "a1", date: "2022-12-02", yearsAgo: 4 }]);
  } finally {
    server.close();
  }
});

test("with an album, on this day and random photos come only from that album", async () => {
  const bodies: Record<string, any[]> = {};
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const path = new URL(req.url!, "http://x").pathname;
      (bodies[path] ??= []).push(raw ? JSON.parse(raw) : null);
      res.setHeader("Content-Type", "application/json");
      if (path === "/api/search/metadata") {
        const page = JSON.parse(raw).page;
        const items =
          page === 1
            ? [{ id: "a1", localDateTime: "2022-12-02T10:00:00.000Z" }, { id: "a2", localDateTime: "2023-05-01T10:00:00.000Z" }]
            : [{ id: "a3", localDateTime: "2025-12-02T08:00:00.000Z" }, { id: "a4", localDateTime: "2026-12-02T08:00:00.000Z" }];
        return res.end(JSON.stringify({ assets: { items, nextPage: page === 1 ? "2" : null } }));
      }
      if (path === "/api/search/random") return res.end(JSON.stringify([{ id: "a2", localDateTime: "2023-05-01T10:00:00.000Z" }]));
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  try {
    const im = new Immich(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, "key", "album-1");
    assert.deepEqual(await im.onThisDay("2026-12-02"), [
      { id: "a3", date: "2025-12-02", yearsAgo: 1 },
      { id: "a1", date: "2022-12-02", yearsAgo: 4 },
    ]);
    assert.deepEqual(await im.random(5), [{ id: "a2", date: "2023-05-01", yearsAgo: null }]);
    assert.equal(bodies["/api/memories"], undefined);
    assert.deepEqual(bodies["/api/search/metadata"]![0].albumIds, ["album-1"]);
    assert.deepEqual(bodies["/api/search/random"]![0].albumIds, ["album-1"]);
  } finally {
    server.close();
  }
});
