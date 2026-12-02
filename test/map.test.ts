import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildMap, demoMap, parseAreaMap, roomFor, ROOMS, toggleable } from "../src/integrations/house-map.ts";
import { HomeAssistant } from "../src/integrations/home-assistant.ts";

const st = (entity_id: string, state: string, attributes: Record<string, any> = {}) => ({ entity_id, state, attributes });

test("every server room has drawn geometry in web/map.js and vice versa", () => {
  const js = readFileSync(new URL("../web/map.js", import.meta.url), "utf8");
  const drawn = [...js.matchAll(/^\s{6}(\w+): \{ poly:/gm)].map((m) => m[1]).sort();
  assert.deepEqual(drawn, ROOMS.map((r) => r.id).sort());
});

test("areas match rooms by alias (accents/case/underscores ignored); HA_MAP_AREAS overrides and hides", () => {
  const none = new Map<string, string>();
  assert.equal(roomFor({ id: "living_room", name: "Living", entities: [] }, none), "woonkamer");
  assert.equal(roomFor({ id: "x", name: "Entrée", entities: [] }, none), "inkom");
  assert.equal(roomFor({ id: "kamer_lisa", name: "Kamer Lisa", entities: [] }, none), null);
  const explicit = parseAreaMap("kamer_lisa=kamer1, tuin=-, bogus=nowhere");
  assert.deepEqual([...explicit], [["kamer_lisa", "kamer1"], ["tuin", "-"]]);
  assert.equal(roomFor({ id: "kamer_lisa", name: "Kamer Lisa", entities: [] }, explicit), "kamer1");
});

test("buildMap: lights, TVs, motion, open doors, temperature per room; door relays never become candles", () => {
  const states = [
    st("light.living_spots", "on", { friendly_name: "Living spots" }),
    st("light.garagedeur_relay", "off", { friendly_name: "Garagedeur relais" }),
    st("light.garage_tl", "off", { friendly_name: "Garage TL" }),
    st("media_player.living_tv", "on", { friendly_name: "Samsung", device_class: "tv" }),
    st("media_player.sonos", "playing", { friendly_name: "Sonos", media_title: "Song" }),
    st("binary_sensor.living_pir", "on", { device_class: "motion" }),
    st("binary_sensor.raam", "on", { device_class: "window", friendly_name: "Living raam" }),
    st("climate.living", "heat", { current_temperature: 20.55 }),
    st("light.tuin", "on", { friendly_name: "Tuin" }),
    st("light.zolder", "off", {}),
    st("person.koen", "home", { friendly_name: "Koen Goovaerts" }),
    st("person.x", "Werk", { friendly_name: "Lara" }),
  ];
  const map = buildMap(states, [
    { id: "living_room", name: "Living", entities: ["light.living_spots", "media_player.living_tv", "media_player.sonos", "binary_sensor.living_pir", "binary_sensor.raam", "climate.living"] },
    { id: "garage", name: "Garage", entities: ["light.garagedeur_relay", "light.garage_tl"] },
    { id: "tuin", name: "Tuin", entities: ["light.tuin"] },
    { id: "zolder", name: "Zolder", entities: [] },
  ], new Map(), [{ name: "Koen", emoji: "🧔", color: "#123456" }]);

  const living = map.rooms.find((r) => r.id === "woonkamer")!;
  assert.equal(living.label, "Living");
  assert.deepEqual(living.lights, [{ id: "light.living_spots", name: "Spots", on: true, unavailable: false }]);
  assert.deepEqual(living.media.map((m) => [m.name, m.tv, m.on, m.title]), [["Samsung", true, true, null], ["Sonos", false, true, "Song"]]);
  assert.equal(living.motion, true);
  assert.deepEqual(living.open, ["Raam"]);
  assert.equal(living.temperature, 20.6);
  assert.deepEqual(map.rooms.find((r) => r.id === "garage")!.lights.map((l) => l.id), ["light.garage_tl"]);
  assert.deepEqual(map.elsewhere.map((r) => r.label), ["Tuin"]);
  assert.deepEqual(map.people, [
    { name: "Koen", home: true, where: "thuis", emoji: "🧔", color: "#123456" },
    { name: "Lara", home: false, where: "Werk", emoji: null, color: null },
  ]);
  assert.ok(toggleable(map).has("media_player.living_tv"));
  assert.ok(!toggleable(map).has("light.garagedeur_relay"));
});

test("demo map has every room and something to show", () => {
  const map = demoMap();
  assert.equal(map.rooms.length, ROOMS.length);
  assert.ok(map.rooms.some((r) => r.lights.some((l) => l.on)));
  assert.ok(map.rooms.some((r) => r.media.some((m) => m.tv)));
});

test("HA map: one states + one template call; only map entities toggle, media players on/off", async () => {
  const ha = new HomeAssistant("http://ha", "t", undefined, "slaapkamer_a=kamer1");
  const calls: string[] = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    calls.push(`${init?.method ?? "GET"} ${u}`);
    if (u.endsWith("/api/states")) return Response.json([st("light.a", "off", {}), st("media_player.tv", "off", { device_class: "tv" }), st("switch.boiler", "on", {})]);
    if (u.endsWith("/api/template")) return Response.json([{ id: "slaapkamer_a", name: "Slaapkamer A", entities: ["light.a", "media_player.tv", "switch.boiler"] }]);
    return Response.json([]);
  }) as typeof fetch;
  try {
    const map = await ha.map();
    assert.equal(map.rooms.find((r) => r.id === "kamer1")!.label, "Slaapkamer A");
    await ha.toggleOnMap("media_player.tv");
    await assert.rejects(ha.toggleOnMap("switch.boiler"), /not on the map/);
    assert.deepEqual(calls.slice(2), ["POST http://ha/api/services/media_player/toggle"]);
  } finally {
    globalThis.fetch = orig;
  }
});
