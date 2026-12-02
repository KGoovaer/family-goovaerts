import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Store } from "../src/db.ts";
import { createApp, integrationsFromEnv } from "../src/app.ts";

// Fake food-planner: records calls, serves two recipes.
const calls: string[] = [];
let planner: Server;
let app: Server;
let base: string;
const listen = (s: Server) => new Promise<string>((r) => s.listen(0, () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

before(async () => {
  planner = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    calls.push(`${req.method} ${req.url} ${raw}`);
    const json = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.url === "/api/recipes" && req.method === "GET")
      return json(200, [
        { id: 1, title: "Kip curry", course: "main", proteins: ["poultry"], childFriendly: true, totalMinutes: 25, planned: { count: 1, last: "2026-10-13", next: null }, tags: ["hellofresh"], ingredientNames: "kip, rijst" },
        { id: 2, title: "Chocomousse", course: "dessert", proteins: ["vegetarian"], tags: [], ingredientNames: "chocolade" },
        { id: 5, title: "HF bowl", course: "main", proteins: [], tags: [], sourceUrl: "https://www.hellofresh.be/recipes/bowl-abc", ingredientNames: "" },
        { id: 4, title: "Balletjes", course: "main", proteins: ["pork"], childFriendly: true, planned: null, tags: [], ingredientNames: "gehakt, rijst" },
      ]);
    if (req.url === "/api/import/url") return json(200, { title: "HF gerecht", ingredients: [], steps: [] });
    if (req.url === "/api/recipes" && req.method === "POST") return json(201, { id: 3, ...JSON.parse(raw) });
    json(200, { ok: true });
  });
  const env = { FOOD_PLANNER_URL: await listen(planner) } as NodeJS.ProcessEnv;
  app = createServer(createApp(new Store(":memory:"), integrationsFromEnv(env), env));
  base = await listen(app);
});
after(() => {
  app.close();
  planner.close();
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};

test("picker searches mains by ingredient and filter", async () => {
  assert.deepEqual((await call("GET", "/api/food/recipes?q=rijst&filters=kids")).body.map((r: any) => r.id), [4, 1]);
  assert.deepEqual((await call("GET", "/api/food/recipes?filters=hellofresh")).body.map((r: any) => r.id), [5, 1]);
  assert.deepEqual((await call("GET", "/api/food/recipes?filters=dessert")).body.map((r: any) => r.id), [2]);
});

test("plan and shopping calls are forwarded; other planner routes are not", async () => {
  assert.equal((await call("POST", "/api/food/plan", { date: "2026-12-03", recipeId: 1 })).status, 200);
  assert.ok(calls.includes('POST /api/plan {"date":"2026-12-03","recipeId":1}'));
  assert.equal((await call("PUT", "/api/food/shopping/check", { key: "kip", checked: true })).status, 200);
  assert.equal((await call("GET", "/api/food/hellofresh/box")).status, 200);
  assert.equal((await call("POST", "/api/food/hellofresh/finish", { link: "x" })).status, 404);
  assert.equal((await call("PUT", "/api/food/settings", {})).status, 404);
  assert.equal((await call("DELETE", "/api/food/recipes/1")).status, 404);
});

test("importing a link scrapes it and saves the recipe", async () => {
  const r = await call("POST", "/api/food/import", { url: "https://www.hellofresh.be/recipes/x" });
  assert.equal(r.status, 201);
  assert.equal(r.body.title, "HF gerecht");
});
