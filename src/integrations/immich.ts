// Photos from Immich: "on this day" photos for the home board, a random set for the screensaver.
// IMMICH_URL (e.g. http://immich-server.immich.svc.cluster.local:2283), IMMICH_API_KEY,
// optional IMMICH_ALBUM_ID: when set, every photo (on this day and random) comes from that album only.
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
    const year = Number(date.slice(0, 4));
    if (this.album) {
      // Memories span the whole library, so with an album pick its photos taken on this day in earlier years.
      return (await this.albumImages())
        .filter((p) => p.date && p.date.slice(5) === date.slice(5) && Number(p.date.slice(0, 4)) < year)
        .map((p) => ({ ...p, yearsAgo: year - Number(p.date!.slice(0, 4)) }))
        .sort((a, b) => a.yearsAgo! - b.yearsAgo!);
    }
    const memories = (await this.api(`/api/memories?for=${encodeURIComponent(date)}`)) as any[];
    return memories
      .filter((m) => m.type === "on_this_day")
      .flatMap((m) =>
        (m.assets ?? [])
          .filter((a: any) => a.type === "IMAGE")
          .map((a: any) => ({ id: a.id, date: String(a.localDateTime ?? a.fileCreatedAt ?? "").slice(0, 10) || null, yearsAgo: m.data?.year ? year - m.data.year : null })),
      );
  }

  /** Immich v3's album endpoint no longer lists assets: search by album instead. */
  private async albumImages(): Promise<Photo[]> {
    const out: Photo[] = [];
    for (let page: number | null = 1; page; ) {
      const { assets } = await this.api("/api/search/metadata", {
        method: "POST",
        body: JSON.stringify({ albumIds: [this.album], type: "IMAGE", size: 1000, page }),
      });
      out.push(...(assets.items as any[]).map(toPhoto));
      page = assets.nextPage ? Number(assets.nextPage) : null;
    }
    return out;
  }

  async random(count: number): Promise<Photo[]> {
    const filter = this.album ? { albumIds: [this.album] } : {};
    const assets = (await this.api("/api/search/random", { method: "POST", body: JSON.stringify({ ...filter, size: count, type: "IMAGE" }) })) as any[];
    return assets.map(toPhoto);
  }

  async thumbnail(id: string): Promise<Response> {
    if (!isAssetId(id)) throw new Error("bad asset id");
    return fetch(`${this.base}/api/assets/${id}/thumbnail?size=preview`, { headers: { "x-api-key": this.key }, signal: AbortSignal.timeout(20_000) });
  }
}

const toPhoto = (a: any): Photo => ({ id: a.id, date: String(a.localDateTime ?? "").slice(0, 10) || null, yearsAgo: null });
