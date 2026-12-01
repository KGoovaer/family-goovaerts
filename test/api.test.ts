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
  for (const path of ["/api/calendar", "/api/weather", "/api/bins", "/api/meals", "/api/home"]) {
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
