// Home Assistant REST API. HA_URL, HA_TOKEN (long-lived access token),
// HA_WEATHER_ENTITY (e.g. weather.forecast_home), HA_ENTITIES: comma list of lights/switches/scenes/scripts/
// covers shown as buttons on the "Huis" screen, optionally with a label: "light.keuken=Keuken,scene.film=Filmavond".

export type HaState = { entity_id: string; state: string; attributes: Record<string, any> };
export type Device = { id: string; name: string; domain: string; state: string; on: boolean };

const TOGGLE: Record<string, [string, string]> = {
  light: ["light", "toggle"], switch: ["switch", "toggle"], fan: ["fan", "toggle"], input_boolean: ["input_boolean", "toggle"],
  scene: ["scene", "turn_on"], script: ["script", "turn_on"], cover: ["cover", "toggle"], media_player: ["media_player", "media_play_pause"],
};

const AUTO_DOMAINS = ["light", "scene", "cover"];

/** Garage doors, gates and doors never go on the kids' wall unless listed explicitly in HA_ENTITIES. */
function isAccessCover(s: HaState): boolean {
  if (!s.entity_id.startsWith("cover.")) return false;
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
  constructor(base: string, token: string, entities: string | undefined) {
    this.base = base;
    this.token = token;
    this.entities = parseEntities(entities);
  }

  static fromEnv(env = process.env): HomeAssistant | null {
    return env.HA_URL && env.HA_TOKEN ? new HomeAssistant(env.HA_URL.replace(/\/$/, ""), env.HA_TOKEN, env.HA_ENTITIES) : null;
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

  /** Without HA_ENTITIES: every light, scene and cover (max 24), lights first. */
  private wallList(states: HaState[]): { id: string; label: string | null }[] {
    if (this.entities.length) return this.entities;
    return states
      .filter((s) => AUTO_DOMAINS.includes(s.entity_id.split(".")[0]) && s.state !== "unavailable" && !s.attributes.hidden && !isAccessCover(s))
      .sort((a, b) => AUTO_DOMAINS.indexOf(a.entity_id.split(".")[0]) - AUTO_DOMAINS.indexOf(b.entity_id.split(".")[0]) || String(a.attributes.friendly_name).localeCompare(String(b.attributes.friendly_name)))
      .slice(0, 24)
      .map((s) => ({ id: s.entity_id, label: null }));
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
