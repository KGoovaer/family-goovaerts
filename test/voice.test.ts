import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Store } from "../src/db.ts";
import { createApp, integrationsFromEnv } from "../src/app.ts";
import { VOICE_INSTRUCTIONS } from "../src/integrations/hermes.ts";
import { isNoise } from "../src/integrations/speech.ts";

// One fake upstream plays Hermes (/v1/runs, done on first poll) and the OpenAI-style audio API.
const runs = new Map<string, { input: string; instructions: string; history: unknown[] }>();
let transcript = "zet zwemles zaterdag om tien uur in de agenda";
let lastUpload = "";
let upstream: Server;
let app: Server;
let base: string;

const listen = (s: Server) => new Promise<string>((r) => s.listen(0, () => r(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));
const json = (res: any, status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

before(async () => {
  upstream = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    if (req.url === "/audio/transcriptions") {
      if (req.headers.authorization !== "Bearer stt-key") return json(res, 401, {});
      lastUpload = raw;
      return json(res, 200, { text: transcript });
    }
    if (req.url === "/audio/speech") return res.writeHead(200, { "content-type": "audio/mpeg" }).end(Buffer.from("ID3fake"));
    if (req.method === "POST" && req.url === "/v1/runs") {
      const body = JSON.parse(raw);
      const rid = `run_${runs.size + 1}`;
      runs.set(rid, { input: body.input, instructions: body.instructions, history: body.conversation_history });
      return json(res, 202, { run_id: rid });
    }
    const run = runs.get(req.url!.split("/").pop()!);
    if (!run) return json(res, 404, {});
    json(res, 200, { status: "completed", output: `Oké, ${run.input} staat erin.` });
  });
  const u = await listen(upstream);
  const env = { HERMES_URL: u, HERMES_API_KEY: "k", STT_URL: u, STT_API_KEY: "stt-key", TTS_URL: u } as NodeJS.ProcessEnv;
  app = createServer(createApp(new Store(":memory:"), integrationsFromEnv(env), env));
  base = await listen(app);
});
after(() => {
  app.close();
  upstream.close();
});

const speak = (path = "/api/voice", size = 4000) =>
  fetch(base + path, { method: "POST", headers: { "Content-Type": "audio/webm;codecs=opus" }, body: Buffer.alloc(size, 7) });

test("spoken question is transcribed and sent to Hermes as a voice run; follow-up keeps the thread", { timeout: 10_000 }, async () => {
  const res = await speak();
  assert.equal(res.status, 202);
  const ask = await res.json();
  assert.equal(ask.question, transcript);
  assert.match(lastUpload, /name="language"\r\n\r\nnl/);
  assert.match(lastUpload, /filename="speech.webm"/);
  assert.equal(runs.get("run_1")!.instructions, VOICE_INSTRUCTIONS);

  await new Promise((r) => setTimeout(r, 1100)); // poll throttle
  const done = await (await fetch(`${base}/api/ask/${ask.id}`)).json();
  assert.equal(done.status, "done");
  assert.equal(done.answer, `Oké, ${transcript} staat erin.`);

  transcript = "en om elf uur?";
  const f = await (await speak(`/api/voice?thread=${ask.id}`)).json();
  assert.equal(f.thread, ask.id);
  assert.equal((runs.get("run_2")!.history as unknown[]).length, 2);
  transcript = "zet zwemles zaterdag om tien uur in de agenda";
});

test("silence and Whisper hallucinations are rejected before Hermes", async () => {
  assert.equal((await speak("/api/voice", 10)).status, 422);
  transcript = "Ondertiteling ingediend door de Amara.org gemeenschap";
  const before = runs.size;
  const res = await speak();
  assert.equal(res.status, 422);
  assert.equal(runs.size, before);
  transcript = "zet zwemles zaterdag om tien uur in de agenda";
  assert.ok(isNoise("") && isNoise(" ... ") && isNoise("Bedankt voor het kijken!"));
  assert.ok(!isNoise("Wat eten we vanavond?"));
});

test("server voice returns audio; status reports voice support", async () => {
  const res = await fetch(base + "/api/voice/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Hallo" }) });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "audio/mpeg");
  const st = await (await fetch(base + "/api/status")).json();
  assert.deepEqual(st.integrations.voice, { listen: true, serverVoice: true });
});

test("without STT the mic endpoint says what to configure", async () => {
  const env = { HERMES_URL: "http://127.0.0.1:1", HERMES_API_KEY: "k" } as NodeJS.ProcessEnv;
  const s = createServer(createApp(new Store(":memory:"), integrationsFromEnv(env), env));
  const u = await listen(s);
  const res = await fetch(u + "/api/voice", { method: "POST", body: Buffer.alloc(4000) });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /STT_API_KEY/);
  s.close();
});
