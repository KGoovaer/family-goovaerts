// Calendar-day helpers. "Today" is the local date in TZ (Europe/Brussels in the image), as YYYY-MM-DD.

export const TZ = process.env.TZ || "Europe/Brussels";

const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

export function dateOf(d: Date): string {
  return fmt.format(d);
}

export function today(now = new Date()): string {
  return dateOf(now);
}

export function isDate(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + "T00:00:00Z"));
}

export function addDays(date: string, n: number): string {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export function weekday(date: string): number {
  return ((new Date(date + "T12:00:00Z").getUTCDay() + 6) % 7) + 1;
}

/** Days from `from` until the next occurrence of month-day `md` (MM-DD), 0 = today. */
export function daysUntilAnnual(from: string, md: string): number {
  const year = Number(from.slice(0, 4));
  for (const y of [year, year + 1]) {
    let target = `${y}-${md}`;
    if (!isDate(target)) target = `${y}-${md === "02-29" ? "02-28" : md}`;
    const diff = Math.round((Date.parse(target) - Date.parse(from)) / 86_400_000);
    if (diff >= 0) return diff;
  }
  return 365;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}
