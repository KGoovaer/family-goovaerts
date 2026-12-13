// Routes. The wall (kitchen tablet) is login-free: kids tick chores, request rewards, draw notes, start
// timers. Parent actions (admin CRUD, approvals, point corrections, adding calendar events) need the parent
// PIN (x-parent-pin) or the agent token (Authorization: Bearer AGENT_TOKEN, for Hermes).
// Integrations that aren't configured serve demo data (flagged `demo: true`) unless DEMO_MODE=off.

import type { IncomingMessage, ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import { HttpError, Router, id, readBody, readJson, send, str } from "./http.ts";
import { Store, isTable } from "./db.ts";
import { countdowns, currentPart, peopleToday } from "./board.ts";
import { TtlCache } from "./cache.ts";
import { isDate, today, TZ } from "./dates.ts";
import { GoogleCalendar, NotFound, demoEvents, recurrenceRule, type Repeat } from "./integrations/google-calendar.ts";
import { HomeAssistant, demoDevices } from "./integrations/home-assistant.ts";
import { demoMap, mainFloorLights, toggleable } from "./integrations/house-map.ts";
import { demoMusic, musicService } from "./integrations/music.ts";
import { Immich, isAssetId } from "./integrations/immich.ts";
import { FoodPlanner, demoMeals, pickRecipes } from "./integrations/food-planner.ts";
import { Recycle, demoPickups } from "./integrations/recycle.ts";
import { ASK_INSTRUCTIONS, Hermes, VOICE_INSTRUCTIONS, type Turn } from "./integrations/hermes.ts";
import { Stt, Tts, isNoise } from "./integrations/speech.ts";
import { demoWeather, haWeather, openMeteo, type Weather } from "./integrations/weather.ts";

const WEB_DIR = fileURLToPath(new URL("../web/", import.meta.url));

export type Integrations = {
  calendar: GoogleCalendar | null;
  ha: HomeAssistant | null;
  immich: Immich | null;
  food: FoodPlanner | null;
  recycle: Recycle | null;
  hermes: Hermes | null;
  stt: Stt | null;
  tts: Tts | null;
  weather: { haEntity: string | null; lat: string | null; lon: string | null };
};

/** A broken integration config disables that integration (logged without values); it never stops the board. */
function attempt<T>(name: string, make: () => T | null): T | null {
  try {
    return make();
  } catch (err) {
    console.error(`${name} disabled: ${(err as Error).message}`);
    return null;
  }
}

export function integrationsFromEnv(env = process.env): Integrations {
  const calendar = attempt("google calendar", () => new GoogleCalendar(env));
  return {
    calendar: calendar?.enabled ? calendar : null,
    ha: attempt("home assistant", () => HomeAssistant.fromEnv(env)),
    immich: attempt("immich", () => Immich.fromEnv(env)),
    food: attempt("food planner", () => FoodPlanner.fromEnv(env)),
    recycle: attempt("recycle", () => Recycle.fromEnv(env)),
    hermes: attempt("hermes", () => Hermes.fromEnv(env)),
    stt: attempt("speech-to-text", () => Stt.fromEnv(env)),
    tts: attempt("text-to-speech", () => Tts.fromEnv(env)),
    weather: { haEntity: env.HA_WEATHER_ENTITY || null, lat: env.WEATHER_LAT || null, lon: env.WEATHER_LON || null },
  };
}

export function createApp(store: Store, integ: Integrations, env = process.env) {
  const demo = env.DEMO_MODE !== "off";
  const cache = new TtlCache();
  const r = new Router();

  // --- auth ---

  const failures: number[] = [];
  const parentPin = () => store.setting("parentPin") ?? env.PARENT_PIN ?? "0000";
  const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

  function requireParent(req: IncomingMessage): void {
    const auth = req.headers.authorization ?? "";
    if (env.AGENT_TOKEN && auth.startsWith("Bearer ") && same(auth.slice(7), env.AGENT_TOKEN)) return;
    const cutoff = Date.now() - 5 * 60_000;
    while (failures.length && failures[0] < cutoff) failures.shift();
    if (failures.length >= 5) throw new HttpError(429, "Te veel foute pogingen, wacht even");
    const pin = String(req.headers["x-parent-pin"] ?? "");
    if (pin && same(pin, parentPin())) return;
    failures.push(Date.now());
    throw new HttpError(401, "Ouder-PIN vereist");
  }

  /** Cached upstream call; unconfigured → demo data (or null with DEMO_MODE=off). */
  async function upstream<T>(key: string, ttl: number, load: (() => Promise<T>) | null, demoData: () => T) {
    if (!load) return demo ? { demo: true, data: demoData() } : { demo: false, data: null };
    try {
      return { demo: false, data: await cache.get(key, ttl, load) };
    } catch (err) {
      console.warn(`${key}: ${(err as Error).message}`);
      return { demo: false, data: null, error: (err as Error).message };
    }
  }

  // --- wall: local data ---

  r.on("GET", "/api/status", async (_req, res) => {
    send(res, 200, {
      today: today(), tz: TZ, demo,
      integrations: {
        calendar: Boolean(integ.calendar), homeAssistant: Boolean(integ.ha), immich: Boolean(integ.immich), foodPlanner: Boolean(integ.food), recycle: Boolean(integ.recycle), hermes: Boolean(integ.hermes),
        voice: { listen: Boolean(integ.hermes && integ.stt), serverVoice: Boolean(integ.tts) },
        weather: integ.ha ? "home-assistant" : integ.weather.lat ? "open-meteo" : "none",
      },
      calendars: integ.calendar?.calendars.map((c) => ({ label: c.label, color: c.color, ...(c.emoji ? { emoji: c.emoji } : {}) })) ?? [],
      pinIsDefault: parentPin() === "0000",
    });
  });

  r.on("GET", "/api/board", async (_req, res, _p, url) => {
    const date = isDate(url.searchParams.get("date")) ? url.searchParams.get("date")! : today();
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(new Date()));
    send(res, 200, {
      date,
      part: currentPart(hour),
      ...peopleToday(store, date),
      countdowns: countdowns(store, date),
      notes: store.notes(),
      timers: store.timers(),
      brief: store.brief(),
      pendingRewards: store.redemptions("pending").length,
      asks: await askCounts(),
      now: Date.now(),
    });
  });

  // --- wall: Vraag Hermes ---

  let askPoll: Promise<void> | null = null;
  let askPolledAt = 0;
  /** Polls Hermes for unfinished questions, at most every second however many tablets ask. */
  function refreshAsks(): Promise<void> {
    if (!integ.hermes || askPoll || Date.now() - askPolledAt < 1000) return askPoll ?? Promise.resolve();
    const hermes = integ.hermes;
    askPoll = (async () => {
      for (const a of store.asks().filter((a) => (a.status === "running" || a.status === "waiting") && a.run_id)) {
        try {
          const st = await hermes.poll(a.run_id!);
          if (st.status !== a.status || st.answer) store.updateAsk(a.id, { status: st.status, answer: st.answer, error: st.error });
        } catch (err) {
          console.error(`hermes poll: ${(err as Error).message}`);
        }
      }
    })().finally(() => {
      askPoll = null;
      askPolledAt = Date.now();
    });
    return askPoll;
  }

  async function askCounts() {
    await refreshAsks();
    const asks = store.asks();
    return {
      running: asks.filter((a) => a.status === "running" || a.status === "waiting").length,
      unread: asks.filter((a) => !a.seen && (a.status === "done" || a.status === "failed")).length,
    };
  }

  r.on("GET", "/api/ask", async (_req, res) => {
    await refreshAsks();
    send(res, 200, { enabled: Boolean(integ.hermes), data: store.asks() });
  });

  const NO_HERMES = "Hermes is niet gekoppeld (HERMES_URL / HERMES_API_KEY)";

  /** Stores the question and starts a Hermes run; a follow-up (thread) carries the earlier turns. */
  async function startAsk(hermes: Hermes, question: string, thread: unknown, instructions: string) {
    const root = thread == null || thread === "" ? null : store.ask(id(String(thread)));
    if (thread != null && thread !== "" && !root) throw new HttpError(404, "Vraag niet gevonden");
    const threadId = root ? (root.thread ?? root.id) : null;
    const history: Turn[] = threadId
      ? store.thread(threadId).filter((a) => a.answer).flatMap((a): Turn[] => [{ role: "user", content: a.question }, { role: "assistant", content: a.answer! }])
      : [];
    const ask = store.addAsk(question, threadId);
    try {
      store.updateAsk(ask.id, { run_id: await hermes.start(question, history, instructions) });
    } catch (err) {
      console.error(`hermes start: ${(err as Error).message}`);
      store.updateAsk(ask.id, { status: "failed", error: "Hermes is niet bereikbaar. Probeer later opnieuw." });
    }
    return store.ask(ask.id)!;
  }

  r.on("POST", "/api/ask", async (req, res) => {
    if (!integ.hermes) throw new HttpError(503, NO_HERMES);
    const body = await readJson(req);
    const question = str(body.question, 2000);
    if (!question) throw new HttpError(400, "Lege vraag");
    send(res, 202, await startAsk(integ.hermes, question, body.thread, ASK_INSTRUCTIONS));
  });

  r.on("GET", "/api/ask/:id", async (_req, res, [aid]) => {
    await refreshAsks();
    const a = store.ask(id(aid));
    if (!a) throw new HttpError(404, "Vraag niet gevonden");
    send(res, 200, a);
  });

  // --- wall: talk to Hermes (mic button) ---
  // Body: the recorded audio (webm/opus from MediaRecorder); ?thread= continues a conversation.

  r.on("POST", "/api/voice", async (req, res, _p, url) => {
    if (!integ.hermes) throw new HttpError(503, NO_HERMES);
    if (!integ.stt) throw new HttpError(503, "Spraakherkenning is niet ingesteld (STT_API_KEY)");
    const audio = await readBody(req, 4 * 1024 * 1024);
    if (audio.length < 1000) throw new HttpError(422, "Ik heb niets gehoord");
    let question: string;
    try {
      question = await integ.stt.transcribe(audio, String(req.headers["content-type"] ?? "audio/webm").split(";")[0]);
    } catch (err) {
      console.error(`stt: ${(err as Error).message}`);
      throw new HttpError(502, "Spraakherkenning werkt even niet");
    }
    if (isNoise(question)) throw new HttpError(422, "Ik heb niets verstaan");
    send(res, 202, await startAsk(integ.hermes, question.slice(0, 2000), url.searchParams.get("thread"), VOICE_INSTRUCTIONS));
  });

  r.on("POST", "/api/voice/speak", async (req, res) => {
    if (!integ.tts) throw new HttpError(404, "Geen server-stem ingesteld (TTS_URL)");
    const text = str((await readJson(req)).text, 4000);
    if (!text) throw new HttpError(400, "Lege tekst");
    try {
      const { type, audio } = await integ.tts.speak(text);
      res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store", "Content-Length": audio.length });
      res.end(audio);
    } catch (err) {
      console.error(`tts: ${(err as Error).message}`);
      throw new HttpError(502, "Stem werkt even niet");
    }
  });

  r.on("POST", "/api/ask/seen", async (_req, res) => {
    store.markAsksSeen();
    send(res, 200, { ok: true });
  });

  r.on("DELETE", "/api/ask/:id", async (_req, res, [aid]) => {
    const a = store.ask(id(aid));
    if (a) store.removeThread(a.thread ?? a.id);
    send(res, 200, { ok: true });
  });

  r.on("POST", "/api/chores/:id/done", async (req, res, [cid]) => {
    const body = await readJson(req);
    store.completeChore(id(cid), Number(body.memberId), isDate(body.date) ? body.date : today());
    send(res, 200, { ok: true });
  });

  r.on("DELETE", "/api/chores/:id/done", async (_req, res, [cid], url) => {
    const d = url.searchParams.get("date");
    store.uncompleteChore(id(cid), isDate(d) ? d : today());
    send(res, 200, { ok: true });
  });

  r.on("POST", "/api/routines/:id/done", async (req, res, [rid]) => {
    const body = await readJson(req);
    store.setRoutine(id(rid), isDate(body.date) ? body.date : today(), body.done !== false);
    send(res, 200, { ok: true });
  });

  r.on("GET", "/api/rewards", async (_req, res) => {
    send(res, 200, { rewards: store.list("rewards").filter((x) => x.active), pending: store.redemptions("pending"), recent: store.redemptions() });
  });

  r.on("POST", "/api/rewards/:id/request", async (req, res, [rid]) => {
    const body = await readJson(req);
    send(res, 201, store.requestReward(id(rid), Number(body.memberId)));
  });

  r.on("GET", "/api/members/:id/ledger", async (_req, res, [mid]) => {
    send(res, 200, store.ledger(id(mid)));
  });

  /** Validates a note body (create and edit share it). */
  const noteFields = (body: Record<string, unknown>) => {
    const kind = body.kind === "drawing" ? "drawing" : "text";
    const image = kind === "drawing" ? str(body.image, 4_000_000) : "";
    if (kind === "drawing" && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(image)) throw new HttpError(400, "Drawing must be a PNG data URL");
    const text = str(body.text, 500);
    if (kind === "text" && !text) throw new HttpError(400, "Empty note");
    const color = /^#[0-9a-f]{6}$/i.test(String(body.color)) ? String(body.color) : "#fff4a8";
    return { kind, text, image: image || null, color, author: str(body.author, 40) } as const;
  };

  r.on("POST", "/api/notes", async (req, res) => {
    send(res, 201, store.addNote(noteFields(await readJson(req))));
  });

  r.on("PUT", "/api/notes/:id", async (req, res, [nid]) => {
    const note = store.updateNote(id(nid), noteFields(await readJson(req)));
    if (!note) throw new HttpError(404, "Dat briefje bestaat niet meer");
    send(res, 200, note);
  });

  r.on("DELETE", "/api/notes/:id", async (_req, res, [nid]) => {
    store.removeNote(id(nid));
    send(res, 200, { ok: true });
  });

  r.on("POST", "/api/timers", async (req, res) => {
    const body = await readJson(req);
    const seconds = Math.round(Number(body.seconds ?? Number(body.minutes) * 60));
    if (!Number.isFinite(seconds) || seconds < 5 || seconds > 24 * 3600) throw new HttpError(400, "Duration out of range");
    send(res, 201, store.addTimer(str(body.label, 40) || "Timer", seconds * 1000));
  });

  r.on("DELETE", "/api/timers/:id", async (_req, res, [tid]) => {
    store.removeTimer(id(tid));
    send(res, 200, { ok: true });
  });

  // --- wall: integrations ---

  r.on("GET", "/api/calendar", async (_req, res, _p, url) => {
    const from = isDate(url.searchParams.get("from")) ? url.searchParams.get("from")! : today();
    const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 7, 1), 42);
    const cal = integ.calendar;
    send(res, 200, await upstream(`calendar:${from}:${days}`, 5 * 60_000, cal && (() => cal.events(from, days)), () => demoEvents(from)));
  });

  /** HA weather (configured or auto-detected entity), else Open-Meteo for WEATHER_LAT/LON. */
  function weatherLoader(): (() => Promise<Weather>) | null {
    const { ha, weather: w } = integ;
    if (ha) {
      return async () => {
        const entity = w.haEntity ?? (await ha.weatherEntity());
        if (entity) return haWeather(ha, entity);
        if (w.lat && w.lon) return openMeteo(w.lat, w.lon);
        throw new Error("no weather.* entity in Home Assistant");
      };
    }
    return w.lat && w.lon ? () => openMeteo(w.lat!, w.lon!) : null;
  }

  r.on("GET", "/api/weather", async (_req, res) => {
    send(res, 200, await upstream("weather", 15 * 60_000, weatherLoader(), demoWeather));
  });

  r.on("GET", "/api/bins", async (_req, res) => {
    const rc = integ.recycle;
    send(res, 200, await upstream("bins", 6 * 3600_000, rc && (() => rc.pickups(21)), demoPickups));
  });

  r.on("GET", "/api/meals", async (_req, res) => {
    const f = integ.food;
    send(res, 200, await upstream(`meals:${today()}`, 10 * 60_000, f && (() => f.week()), demoMeals));
  });

  // --- wall: food-planner control (proxied; the planner itself has no auth and sits on the internal gateway) ---

  const FOOD_ROUTES: [string, RegExp][] = [
    ["GET", /^\/api\/(status|plan|shopping|recipes\/\d+|hellofresh\/box)$/],
    ["POST", /^\/api\/(plan|shopping\/extras|shopping\/bring|hellofresh\/sync)$/],
    ["PUT", /^\/api\/(plan\/\d+|shopping\/check|shopping\/extras\/\d+)$/],
    ["DELETE", /^\/api\/(plan\/\d+|shopping\/extras\/\d+)$/],
  ];
  const needFood = () => {
    if (!integ.food) throw new HttpError(503, "food-planner is niet gekoppeld (FOOD_PLANNER_URL)");
    return integ.food;
  };

  r.on("GET", "/api/food/recipes", async (_req, res, _p, url) => {
    const food = needFood();
    const all = await cache.get("food:recipes", 5 * 60_000, () => food.recipes());
    const filters = (url.searchParams.get("filters") ?? "").split(",").filter(Boolean);
    send(res, 200, pickRecipes(all, url.searchParams.get("q") ?? "", filters));
  });

  /** Recipe link (HelloFresh, Dagelijkse Kost, ...): the planner scrapes it, then it's saved as-is. */
  r.on("POST", "/api/food/import", async (req, res) => {
    const food = needFood();
    const body = await readJson(req);
    const draft = await food.call("POST", "/api/import/url", { url: str(body.url, 2000) });
    if (draft.status >= 300) throw new HttpError(draft.status === 400 ? 400 : 502, (draft.body as any)?.error ?? "Importeren mislukt");
    const saved = await food.call("POST", "/api/recipes", draft.body);
    if (saved.status >= 300) throw new HttpError(502, (saved.body as any)?.error ?? "Opslaan mislukt");
    cache.clear("food:");
    send(res, 201, saved.body);
  });

  /** One tap to Albert Heijn: take the planner's proposed product + packs per line and send them all. */
  r.on("POST", "/api/food/shopping/ah", async (req, res) => {
    const food = needFood();
    const body = await readJson(req);
    const week = encodeURIComponent(str(body.week, 10));
    const proposal = await food.call("GET", `/api/ah/basket?week=${week}`);
    if (proposal.status >= 300) throw new HttpError(502, (proposal.body as any)?.error ?? "AH-voorstel mislukt");
    const lines = ((proposal.body as any)?.lines ?? []) as { key: string; product: unknown; quantity: number }[];
    const ready = lines.filter((l) => l.product && l.quantity > 0).map(({ key, product, quantity }) => ({ key, product, quantity }));
    if (!ready.length) return send(res, 200, { sent: 0, skipped: lines.length });
    const out = await food.call("POST", "/api/ah/basket", { lines: ready });
    if (out.status >= 300) throw new HttpError(502, (out.body as any)?.error ?? "Versturen naar AH mislukt");
    send(res, 200, { sent: ready.length, skipped: lines.length - ready.length });
  });

  for (const method of ["GET", "POST", "PUT", "DELETE"]) {
    r.on(method, "/api/food/.+", async (req, res, _p, url) => {
      const food = needFood();
      const path = "/api/" + url.pathname.slice("/api/food/".length);
      if (!FOOD_ROUTES.some(([m, re]) => m === method && re.test(path))) throw new HttpError(404, "Not found");
      const out = await food.call(method, path + url.search, method === "GET" || method === "DELETE" ? undefined : await readJson(req));
      if (method !== "GET") {
        cache.clear("meals:");
        if (path.startsWith("/api/hellofresh")) cache.clear("food:");
      }
      send(res, out.status, out.body);
    });
  }

  r.on("GET", "/api/meals/image", async (_req, res, _p, url) => {
    if (!integ.food) throw new HttpError(404, "Not found");
    await pipe(res, await integ.food.image(url.searchParams.get("path") ?? ""), "public, max-age=86400");
  });

  r.on("GET", "/api/photos/today", async (_req, res) => {
    const im = integ.immich;
    send(res, 200, await upstream(`photos:today:${today()}`, 3600_000, im && (() => im.onThisDay(today())), () => []));
  });

  r.on("GET", "/api/photos/random", async (_req, res) => {
    const im = integ.immich;
    send(res, 200, await upstream("photos:random", 10 * 60_000, im && (() => im.random(40)), () => []));
  });

  r.on("GET", "/api/photos/:id", async (_req, res, [pid]) => {
    if (!integ.immich || !isAssetId(pid)) throw new HttpError(404, "Not found");
    await pipe(res, await integ.immich.thumbnail(pid), "public, max-age=604800, immutable");
  });

  const demoHome = new Map(demoDevices().map((d) => [d.id, d]));
  r.on("GET", "/api/home", async (_req, res) => {
    const ha = integ.ha;
    send(res, 200, await upstream("home", 3_000, ha && (() => ha.devices()), () => [...demoHome.values()]));
  });

  r.on("POST", "/api/home/toggle", async (req, res) => {
    const entity = str((await readJson(req)).id, 100);
    if (integ.ha) {
      await integ.ha.toggle(entity).catch((e) => { throw new HttpError(400, (e as Error).message); });
      cache.clear("home");
    } else if (demoHome.has(entity)) {
      const d = demoHome.get(entity)!;
      if (d.domain !== "scene") d.on = !d.on;
    }
    send(res, 200, { ok: true });
  });

  // --- wall: Muziek (Sonos favourites via HA) ---

  const demoSpeakers = demoMusic();
  r.on("GET", "/api/music", async (_req, res) => {
    const ha = integ.ha;
    send(res, 200, await upstream("music", 3_000, ha && (() => ha.music()), () => demoSpeakers));
  });

  r.on("POST", "/api/music", async (req, res) => {
    const body = await readJson(req);
    const id = str(body.id, 100), action = str(body.action, 20);
    if (integ.ha) {
      await integ.ha.musicControl(id, action, body.value).catch((e) => { throw new HttpError(400, (e as Error).message); });
      cache.clear("music");
    } else {
      const sp = demoSpeakers.find((s) => s.id === id);
      if (!sp) throw new HttpError(400, "speaker not on the music screen");
      let call;
      try { call = musicService(sp, action, body.value); } catch (e) { throw new HttpError(400, (e as Error).message); }
      if (call.service === "media_play" || call.service === "select_source") sp.playing = true;
      if (call.service === "media_pause") sp.playing = false;
      if (call.service === "select_source") sp.source = sp.title = String(call.data.source);
      if (call.service === "volume_set") sp.volume = Number(call.data.volume_level);
      sp.state = sp.playing ? "playing" : "paused";
    }
    send(res, 200, { ok: true });
  });

  // --- wall: Kaart (house map) ---

  const demoFlipped = new Set<string>();
  const demoHouse = () => {
    const map = demoMap(store.members());
    for (const r of [...map.rooms, ...map.elsewhere]) for (const d of [...r.lights, ...r.media]) if (demoFlipped.has(d.id)) d.on = !d.on;
    return map;
  };
  r.on("GET", "/api/map", async (_req, res) => {
    const ha = integ.ha;
    send(res, 200, { ...(await upstream("map", 3_000, ha && (() => ha.map(store.members())), demoHouse)), spots: store.mapSpots() });
  });

  // Parent drags a device to where it really is. x/y in metres on the 8 × 12 plan; null → automatic again.
  r.on("PUT", "/api/map/spots", async (req, res) => {
    requireParent(req);
    const body = await readJson(req);
    const entity = str(body.id, 100);
    if (!/^[a-z_]+\.[a-z0-9_]+$/.test(entity)) throw new HttpError(400, "bad entity id");
    const coord = (v: unknown, max: number) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, "spot outside the plan");
      return Math.round(n * 100) / 100;
    };
    store.setMapSpot(entity, body.x == null ? null : [coord(body.x, 8), coord(body.y, 12)]);
    send(res, 200, { ok: true, spots: store.mapSpots() });
  });

  r.on("POST", "/api/map/toggle", async (req, res) => {
    const entity = str((await readJson(req)).id, 100);
    if (integ.ha) {
      await integ.ha.toggleOnMap(entity).catch((e) => { throw new HttpError(400, (e as Error).message); });
      cache.clear("map");
      cache.clear("home");
    } else {
      if (!toggleable(demoMap()).has(entity)) throw new HttpError(400, "entity not on the map");
      if (!demoFlipped.delete(entity)) demoFlipped.add(entity);
    }
    send(res, 200, { ok: true });
  });

  r.on("POST", "/api/map/lights-off", async (_req, res) => {
    if (integ.ha) {
      await integ.ha.allLightsOff().catch((e) => { throw new HttpError(502, (e as Error).message); });
      cache.clear("map");
      cache.clear("home");
    } else {
      for (const l of mainFloorLights(demoHouse())) if (l.on) { if (!demoFlipped.delete(l.id)) demoFlipped.add(l.id); }
    }
    send(res, 200, { ok: true });
  });

  // --- Hermes / agents: one snapshot of the day ---

  r.on("GET", "/api/summary", async (_req, res) => {
    const date = today();
    const [calendar, weather, bins, meals] = await Promise.all([
      upstream(`calendar:${date}:7`, 5 * 60_000, integ.calendar && (() => integ.calendar!.events(date, 7)), () => demoEvents(date)),
      upstream("weather", 15 * 60_000, weatherLoader(), demoWeather),
      upstream("bins", 6 * 3600_000, integ.recycle && (() => integ.recycle!.pickups(21)), demoPickups),
      upstream(`meals:${date}`, 10 * 60_000, integ.food && (() => integ.food!.week()), demoMeals),
    ]);
    const { people, shared } = peopleToday(store, date);
    send(res, 200, {
      date, calendar, weather, bins, meals,
      calendars: integ.calendar?.calendars.map((c) => c.label) ?? [],
      people: people.map((p) => ({
        name: p.name, role: p.role, points: p.points,
        choresOpen: p.chores.filter((c) => !c.done).map((c) => c.title),
        routinesOpen: p.routines.filter((x) => !x.done).map((x) => `${x.part}: ${x.title}`),
      })),
      sharedChoresOpen: shared.filter((c) => !c.done).map((c) => c.title),
      countdowns: countdowns(store, date, 30),
      notes: store.notes().filter((n) => n.kind === "text").map((n) => ({ text: n.text, author: n.author, at: n.at })),
      pendingRewards: store.redemptions("pending"),
    });
  });

  // --- parent ---

  r.on("POST", "/api/auth/check", async (req, res) => {
    requireParent(req);
    send(res, 200, { ok: true });
  });

  r.on("PUT", "/api/auth/pin", async (req, res) => {
    requireParent(req);
    const pin = str((await readJson(req)).pin, 12);
    if (!/^\d{4,12}$/.test(pin)) throw new HttpError(400, "PIN: 4 tot 12 cijfers");
    store.setSetting("parentPin", pin);
    send(res, 200, { ok: true });
  });

  r.on("POST", "/api/calendar/events", async (req, res) => {
    requireParent(req);
    if (!integ.calendar) throw new HttpError(400, "Google Calendar is niet gekoppeld");
    const body = await readJson(req);
    const title = str(body.title, 200);
    if (!title || !isDate(body.date)) throw new HttpError(400, "title and date (YYYY-MM-DD) required");
    const time = /^\d{2}:\d{2}$/.test(String(body.time ?? "")) ? String(body.time) : null;
    const calendar = str(body.calendar, 200) || undefined;
    const cal = integ.calendar.pick(calendar);
    if (!cal) throw new HttpError(400, `Onbekende agenda "${calendar}". Kies uit: ${integ.calendar.calendars.map((c) => c.label).join(", ")}`);
    const repeat: Repeat = { repeat: str(body.repeat, 20) || undefined, rrule: str(body.rrule, 200) || undefined };
    if (body.until != null && body.until !== "") {
      if (!isDate(body.until)) throw new HttpError(400, "until must be YYYY-MM-DD");
      repeat.until = body.until;
    }
    if (body.count != null && body.count !== "") {
      const count = Number(body.count);
      if (!Number.isInteger(count) || count < 1 || count > 730) throw new HttpError(400, "count must be 1..730");
      repeat.count = count;
    }
    try {
      recurrenceRule(repeat, { date: body.date, time });
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const ev = await integ.calendar.addEvent({ title, date: body.date, time, durationMin: Number(body.durationMin) || 60, calendar: cal.id, ...repeat });
    cache.clear("calendar:");
    send(res, 201, ev);
  });

  // Edit or remove an agenda item (ids come from /api/calendar or the summary). `calendar` is optional: without it
  // every calendar is searched for the id. Recurring: the id of one occurrence changes/removes only that occurrence.
  r.on("PATCH", "/api/calendar/events/:id", async (req, res, [eid]) => {
    requireParent(req);
    if (!integ.calendar) throw new HttpError(400, "Google Calendar is niet gekoppeld");
    const body = await readJson(req);
    const calendar = str(body.calendar, 200) || undefined;
    if (calendar && !integ.calendar.pick(calendar)) throw new HttpError(400, `Onbekende agenda "${calendar}". Kies uit: ${integ.calendar.calendars.map((c) => c.label).join(", ")}`);
    if (body.date !== undefined && !isDate(body.date)) throw new HttpError(400, "date must be YYYY-MM-DD");
    // time: "HH:MM" = at that time, "" or null = all day, absent = unchanged
    if (body.time !== undefined && body.time !== null && body.time !== "" && !/^\d{2}:\d{2}$/.test(String(body.time))) throw new HttpError(400, "time must be HH:MM (or empty for all day)");
    const durationMin = body.durationMin === undefined ? undefined : Number(body.durationMin);
    if (durationMin !== undefined && !(durationMin >= 1 && durationMin <= 1440)) throw new HttpError(400, "durationMin must be 1..1440");
    const title = body.title === undefined ? undefined : str(body.title, 200);
    if (title === "") throw new HttpError(400, "title can't be empty");
    try {
      const ev = await integ.calendar.updateEvent({
        id: eid, calendar, title, durationMin,
        location: body.location === undefined ? undefined : str(body.location, 200),
        date: body.date as string | undefined,
        time: body.time === undefined ? undefined : body.time ? String(body.time) : null,
      });
      cache.clear("calendar:");
      send(res, 200, ev);
    } catch (e) {
      if (e instanceof NotFound) throw new HttpError(404, e.message);
      if ((e as Error).message === "Niets om te wijzigen") throw new HttpError(400, (e as Error).message);
      throw e;
    }
  });

  r.on("DELETE", "/api/calendar/events/:id", async (req, res, [eid], url) => {
    requireParent(req);
    if (!integ.calendar) throw new HttpError(400, "Google Calendar is niet gekoppeld");
    const calendar = url.searchParams.get("calendar") || undefined;
    if (calendar && !integ.calendar.pick(calendar)) throw new HttpError(400, `Onbekende agenda "${calendar}". Kies uit: ${integ.calendar.calendars.map((c) => c.label).join(", ")}`);
    try {
      const ev = await integ.calendar.deleteEvent({ id: eid, calendar });
      cache.clear("calendar:");
      send(res, 200, { deleted: ev });
    } catch (e) {
      if (e instanceof NotFound) throw new HttpError(404, e.message);
      throw e;
    }
  });

  r.on("POST", "/api/redemptions/:id/:decision", async (req, res, [rid, decision]) => {
    requireParent(req);
    if (decision !== "approve" && decision !== "reject") throw new HttpError(404, "Not found");
    send(res, 200, store.decideReward(id(rid), decision === "approve"));
  });

  r.on("POST", "/api/members/:id/points", async (req, res, [mid]) => {
    requireParent(req);
    const body = await readJson(req);
    const delta = Math.round(Number(body.delta));
    if (!Number.isFinite(delta) || delta === 0 || Math.abs(delta) > 10_000) throw new HttpError(400, "delta must be a non-zero number");
    store.adjustPoints(id(mid), delta, str(body.reason, 100));
    send(res, 200, { ok: true });
  });

  r.on("POST", "/api/brief", async (req, res) => {
    requireParent(req);
    const body = await readJson(req);
    const text = str(body.text, 2000);
    if (!text) throw new HttpError(400, "Empty brief");
    store.setBrief(text, str(body.source, 40) || "hermes");
    send(res, 201, store.brief());
  });

  r.on("GET", "/api/admin/:table", async (req, res, [table]) => {
    requireParent(req);
    if (!isTable(table)) throw new HttpError(404, "Unknown table");
    send(res, 200, store.list(table));
  });

  r.on("POST", "/api/admin/:table", async (req, res, [table]) => {
    requireParent(req);
    if (!isTable(table)) throw new HttpError(404, "Unknown table");
    send(res, 201, store.create(table, await readJson(req)));
  });

  r.on("PUT", "/api/admin/:table/:id", async (req, res, [table, rid]) => {
    requireParent(req);
    if (!isTable(table)) throw new HttpError(404, "Unknown table");
    send(res, 200, store.update(table, id(rid), await readJson(req)));
  });

  r.on("DELETE", "/api/admin/:table/:id", async (req, res, [table, rid]) => {
    requireParent(req);
    if (!isTable(table)) throw new HttpError(404, "Unknown table");
    store.remove(table, id(rid));
    send(res, 200, { ok: true });
  });

  // --- static ---

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const method = req.method ?? "GET";
    if (url.pathname.startsWith("/api/")) {
      const m = r.match(method, url.pathname);
      if (!m) throw new HttpError(404, "Not found");
      return m.handler(req, res, m.params, url);
    }
    if (method !== "GET" && method !== "HEAD") throw new HttpError(405, "Method not allowed");
    const rel = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    if (await serveFile(res, rel)) return;
    if (!extname(rel) && (await serveFile(res, "index.html"))) return;
    throw new HttpError(404, "Not found");
  }

  return (req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((err: unknown) => {
      const status = err instanceof HttpError ? err.status : 500;
      if (status >= 500) console.error(`${req.method} ${req.url}:`, err);
      if (!res.headersSent) send(res, status, { error: status === 500 ? "Internal server error" : (err as Error).message });
      else res.end();
    });
  };
}

async function pipe(res: ServerResponse, upstream: Response, cache: string): Promise<void> {
  if (!upstream.ok || !upstream.body) throw new HttpError(upstream.status === 404 ? 404 : 502, "Image unavailable");
  res.writeHead(200, { "Content-Type": upstream.headers.get("content-type") ?? "image/jpeg", "Cache-Control": cache });
  res.end(Buffer.from(await upstream.arrayBuffer()));
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png",
  ".mp3": "audio/mpeg", ".wav": "audio/wav",
};

async function serveFile(res: ServerResponse, rel: string): Promise<boolean> {
  const path = normalize(join(WEB_DIR, rel));
  if (!path.startsWith(WEB_DIR)) return false;
  try {
    const info = await stat(path);
    if (!info.isFile()) return false;
    const data = await readFile(path);
    res.writeHead(200, { "Content-Type": CONTENT_TYPES[extname(path)] ?? "application/octet-stream", "Cache-Control": /\.(png|svg)$/.test(rel) ? "public, max-age=86400" : "no-cache", "Content-Length": data.length });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}
