// Home Assistant REST API. HA_URL, HA_TOKEN (long-lived access token),
// HA_WEATHER_ENTITY (e.g. weather.forecast_home), HA_ENTITIES: comma list of lights/switches/scenes/scripts/
// covers shown as buttons on the "Huis" screen, optionally with a label: "light.keuken=Keuken,scene.film=Filmavond".
// HA_EXTRA_ENTITIES: same format, added after the automatic lights/scenes (e.g. switches such as Christmas lights);
// ignored when HA_ENTITIES is set.
// HA_MAP_AREAS: area → room overrides for the "Kaart" house map (see house-map.ts).
// HA_MUSIC_PLAYERS: speakers on the "Muziek" screen (see music.ts).

import { musicService, speakers, type Speaker } from "./music.ts";
import { AREAS_TEMPLATE, buildMap, mainFloorLights, parseAreaMap, toggleable, type HaArea, type MapData } from "./house-map.ts";

export type HaState = { entity_id: string; state: string; attributes: Record<string, any> };
export type Device = { id: string; name: string; domain: string; state: string; on: boolean };

const TOGGLE: Record<string, [string, string]> = {
  light: ["light", "toggle"], switch: ["switch", "toggle"], fan: ["fan", "toggle"], input_boolean: ["input_boolean", "toggle"],
  scene: ["scene", "turn_on"], script: ["script", "turn_on"], cover: ["cover", "toggle"], media_player: ["media_player", "media_play_pause"],
};

const AUTO_DOMAINS = ["light", "scene"];

/** Garage doors, gates and doors (often relays exposed as lights) never go on the kids' wall unless listed in HA_ENTITIES. */
function isAccessCover(s: HaState): boolean {
  return ["garage", "gate", "door"].includes(s.attributes.device_class) || /garage|poort|gate|deur|door/i.test(`${s.entity_id} ${s.attributes.friendly_name ?? ""}`);
}

export function parseEntities(v: string | undefined): { id: string; label: string | null }[] {
  return (v ?? "").split(",").map((s) => s.trim()).filter(Boolean).map((s) => {
    const [id, label] = s.split("=").map((x) => x.trim());
    return { id, label: label || null };
  }).filter((e) => /^[a-z_]+\.[a-z0-9_]+$/.test(e.id));
}

export class HomeAssistant {
  readonly entities: { id: string; label: string | null }[];
  private base: string;
  private token: string;
  private allowed = new Set<string>();
  private onMap = new Set<string>();
  private lastMap: MapData | null = null;
  private areaMap: Map<string, string>;
  private players: { id: string; label: string | null }[];
  private extra: { id: string; label: string | null }[];
  constructor(base: string, token: string, entities: string | undefined, areaMap?: string, players?: string, extra?: string) {
    this.base = base;
    this.token = token;
    this.entities = parseEntities(entities);
    this.areaMap = parseAreaMap(areaMap);
    this.players = parseEntities(players);
    this.extra = parseEntities(extra);
  }

  static fromEnv(env = process.env): HomeAssistant | null {
    return env.HA_URL && env.HA_TOKEN ? new HomeAssistant(env.HA_URL.replace(/\/$/, ""), env.HA_TOKEN, env.HA_ENTITIES, env.HA_MAP_AREAS, env.HA_MUSIC_PLAYERS, env.HA_EXTRA_ENTITIES) : null;
  }

  private async api(path: string, init: RequestInit = {}): Promise<any> {
    const res = await fetch(this.base + path, {
      ...init,
      headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Home Assistant ${path.split("?")[0]}: HTTP ${res.status}`);
    return res.json();
  }

  state(entity: string): Promise<HaState> {
    return this.api(`/api/states/${entity}`);
  }

  async forecast(entity: string): Promise<any[]> {
    const r = await this.api("/api/services/weather/get_forecasts?return_response", { method: "POST", body: JSON.stringify({ entity_id: entity, type: "daily" }) });
    return r.service_response?.[entity]?.forecast ?? [];
  }

  /** First weather.* entity, used when HA_WEATHER_ENTITY isn't set. */
  async weatherEntity(): Promise<string | null> {
    const states = (await this.api("/api/states")) as HaState[];
    return states.find((s) => s.entity_id.startsWith("weather."))?.entity_id ?? null;
  }

  /** Without HA_ENTITIES: lights and scenes (max 24), lights first, then HA_EXTRA_ENTITIES. Covers only when listed explicitly. */
  private wallList(states: HaState[]): { id: string; label: string | null }[] {
    if (this.entities.length) return this.entities;
    const auto = states
      .filter((s) => AUTO_DOMAINS.includes(s.entity_id.split(".")[0]) && s.state !== "unavailable" && !s.attributes.hidden && !isAccessCover(s))
      .sort((a, b) => AUTO_DOMAINS.indexOf(a.entity_id.split(".")[0]) - AUTO_DOMAINS.indexOf(b.entity_id.split(".")[0]) || String(a.attributes.friendly_name).localeCompare(String(b.attributes.friendly_name)))
      .slice(0, 24)
      .map((s) => ({ id: s.entity_id, label: null as string | null }));
    return [...auto, ...this.extra.filter((e) => !auto.some((a) => a.id === e.id))];
  }

  async devices(): Promise<Device[]> {
    const states = (await this.api("/api/states")) as HaState[];
    const byId = new Map(states.map((s) => [s.entity_id, s]));
    this.allowed = new Set(this.wallList(states).map((e) => e.id));
    return this.wallList(states).map(({ id, label }) => {
      const s = byId.get(id);
      return {
        id, domain: id.split(".")[0], name: label ?? s?.attributes.friendly_name ?? id,
        state: s?.state ?? "unavailable", on: ["on", "open", "playing"].includes(s?.state ?? ""),
      };
    });
  }

  async toggle(id: string): Promise<void> {
    const listed = this.entities.length ? this.entities.some((e) => e.id === id) : this.allowed.has(id);
    if (!listed) throw new Error("entity not on the wall list");
    const [domain, service] = TOGGLE[id.split(".")[0]] ?? ["homeassistant", "toggle"];
    await this.api(`/api/services/${domain}/${service}`, { method: "POST", body: JSON.stringify({ entity_id: id }) });
  }

  /** The house map: states + areas (one template call). Remembers what the map may toggle. */
  async map(members: { name: string; emoji?: string | null; color?: string | null }[] = []): Promise<MapData> {
    const [states, areas] = await Promise.all([
      this.api("/api/states") as Promise<HaState[]>,
      this.api("/api/template", { method: "POST", body: JSON.stringify({ template: AREAS_TEMPLATE }) }) as Promise<HaArea[]>,
    ]);
    const map = buildMap(states, Array.isArray(areas) ? areas : [], this.areaMap, members);
    this.onMap = toggleable(map);
    this.lastMap = map;
    return map;
  }

  /** Lights, Christmas-light switches and media players shown on the map. Media players get an explicit turn_on/turn_off (not play/pause):
   *  HA's toggle does nothing on a TV that is off and "unavailable", turn_on fires its wake-on-LAN automation. */
  async toggleOnMap(id: string): Promise<void> {
    const domain = id.split(".")[0];
    if (!this.onMap.has(id) || !["light", "switch", "media_player"].includes(domain)) throw new Error("entity not on the map");
    let service = "toggle";
    if (domain === "media_player") {
      const on = this.lastMap && [...this.lastMap.rooms, ...this.lastMap.elsewhere].flatMap((r) => r.media).find((m) => m.id === id)?.on;
      service = on ? "turn_off" : "turn_on";
    }
    await this.api(`/api/services/${domain}/${service}`, { method: "POST", body: JSON.stringify({ entity_id: id }) });
  }

  /** The speakers on the "Muziek" screen, with their Sonos favourites. */
  async music(): Promise<Speaker[]> {
    return speakers((await this.api("/api/states")) as HaState[], this.players);
  }

  /** One control from the wall; only speakers on the Muziek screen and only their own favourites. */
  async musicControl(id: string, action: string, value: unknown): Promise<void> {
    const sp = (await this.music()).find((s) => s.id === id);
    if (!sp) throw new Error("speaker not on the music screen");
    const { service, data } = musicService(sp, action, value);
    await this.api(`/api/services/media_player/${service}`, { method: "POST", body: JSON.stringify(data) });
  }

  /** "Kaarsen beneden uit": every main-floor light on the map off in one call (never door relays, they're not on it). */
  async allLightsOff(): Promise<void> {
    const ids = mainFloorLights(await this.map()).filter((l) => l.on).map((l) => l.id);
    if (ids.length) await this.api("/api/services/light/turn_off", { method: "POST", body: JSON.stringify({ entity_id: ids }) });
  }
}

export function demoDevices(): Device[] {
  return [
    { id: "light.keuken", name: "Keuken", domain: "light", state: "on", on: true },
    { id: "light.living", name: "Living", domain: "light", state: "off", on: false },
    { id: "light.tuin", name: "Tuin", domain: "light", state: "off", on: false },
    { id: "scene.filmavond", name: "Filmavond", domain: "scene", state: "scening", on: false },
    { id: "cover.rolluik_living", name: "Rolluik living", domain: "cover", state: "open", on: true },
  ];
}
