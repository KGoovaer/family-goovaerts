// Belgian bin collections from the Recycle! app (Fost Plus). Public API, only the x-consumer header is needed.
// RECYCLE_POSTCODE, RECYCLE_STREET, RECYCLE_HOUSENUMBER

import { addDays, today } from "../dates.ts";

const API = "https://api.fostplus.be/recyclecms/public/v1";
const HEADERS = { "x-consumer": "recycleapp.be", Accept: "application/json" };

export type Pickup = { date: string; name: string; color: string };

type Address = { zipcodeId: string; streetId: string; houseNumber: string };

async function get(path: string, params: Record<string, string>, method = "GET"): Promise<{ items: any[] }> {
  const res = await fetch(`${API}/${path}?${new URLSearchParams(params)}`, { method, headers: HEADERS, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Recycle! ${path}: HTTP ${res.status}`);
  return res.json() as Promise<{ items: any[] }>;
}

export class Recycle {
  private address: Address | null = null;
  private postcode: string;
  private street: string;
  private houseNumber: string;
  constructor(postcode: string, street: string, houseNumber: string) {
    this.postcode = postcode;
    this.street = street;
    this.houseNumber = houseNumber;
  }

  static fromEnv(env = process.env): Recycle | null {
    const { RECYCLE_POSTCODE: pc, RECYCLE_STREET: st, RECYCLE_HOUSENUMBER: nr } = env;
    return pc && st && nr ? new Recycle(pc, st, nr) : null;
  }

  private async resolve(): Promise<Address> {
    if (this.address) return this.address;
    const zips = (await get("zipcodes", { q: this.postcode })).items.filter((z) => z.available !== false);
    if (!zips.length) throw new Error(`Recycle!: unknown postcode ${this.postcode}`);
    for (const zip of zips) {
      const streets = (await get("streets", { q: this.street.split(".").pop()!.trim(), zipcodes: zip.id }, "POST")).items;
      if (!streets.length) continue;
      const exact = streets.find((s) => String(s.name).toLowerCase().trim() === this.street.toLowerCase().trim());
      this.address = { zipcodeId: zip.id, streetId: (exact ?? streets[0]).id, houseNumber: this.houseNumber };
      return this.address;
    }
    throw new Error(`Recycle!: street ${this.street} not found in ${this.postcode}`);
  }

  async pickups(days = 21): Promise<Pickup[]> {
    const a = await this.resolve();
    const from = today();
    const body = await get("collections", { zipcodeId: a.zipcodeId, streetId: a.streetId, houseNumber: a.houseNumber, fromDate: from, untilDate: addDays(from, days), size: "100" });
    return parseCollections(body.items);
  }
}

export function parseCollections(items: any[]): Pickup[] {
  return items
    .filter((i) => i.type === "collection" && !i.exception?.replacedBy && i.fraction)
    .map((i) => ({
      date: String(i.timestamp).slice(0, 10),
      name: i.fraction.name?.nl ?? i.fraction.name?.en ?? "Afval",
      color: /^#[0-9a-f]{6}$/i.test(i.fraction.color ?? "") ? i.fraction.color : "#777777",
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function demoPickups(): Pickup[] {
  const t = today();
  return [
    { date: addDays(t, 1), name: "Restafval", color: "#7a7a7a" },
    { date: addDays(t, 1), name: "GFT", color: "#5a9e3a" },
    { date: addDays(t, 6), name: "PMD", color: "#2f6fc4" },
    { date: addDays(t, 13), name: "Papier-karton", color: "#c49a2f" },
  ];
}
