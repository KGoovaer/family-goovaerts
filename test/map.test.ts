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

test("light groups stay off the map; an off LG TV (unavailable) shows as a tappable TV", () => {
  const map = buildMap([
    st("light.living_room_lights", "on", { friendly_name: "Lights", is_hue_group: true }),
    st("light.alles", "on", { entity_id: ["light.spot"] }),
    st("light.spot", "on", { friendly_name: "Spot" }),
    st("media_player.living_room_lg_webos_tv_49nano866na", "unavailable", { friendly_name: "Living Room LG webOS TV 49NANO866NA" }),
    st("media_player.sonos", "unavailable", { friendly_name: "Sonos" }),
  ], [{ id: "living_room", name: "Living Room", entities: ["light.living_room_lights", "light.alles", "light.spot", "media_player.living_room_lg_webos_tv_49nano866na", "media_player.sonos"] }], new Map());
  const living = map.rooms.find((r) => r.id === "woonkamer")!;
  assert.deepEqual(living.lights.map((l) => l.id), ["light.spot"]);
  assert.deepEqual(living.media.map((m) => [m.tv, m.on, m.unavailable]), [[true, false, false], [false, false, true]]);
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
  const bodies: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const u = String(url);
    calls.push(`${init?.method ?? "GET"} ${u}`);
    if (u.includes("/light/")) bodies.push(String(init?.body));
    if (u.endsWith("/api/states")) return Response.json([st("light.a", "on", {}), st("light.b", "off", {}), st("media_player.tv", "unavailable", { friendly_name: "LG webOS TV 49NANO866NA" }), st("switch.boiler", "on", {}), st("light.c", "on", {})]);
    if (u.endsWith("/api/template")) return Response.json([
      { id: "slaapkamer_a", name: "Slaapkamer A", entities: ["light.a", "light.b", "media_player.tv", "switch.boiler"] },
      { id: "living_room", name: "Living", entities: ["light.c"] },
    ]);
    return Response.json([]);
  }) as typeof fetch;
  try {
    const map = await ha.map();
    assert.equal(map.rooms.find((r) => r.id === "kamer1")!.label, "Slaapkamer A");
    await ha.toggleOnMap("media_player.tv");
    await assert.rejects(ha.toggleOnMap("switch.boiler"), /not on the map/);
    assert.deepEqual(calls.slice(2), ["POST http://ha/api/services/media_player/turn_on"]);
    calls.length = 0;
    await ha.allLightsOff();
    assert.deepEqual(calls.slice(2), ["POST http://ha/api/services/light/turn_off"]);
    assert.deepEqual(JSON.parse(bodies[0]), { entity_id: ["light.c"] }, "main floor only: upstairs light.a stays on");
  } finally {
    globalThis.fetch = orig;
  }
});

test("Christmas-light switches show on the map as tree/garland, are toggleable, but never count as candles or in 'kaarsen uit'", async () => {
  const { mainFloorLights } = await import("../src/integrations/house-map.ts");
  const states = [
    st("switch.kerstboom_lichtjes", "on", { friendly_name: "Kerstboom lichtjes " }),
    st("switch.kerstlichtjes_trap", "off", { friendly_name: "Kerstlichtjes trap" }),
    st("switch.kerstboom_lichtjes_child_lock", "off", { friendly_name: "Kerstboom lichtjes  Child lock" }),
    st("switch.boiler", "on", { friendly_name: "Boiler" }),
    st("light.living_spots", "on", { friendly_name: "Living spots" }),
  ];
  const map = buildMap(states, [{ id: "living_room", name: "Living Room", entities: states.map((s) => s.entity_id) }], new Map());
  const living = map.rooms.find((r) => r.id === "woonkamer")!;
  assert.deepEqual(living.lights.map((l) => [l.id, l.name, l.icon ?? null]), [
    ["switch.kerstboom_lichtjes", "Kerstboom lichtjes", "tree"],
    ["switch.kerstlichtjes_trap", "Kerstlichtjes trap", "garland"],
    ["light.living_spots", "Living spots", null],
  ]);
  assert.ok(toggleable(map).has("switch.kerstboom_lichtjes"));
  assert.ok(!toggleable(map).has("switch.boiler"));
  assert.deepEqual(mainFloorLights(map).map((l) => l.id), ["light.living_spots"]);
});
