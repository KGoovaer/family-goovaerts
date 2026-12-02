// Photos from Immich: "on this day" memories for the home board, a random set for the screensaver.
// IMMICH_URL (e.g. http://immich-server.immich.svc.cluster.local:2283), IMMICH_API_KEY,
// optional IMMICH_ALBUM_ID to limit the screensaver to one curated album.
// Thumbnails are proxied (/api/photos/:id) so the API key never reaches the tablet.

export type Photo = { id: string; date: string | null; yearsAgo: number | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isAssetId = (v: string) => UUID.test(v);

export class Immich {
  private base: string;
  private key: string;
  private album: string | null;
  constructor(base: string, key: string, album: string | null) {
    this.base = base;
    this.key = key;
    this.album = album;
  }

  static fromEnv(env = process.env): Immich | null {
    return env.IMMICH_URL && env.IMMICH_API_KEY ? new Immich(env.IMMICH_URL.replace(/\/$/, ""), env.IMMICH_API_KEY, env.IMMICH_ALBUM_ID || null) : null;
  }

  private async api(path: string, init: RequestInit = {}): Promise<any> {
    const res = await fetch(this.base + path, {
      ...init,
      headers: { "x-api-key": this.key, Accept: "application/json", "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`Immich ${path.split("?")[0]}: HTTP ${res.status}`);
    return res.json();
  }

  /** `date` is the local day (YYYY-MM-DD): Immich v3 rejects a full timestamp in `for`. */
  async onThisDay(date: string): Promise<Photo[]> {
    const memories = (await this.api(`/api/memories?for=${encodeURIComponent(date)}`)) as any[];
    const year = Number(date.slice(0, 4));
    return memories
      .filter((m) => m.type === "on_this_day")
      .flatMap((m) =>
        (m.assets ?? [])
          .filter((a: any) => a.type === "IMAGE")
          .map((a: any) => ({ id: a.id, date: String(a.localDateTime ?? a.fileCreatedAt ?? "").slice(0, 10) || null, yearsAgo: m.data?.year ? year - m.data.year : null })),
      );
  }

  async random(count: number): Promise<Photo[]> {
    if (this.album) {
      const album = await this.api(`/api/albums/${this.album}`);
      const images = (album.assets as any[]).filter((a) => a.type === "IMAGE");
      for (let i = images.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [images[i], images[j]] = [images[j], images[i]];
      }
      return images.slice(0, count).map((a) => ({ id: a.id, date: String(a.localDateTime ?? "").slice(0, 10) || null, yearsAgo: null }));
    }
    const assets = (await this.api("/api/search/random", { method: "POST", body: JSON.stringify({ size: count, type: "IMAGE" }) })) as any[];
    return assets.map((a) => ({ id: a.id, date: String(a.localDateTime ?? "").slice(0, 10) || null, yearsAgo: null }));
  }

  async thumbnail(id: string): Promise<Response> {
    if (!isAssetId(id)) throw new Error("bad asset id");
    return fetch(`${this.base}/api/assets/${id}/thumbnail?size=preview`, { headers: { "x-api-key": this.key }, signal: AbortSignal.timeout(20_000) });
  }
}
