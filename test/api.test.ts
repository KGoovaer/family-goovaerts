import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Store } from "../src/db.ts";
import { createApp, integrationsFromEnv } from "../src/app.ts";

let server: Server;
let base: string;
const env = { PARENT_PIN: "4321", AGENT_TOKEN: "agent-secret" } as NodeJS.ProcessEnv;

before(async () => {
  server = createServer(createApp(new Store(":memory:"), integrationsFromEnv(env), env));
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text() };
};

test("board shows the family; integrations fall back to demo data", async () => {
  const board = await call("GET", "/api/board");
  assert.equal(board.status, 200);
  assert.equal(board.body.people.length, 4);
  for (const path of ["/api/calendar", "/api/weather", "/api/bins", "/api/meals", "/api/home", "/api/map", "/api/music"]) {
    const r = await call("GET", path);
    assert.equal(r.status, 200, path);
    assert.equal(r.body.demo, true, path);
    assert.ok(r.body.data, path);
  }
});

test("kid ticks a chore, points show up on the board", async () => {
  const { body } = await call("GET", "/api/board");
  const kid = body.people.find((p: any) => p.role === "child");
  const chore = kid.chores[0];
  assert.equal((await call("POST", `/api/chores/${chore.id}/done`, { memberId: kid.id })).status, 200);
  const after = (await call("GET", "/api/board")).body.people.find((p: any) => p.id === kid.id);
  assert.equal(after.points, kid.points + chore.points);
  assert.equal(after.chores[0].done, true);
});

test("admin needs the parent PIN or the agent token", async () => {
  assert.equal((await call("GET", "/api/admin/chores")).status, 401);
  assert.equal((await call("GET", "/api/admin/chores", undefined, { "x-parent-pin": "4321" })).status, 200);
  assert.equal((await call("GET", "/api/admin/nope", undefined, { "x-parent-pin": "4321" })).status, 404);
  const created = await call("POST", "/api/admin/countdowns", { title: "Kerstmis", date: "2026-12-25" }, { authorization: "Bearer agent-secret" });
  assert.equal(created.status, 201);
  const brief = await call("POST", "/api/brief", { text: "Goeiemorgen! Vandaag zwemles om 16u30." }, { authorization: "Bearer agent-secret" });
  assert.equal(brief.status, 201);
  assert.match((await call("GET", "/api/board")).body.brief.text, /zwemles/);
});

test("notes: a saved drawing can be changed and then counts as the newest", async () => {
  const png = "data:image/png;base64,iVBORw0KGgo=";
  const a = (await call("POST", "/api/notes", { kind: "drawing", image: png, color: "#ffd6e0", author: "Kind 1" })).body;
  await new Promise((r) => setTimeout(r, 5));
  const b = (await call("POST", "/api/notes", { text: "Melk op!" })).body;
  assert.equal((await call("GET", "/api/board")).body.notes[0].id, b.id);

  const edited = await call("PUT", `/api/notes/${a.id}`, { kind: "drawing", image: "data:image/png;base64,iVBORw0KGgoAAAA=", color: "#ffd6e0", author: "Kind 1", text: "met hartjes" });
  assert.equal(edited.status, 200);
  assert.equal(edited.body.id, a.id);
  assert.equal(edited.body.text, "met hartjes");
  assert.equal((await call("GET", "/api/board")).body.notes[0].id, a.id, "the edited note is hung up again, on top");

  assert.equal((await call("PUT", `/api/notes/${a.id}`, { kind: "drawing", image: "data:image/svg+xml;base64,AAAA" })).status, 400);
  assert.equal((await call("PUT", "/api/notes/99999", { text: "weg" })).status, 404);
});

test("notes: text and PNG drawings only", async () => {
  assert.equal((await call("POST", "/api/notes", { text: "Melk op!" })).status, 201);
  assert.equal((await call("POST", "/api/notes", { kind: "drawing", image: "data:image/svg+xml;base64,AAAA" })).status, 400);
  assert.equal((await call("POST", "/api/notes", { kind: "drawing", image: "data:image/png;base64,iVBORw0KGgo=" })).status, 201);
});

test("timers and summary for Hermes", async () => {
  assert.equal((await call("POST", "/api/timers", { label: "Pasta", minutes: 9 })).status, 201);
  assert.equal((await call("POST", "/api/timers", { seconds: 1 })).status, 400);
  const s = await call("GET", "/api/summary");
  assert.equal(s.status, 200);
  assert.ok(s.body.people.every((p: any) => Array.isArray(p.choresOpen)));
});

test("PIN lockout after repeated failures", async () => {
  for (let i = 0; i < 5; i++) await call("POST", "/api/auth/check", {}, { "x-parent-pin": "0000" });
  assert.equal((await call("POST", "/api/auth/check", {}, { "x-parent-pin": "4321" })).status, 429);
});

test("static index and SPA fallback", async () => {
  const r = await call("GET", "/admin");
  assert.equal(r.status, 200);
  assert.match(r.body, /<html/);
});

test("Naar AH: sends the planner's proposed products in one tap, skips lines without a product", async () => {
  const seen: { method: string; url: string; body?: any }[] = [];
  const planner = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    seen.push({ method: req.method!, url: req.url!, body: raw ? JSON.parse(raw) : undefined });
    res.setHeader("Content-Type", "application/json");
    if (req.method === "GET" && req.url!.startsWith("/api/ah/basket")) {
      return res.end(JSON.stringify({ lines: [
        { key: "kip", name: "Kipfilet", product: { id: 1, title: "AH Kipfilet" }, quantity: 4, candidates: [] },
        { key: "saffraan", name: "Saffraan", product: null, quantity: 0, candidates: [] },
      ] }));
    }
    if (req.method === "POST" && req.url === "/api/ah/basket") return res.end(JSON.stringify({ products: 1, packs: 4 }));
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "Not found" }));
  });
  await new Promise<void>((r) => planner.listen(0, r));
  const fenv = { ...env, FOOD_PLANNER_URL: `http://127.0.0.1:${(planner.address() as AddressInfo).port}` } as NodeJS.ProcessEnv;
  const wall = createServer(createApp(new Store(":memory:"), integrationsFromEnv(fenv), fenv));
  await new Promise<void>((r) => wall.listen(0, r));
  try {
    const res = await fetch(`http://127.0.0.1:${(wall.address() as AddressInfo).port}/api/food/shopping/ah`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ week: "2026-11-30" }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { sent: 1, skipped: 1 });
    assert.equal(seen[0].url, "/api/ah/basket?week=2026-11-30");
    assert.deepEqual(seen[1].body, { lines: [{ key: "kip", product: { id: 1, title: "AH Kipfilet" }, quantity: 4 }] });
  } finally {
    wall.close();
    planner.close();
  }
});

test("map toggles demo lights, rejects anything not on it", async () => {
  const before = (await call("GET", "/api/map")).body.data.rooms.find((r: any) => r.id === "keuken").lights[0];
  assert.equal((await call("POST", "/api/map/toggle", { id: before.id })).status, 200);
  const after = (await call("GET", "/api/map")).body.data.rooms.find((r: any) => r.id === "keuken").lights[0];
  assert.equal(after.on, !before.on);
  assert.equal((await call("POST", "/api/map/toggle", { id: "switch.boiler" })).status, 400);
});

test("lights out on the demo map: main floor only, upstairs and outside untouched", async () => {
  const lit = async (floor: string) => (await call("GET", "/api/map")).body.data.rooms.filter((r: any) => r.floor === floor).flatMap((r: any) => r.lights).filter((l: any) => l.on && !l.icon).length;
  const outside = async () => (await call("GET", "/api/map")).body.data.elsewhere.flatMap((r: any) => r.lights).filter((l: any) => l.on).length;
  const [up, out] = [await lit("verdieping"), await outside()];
  assert.ok((await lit("gelijkvloers")) > 0 && up > 0 && out > 0);
  assert.equal((await call("POST", "/api/map/lights-off")).status, 200);
  assert.equal(await lit("gelijkvloers"), 0);
  assert.equal(await lit("verdieping"), up);
  assert.equal(await outside(), out);
});

test("parent places a device on the map; dropping it outside makes it automatic again", async () => {
  const pin = { authorization: "Bearer agent-secret" }; // earlier tests trip the PIN rate limit
  const spot = { id: "light.living_staanlamp", x: 6.2, y: 7.15 };
  assert.ok([401, 429].includes((await call("PUT", "/api/map/spots", spot)).status));
  assert.equal((await call("PUT", "/api/map/spots", { ...spot, x: 9 }, pin)).status, 400);
  assert.equal((await call("PUT", "/api/map/spots", { ...spot, id: "../etc" }, pin)).status, 400);
  assert.equal((await call("PUT", "/api/map/spots", spot, pin)).status, 200);
  assert.deepEqual((await call("GET", "/api/map")).body.spots, { "light.living_staanlamp": [6.2, 7.15] });
  assert.equal((await call("PUT", "/api/map/spots", { id: spot.id, x: null, y: null }, pin)).status, 200);
  assert.deepEqual((await call("GET", "/api/map")).body.spots, {});
});
