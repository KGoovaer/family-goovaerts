// Tiny TTL cache so the wall polling every minute doesn't hammer Google, Immich, Recycle!, etc.
// On upstream failure the last good value is served (stale) so the board keeps showing something.

type Entry<T> = { value: T; at: number };

export class TtlCache {
  private entries = new Map<string, Entry<unknown>>();
  private inflight = new Map<string, Promise<unknown>>();

  async get<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key) as Entry<T> | undefined;
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const pending = this.inflight.get(key) as Promise<T> | undefined;
    if (pending) return pending;
    const p = load()
      .then((value) => {
        this.entries.set(key, { value, at: Date.now() });
        return value;
      })
      .catch((err) => {
        if (hit) {
          console.warn(`${key}: serving stale value: ${(err as Error).message}`);
          return hit.value;
        }
        throw err;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  clear(prefix = ""): void {
    for (const k of this.entries.keys()) if (k.startsWith(prefix)) this.entries.delete(k);
  }
}
