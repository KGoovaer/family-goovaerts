import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Store } from "../src/db.ts";
import { createApp, integrationsFromEnv } from "../src/app.ts";
import { runState } from "../src/integrations/hermes.ts";

// Fake Hermes API server: runs complete on the second poll.
const runs = new Map<string, { input: string; history: unknown[]; polls: number }>();
let hermes: Server;
let app: Server;
let base: string;

const listen = (s: Server) => new Promise<string>((r) => s.listen(0, () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

before(async () => {
  hermes = createServer(async (req, res) => {
    if (req.headers.authorization !== "Bearer hermes-key") return void res.writeHead(401).end();
    if (req.method === "POST" && req.url === "/v1/runs") {
      let raw = "";
      for await (const c of req) raw += c;
      const body = JSON.parse(raw);
      const id = `run_${runs.size + 1}`;
      runs.set(id, { input: body.input, history: body.conversation_history, polls: 0 });
      res.writeHead(202, { "content-type": "application/json" }).end(JSON.stringify({ run_id: id, status: "started" }));
      return;
    }
    const run = runs.get(req.url!.split("/").pop()!);
    if (!run) return void res.writeHead(404).end("{}");
    run.polls++;
    const done = run.polls >= 2;
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: done ? "completed" : "running", output: done ? `antwoord op ${run.input}` : null }));
  });
  const hermesUrl = await listen(hermes);
  const env = { HERMES_URL: hermesUrl, HERMES_API_KEY: "hermes-key" } as NodeJS.ProcessEnv;
  app = createServer(createApp(new Store(":memory:"), integrationsFromEnv(env), env));
  base = await listen(app);
});
after(() => {
  app.close();
  hermes.close();
});

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const waitDone = async (id: number) => {
  for (let i = 0; i < 20; i++) {
    const a = (await call("GET", "/api/ask")).body.data.find((x: any) => x.id === id);
    if (a.status === "done") return a;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("never finished");
};

test("question runs async on Hermes; follow-up carries the thread history", { timeout: 20_000 }, async () => {
  const q = await call("POST", "/api/ask", { question: "speelkeuken" });
  assert.equal(q.status, 202);
  assert.equal(q.body.status, "running");
  assert.equal((await call("GET", "/api/board")).body.asks.running, 1);
  const done = await waitDone(q.body.id);
  assert.equal(done.answer, "antwoord op speelkeuken");
  assert.equal((await call("GET", "/api/board")).body.asks.unread, 1);
  await call("POST", "/api/ask/seen");
  assert.equal((await call("GET", "/api/board")).body.asks.unread, 0);

  const f = await call("POST", "/api/ask", { question: "goedkoper?", thread: q.body.id });
  assert.equal(f.body.thread, q.body.id);
  assert.deepEqual(runs.get("run_2")!.history, [{ role: "user", content: "speelkeuken" }, { role: "assistant", content: "antwoord op speelkeuken" }]);

  await call("DELETE", `/api/ask/${q.body.id}`);
  assert.equal((await call("GET", "/api/ask")).body.data.length, 0);
});

test("run states map to wall statuses", () => {
  assert.equal(runState({ status: "queued" }).status, "running");
  assert.equal(runState({ status: "awaiting_approval" }).status, "waiting");
  assert.deepEqual(runState({ status: "failed", error: "boom" }), { status: "failed", answer: null, error: "boom" });
});
