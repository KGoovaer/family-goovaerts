// "Kaart": the house map. Rooms come from the 1962 building plans (kelder, gelijkvloers, verdieping);
// their drawn geometry lives in web/map.js under the same ids. Home Assistant areas are matched to rooms by
// name (aliases below) or explicitly with HA_MAP_AREAS="area_id=room_id,…". Each room then shows its lights
// (tappable; also Christmas-light switches), media players (TVs), motion/occupancy (footprints), open doors/windows and temperature.

import type { HaState } from "./home-assistant.ts";

export type Floor = "kelder" | "gelijkvloers" | "verdieping";
export type RoomDef = { id: string; label: string; floor: Floor; aliases: string[] };

export const FLOORS: { id: Floor; label: string }[] = [
  { id: "kelder", label: "Kelder" },
  { id: "gelijkvloers", label: "Gelijkvloers" },
  { id: "verdieping", label: "Verdieping" },
];

export const ROOMS: RoomDef[] = [
  { id: "garage", label: "Garage", floor: "kelder", aliases: ["garage"] },
  { id: "voorraad", label: "Voorraad", floor: "kelder", aliases: ["voorraad", "voorraadkelder", "pantry", "kelder"] },
  { id: "verwarming", label: "Verwarming", floor: "kelder", aliases: ["verwarming", "stookplaats", "technische ruimte", "boiler room", "heating", "utility"] },
  { id: "bergruimte", label: "Bergruimte", floor: "kelder", aliases: ["bergruimte", "basement", "storage", "berging kelder"] },
  { id: "keuken", label: "Keuken", floor: "gelijkvloers", aliases: ["keuken", "kitchen"] },
  { id: "eetplaats", label: "Eetplaats", floor: "gelijkvloers", aliases: ["eetplaats", "eetkamer", "dining", "dining room"] },
  { id: "woonkamer", label: "Woonkamer", floor: "gelijkvloers", aliases: ["woonkamer", "living", "living room", "leefruimte", "salon", "zithoek"] },
  { id: "terras", label: "Terras", floor: "gelijkvloers", aliases: ["terras", "terrace", "loggia", "patio"] },
  { id: "studio", label: "Studio", floor: "gelijkvloers", aliases: ["studio", "bureau", "office", "study", "werkkamer"] },
  { id: "hal", label: "Hal", floor: "gelijkvloers", aliases: ["hal", "hall", "hallway", "gang"] },
  { id: "inkom", label: "Inkom", floor: "gelijkvloers", aliases: ["inkom", "entree", "entrance", "entry", "voordeur"] },
  { id: "wc", label: "WC", floor: "gelijkvloers", aliases: ["wc", "toilet", "toilet beneden", "wc beneden"] },
  { id: "kamer1", label: "Slaapkamer 1", floor: "verdieping", aliases: ["slaapkamer 1", "kamer 1", "kinderkamer 1"] },
  { id: "kamer2", label: "Slaapkamer 2", floor: "verdieping", aliases: ["slaapkamer 2", "kamer 2", "kinderkamer 2"] },
  { id: "ouders", label: "Slaapkamer ouders", floor: "verdieping", aliases: ["slaapkamer ouders", "ouderslaapkamer", "slaapkamer", "master bedroom", "bedroom", "master"] },
  { id: "overloop", label: "Overloop", floor: "verdieping", aliases: ["overloop", "doorgang", "landing", "gang boven", "upstairs hall"] },
  { id: "naaikamer", label: "Bergplaats", floor: "verdieping", aliases: ["naaikamer", "bergplaats", "berging", "wasplaats", "washok", "laundry"] },
  { id: "badkamer", label: "Badkamer", floor: "verdieping", aliases: ["badkamer", "bathroom", "bath"] },
  { id: "wc2", label: "WC boven", floor: "verdieping", aliases: ["wc boven", "toilet boven"] },
];

/** `icon` is set for Christmas-light switches (drawn as a tree or garland, not counted as candles). */
export type MapLight = { id: string; name: string; on: boolean; unavailable: boolean; icon?: "tree" | "garland" };
export type MapMedia = { id: string; name: string; on: boolean; tv: boolean; title: string | null; unavailable: boolean };
export type MapRoom = {
  id: string; label: string; floor: Floor;
  lights: MapLight[]; media: MapMedia[];
  motion: boolean; open: string[]; temperature: number | null;
};
export type MapPerson = { name: string; home: boolean; where: string; emoji: string | null; color: string | null };
export type MapData = {
  rooms: MapRoom[];
  /** HA areas with something to show that aren't on the plan (tuin, oprit, …). */
  elsewhere: MapRoom[];
  people: MapPerson[];
};
export type HaArea = { id: string; name: string; entities: string[] };

/** One template call returns every area with its entities (device entities included). */
export const AREAS_TEMPLATE = `{%- set ns = namespace(out=[]) -%}{%- for a in areas() -%}{%- set ns.out = ns.out + [{"id": a, "name": area_name(a), "entities": area_entities(a)}] -%}{%- endfor -%}{{ ns.out | tojson }}`;

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** HA_MAP_AREAS="area_id=room_id,…" (unknown room ids dropped; "-" hides an area). */
export function parseAreaMap(v: string | undefined): Map<string, string> {
  const ids = new Set(ROOMS.map((r) => r.id));
  const out = new Map<string, string>();
  for (const pair of (v ?? "").split(",")) {
    const [area, room] = pair.split("=").map((x) => x?.trim());
    if (area && room && (ids.has(room) || room === "-")) out.set(area, room);
  }
  return out;
}

/** Room id for an HA area: explicit map first, then id/name against the aliases. */
export function roomFor(area: HaArea, explicit: Map<string, string>): string | null {
  const hit = explicit.get(area.id) ?? explicit.get(area.name);
  if (hit) return hit === "-" ? null : hit;
  const keys = [norm(area.id.replace(/_/g, " ")), norm(area.name)];
  return ROOMS.find((r) => r.aliases.some((a) => keys.includes(norm(a))))?.id ?? null;
}

/** Garage doors, gates, doors (relays often show up as lights) are never toggled from the map. A garage *light* is fine. */
export function isAccess(s: HaState): boolean {
  return ["garage", "gate", "door", "garage_door"].includes(s.attributes.device_class) || /poort|gate|deur|door/i.test(`${s.entity_id} ${s.attributes.friendly_name ?? ""}`);
}

/** Light groups (HA groups, Hue rooms) would duplicate their members as one "all lights" candle. */
export const isGroup = (s: HaState) => Array.isArray(s.attributes.entity_id) || s.attributes.is_hue_group === true;

/** Switches that are just decorative lights (Christmas tree, string lights) belong on the map like lamps. */
const XMAS = /kerst|christmas|xmas/i;
/** Plugs expose settings as switches too (child lock, …); only the plug itself belongs on the map. */
const PLUG_SETTING = /child.?lock|backlight|indicator|led.?mode/i;
const xmasIcon = (s: HaState): "tree" | "garland" => (/boom|tree/i.test(`${s.entity_id} ${s.attributes.friendly_name ?? ""}`) ? "tree" : "garland");

const OFF_MEDIA = ["off", "standby", "unavailable", "unknown"];
const MOTION = ["motion", "occupancy", "presence"];
const OPENING = ["door", "window", "garage_door", "opening"];
const isTv = (s: HaState) => s.attributes.device_class === "tv" || /\btv\b|televis|bravia|chromecast|apple tv|shield|android tv|google tv|webos|\blg\b|oled/i.test(`${s.entity_id.replace(/_/g, " ")} ${s.attributes.friendly_name ?? ""}`);

function shortName(s: HaState, area: string): string {
  const full = String(s.attributes.friendly_name ?? s.entity_id.split(".")[1].replace(/_/g, " "));
  // "Keuken Spots" in area Keuken → "Spots"
  const stripped = full.toLowerCase().startsWith(area.toLowerCase() + " ") ? full.slice(area.length + 1) : full;
  const out = stripped.trim();
  return out.charAt(0).toUpperCase() + out.slice(1);
}

function roomFrom(id: string, label: string, floor: Floor, entities: string[], byId: Map<string, HaState>): MapRoom {
  const room: MapRoom = { id, label, floor, lights: [], media: [], motion: false, open: [], temperature: null };
  for (const eid of entities) {
    const s = byId.get(eid);
    if (!s || s.attributes.hidden) continue;
    const domain = eid.split(".")[0];
    const dc = s.attributes.device_class;
    if (domain === "light" && !isAccess(s) && !isGroup(s)) {
      room.lights.push({ id: eid, name: shortName(s, label), on: s.state === "on", unavailable: s.state === "unavailable" });
    } else if (domain === "switch" && XMAS.test(`${eid} ${s.attributes.friendly_name ?? ""}`) && !PLUG_SETTING.test(`${eid} ${s.attributes.friendly_name ?? ""}`)) {
      room.lights.push({ id: eid, name: shortName(s, label), on: s.state === "on", unavailable: s.state === "unavailable", icon: xmasIcon(s) });
    } else if (domain === "media_player") {
      const tv = isTv(s);
      room.media.push({
        id: eid, name: shortName(s, label), on: !OFF_MEDIA.includes(s.state), tv,
        // A TV that is off often drops off the network (LG webOS → "unavailable"); show it as off, wake-on-LAN turns it on.
        title: s.state === "playing" ? (s.attributes.media_title ?? s.attributes.app_name ?? null) : null, unavailable: s.state === "unavailable" && !tv,
      });
    } else if (domain === "binary_sensor" && MOTION.includes(dc)) {
      room.motion ||= s.state === "on";
    } else if (domain === "binary_sensor" && OPENING.includes(dc)) {
      if (s.state === "on") room.open.push(shortName(s, label));
    } else if (room.temperature === null && ((domain === "sensor" && dc === "temperature") || domain === "climate")) {
      const t = Number(domain === "climate" ? s.attributes.current_temperature : s.state);
      if (Number.isFinite(t)) room.temperature = Math.round(t * 10) / 10;
    }
  }
  room.lights = room.lights.slice(0, 8);
  room.media = room.media.slice(0, 3);
  return room;
}

type Member = { name: string; emoji?: string | null; color?: string | null };

/** person.* → who's home; matched to family members by first name for emoji/colour. */
function peopleFrom(states: HaState[], members: Member[]): MapPerson[] {
  return states.filter((s) => s.entity_id.startsWith("person.")).map((s) => {
    const name = String(s.attributes.friendly_name ?? s.entity_id.slice(7));
    const first = norm(name).split(" ")[0];
    const m = members.find((x) => norm(x.name).split(" ")[0] === first);
    const home = s.state === "home";
    const where = home ? "thuis" : s.state === "not_home" ? "weg" : s.state === "unknown" || s.state === "unavailable" ? "?" : s.state;
    return { name: m?.name ?? name, home, where, emoji: m?.emoji ?? null, color: m?.color ?? null };
  });
}

export function buildMap(states: HaState[], areas: HaArea[], explicit: Map<string, string>, members: Member[] = []): MapData {
  const byId = new Map(states.map((s) => [s.entity_id, s]));
  const perRoom = new Map<string, { label: string | null; entities: string[] }>();
  const elsewhere: MapRoom[] = [];
  for (const area of areas) {
    const roomId = roomFor(area, explicit);
    if (roomId) {
      const cur = perRoom.get(roomId) ?? { label: null, entities: [] };
      cur.label ??= area.name;
      cur.entities.push(...area.entities);
      perRoom.set(roomId, cur);
    } else if (explicit.get(area.id) !== "-" && explicit.get(area.name) !== "-") {
      const r = roomFrom(area.id, area.name, "gelijkvloers", area.entities, byId);
      if (r.lights.length || r.media.length || r.motion || r.open.length) elsewhere.push(r);
    }
  }
  const rooms = ROOMS.map((def) => {
    const hit = perRoom.get(def.id);
    return roomFrom(def.id, hit?.label ?? def.label, def.floor, hit?.entities ?? [], byId);
  });
  return { rooms, elsewhere, people: peopleFrom(states, members) };
}

/** Entities the map may toggle: lights, Christmas-light switches and media players placed on it. */
export function toggleable(map: MapData): Set<string> {
  return new Set([...map.rooms, ...map.elsewhere].flatMap((r) => [...r.lights, ...r.media].map((d) => d.id)));
}

/** Lights on the main floor (gelijkvloers) for "kaarsen uit": upstairs (sleeping kids), kelder and outside stay as they are. */
export const mainFloorLights = (map: MapData) => map.rooms.filter((r) => r.floor === "gelijkvloers").flatMap((r) => r.lights).filter((l) => !l.icon);

const st = (entity_id: string, state: string, attributes: Record<string, any> = {}): HaState => ({ entity_id, state, attributes });

/** Demo house: runs the real mapping on fake HA data. */
export function demoMap(members: Member[] = [], at = Date.now()): MapData {
  const walk = Math.floor(at / 20_000) % 3; // footprints wander between rooms
  const states = [
    st("light.keuken_spots", "on", { friendly_name: "Keuken spots" }),
    st("light.keuken_eiland", "off", { friendly_name: "Keuken eiland" }),
    st("light.eettafel", "on", { friendly_name: "Eettafel" }),
    st("light.living_staanlamp", "on", { friendly_name: "Staanlamp" }),
    st("light.living_plafond", "off", { friendly_name: "Plafond" }),
    st("light.living_alles", "on", { friendly_name: "Living lights", entity_id: ["light.living_staanlamp", "light.living_plafond"] }),
    st("switch.living_kerstboom", "on", { friendly_name: "Kerstboom lichtjes " }),
    st("switch.living_kerst_trap", "off", { friendly_name: "Kerstlichtjes trap" }),
    st("media_player.tv_living", "playing", { friendly_name: "TV", device_class: "tv", media_title: "Bluey" }),
    st("sensor.living_temp", "21.4", { device_class: "temperature" }),
    st("binary_sensor.living_motion", walk === 0 ? "on" : "off", { device_class: "motion" }),
    st("binary_sensor.keuken_motion", walk === 1 ? "on" : "off", { device_class: "motion" }),
    st("binary_sensor.overloop_motion", walk === 2 ? "on" : "off", { device_class: "motion" }),
    st("light.studio", "off", { friendly_name: "Bureaulamp" }),
    st("light.hal", "off", { friendly_name: "Hal" }),
    st("light.kamer1", "on", { friendly_name: "Nachtlampje" }),
    st("light.kamer2", "off", { friendly_name: "Plafond" }),
    st("media_player.tv_ouders", "off", { friendly_name: "TV slaapkamer", device_class: "tv" }),
    st("light.ouders", "off", { friendly_name: "Plafond" }),
    st("light.badkamer", "off", { friendly_name: "Spiegel" }),
    st("light.overloop", "off", { friendly_name: "Overloop" }),
    st("light.garage", "off", { friendly_name: "TL" }),
    st("binary_sensor.garagepoort", "off", { device_class: "garage_door", friendly_name: "Garagepoort" }),
    st("binary_sensor.terrasdeur", "on", { device_class: "door", friendly_name: "Terrasdeur" }),
    st("light.tuin", "on", { friendly_name: "Tuinverlichting" }),
    st("person.papa", "home", { friendly_name: members[0]?.name ?? "Papa" }),
    st("person.mama", "Werk", { friendly_name: members[1]?.name ?? "Mama" }),
  ];
  const areas: HaArea[] = [
    { id: "keuken", name: "Keuken", entities: ["light.keuken_spots", "light.keuken_eiland", "binary_sensor.keuken_motion"] },
    { id: "eetplaats", name: "Eetplaats", entities: ["light.eettafel"] },
    { id: "living_room", name: "Living", entities: ["light.living_staanlamp", "light.living_plafond", "light.living_alles", "switch.living_kerstboom", "switch.living_kerst_trap", "media_player.tv_living", "sensor.living_temp", "binary_sensor.living_motion", "binary_sensor.terrasdeur"] },
    { id: "studio", name: "Studio", entities: ["light.studio"] },
    { id: "hal", name: "Hal", entities: ["light.hal"] },
    { id: "kamer_1", name: "Slaapkamer 1", entities: ["light.kamer1"] },
    { id: "kamer_2", name: "Slaapkamer 2", entities: ["light.kamer2"] },
    { id: "bedroom", name: "Slaapkamer", entities: ["light.ouders", "media_player.tv_ouders"] },
    { id: "badkamer", name: "Badkamer", entities: ["light.badkamer"] },
    { id: "overloop", name: "Overloop", entities: ["light.overloop", "binary_sensor.overloop_motion"] },
    { id: "garage", name: "Garage", entities: ["light.garage", "binary_sensor.garagepoort"] },
    { id: "tuin", name: "Tuin", entities: ["light.tuin"] },
  ];
  return buildMap(states, areas, new Map(), members);
}
