// SQLite store. Config tables (members, chores, routines, rewards, countdowns) share a generic CRUD
// driven by FIELDS; activity tables (chore_done, routine_done, ledger, redemptions, notes, timers) have
// their own methods. Points are an append-only ledger: a member's balance is the sum of their entries.

import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { HttpError } from "./http.ts";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'child',
  color TEXT NOT NULL DEFAULT '#4f8a8b', emoji TEXT NOT NULL DEFAULT '🙂', birthday TEXT, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS chores (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, emoji TEXT NOT NULL DEFAULT '✅', points INTEGER NOT NULL DEFAULT 1,
  member_id INTEGER REFERENCES members(id) ON DELETE CASCADE, days TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS chore_done (
  chore_id INTEGER NOT NULL REFERENCES chores(id) ON DELETE CASCADE, date TEXT NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE, ledger_id INTEGER, at TEXT NOT NULL,
  PRIMARY KEY (chore_id, date)
);
CREATE TABLE IF NOT EXISTS routines (
  id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  part TEXT NOT NULL DEFAULT 'morning', title TEXT NOT NULL, emoji TEXT NOT NULL DEFAULT '⭐', days TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS routine_done (
  routine_id INTEGER NOT NULL REFERENCES routines(id) ON DELETE CASCADE, date TEXT NOT NULL, at TEXT NOT NULL,
  PRIMARY KEY (routine_id, date)
);
CREATE TABLE IF NOT EXISTS rewards (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, emoji TEXT NOT NULL DEFAULT '🎁', cost INTEGER NOT NULL DEFAULT 10,
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS redemptions (
  id INTEGER PRIMARY KEY, reward_id INTEGER REFERENCES rewards(id) ON DELETE SET NULL, title TEXT NOT NULL,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE, cost INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', ledger_id INTEGER, at TEXT NOT NULL, decided_at TEXT
);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY, member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS countdowns (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, date TEXT NOT NULL, emoji TEXT NOT NULL DEFAULT '🎉', sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', image TEXT, color TEXT NOT NULL DEFAULT '#fff4a8',
  author TEXT NOT NULL DEFAULT '', at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS timers (
  id INTEGER PRIMARY KEY, label TEXT NOT NULL, ends_at INTEGER NOT NULL, duration_ms INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS brief (
  id INTEGER PRIMARY KEY, text TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS asks (
  id INTEGER PRIMARY KEY, thread INTEGER, question TEXT NOT NULL, answer TEXT, status TEXT NOT NULL DEFAULT 'running',
  run_id TEXT, error TEXT, seen INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS map_spots (entity_id TEXT PRIMARY KEY, x REAL NOT NULL, y REAL NOT NULL);
`;

// --- generic config tables ---

type FieldType = "text" | "int" | "bool" | "date" | "md" | "days" | "color" | "enum" | "member";
type Field = { type: FieldType; required?: boolean; max?: number; values?: string[]; default?: unknown };

export const FIELDS = {
  members: {
    name: { type: "text", required: true, max: 40 },
    role: { type: "enum", values: ["parent", "child"], default: "child" },
    color: { type: "color", default: "#4f8a8b" },
    emoji: { type: "text", max: 8, default: "🙂" },
    birthday: { type: "date" },
    sort: { type: "int", default: 0 },
  },
  chores: {
    title: { type: "text", required: true, max: 80 },
    emoji: { type: "text", max: 8, default: "✅" },
    points: { type: "int", default: 1 },
    member_id: { type: "member" },
    days: { type: "days", default: "" },
    active: { type: "bool", default: true },
    sort: { type: "int", default: 0 },
  },
  routines: {
    member_id: { type: "member", required: true },
    part: { type: "enum", values: ["morning", "evening"], default: "morning" },
    title: { type: "text", required: true, max: 80 },
    emoji: { type: "text", max: 8, default: "⭐" },
    days: { type: "days", default: "" },
    sort: { type: "int", default: 0 },
  },
  rewards: {
    title: { type: "text", required: true, max: 80 },
    emoji: { type: "text", max: 8, default: "🎁" },
    cost: { type: "int", default: 10 },
    active: { type: "bool", default: true },
    sort: { type: "int", default: 0 },
  },
  countdowns: {
    title: { type: "text", required: true, max: 80 },
    date: { type: "date", required: true },
    emoji: { type: "text", max: 8, default: "🎉" },
    sort: { type: "int", default: 0 },
  },
} satisfies Record<string, Record<string, Field>>;

export type Table = keyof typeof FIELDS;
export const isTable = (t: string): t is Table => Object.hasOwn(FIELDS, t);
export type Row = Record<string, unknown> & { id: number };

const now = () => new Date().toISOString();

export type Member = { id: number; name: string; role: "parent" | "child"; color: string; emoji: string; birthday: string | null; sort: number };
export type Chore = { id: number; title: string; emoji: string; points: number; member_id: number | null; days: string; active: number; sort: number };
export type Routine = { id: number; member_id: number; part: "morning" | "evening"; title: string; emoji: string; days: string; sort: number };
export type Note = { id: number; kind: "text" | "drawing"; text: string; image: string | null; color: string; author: string; at: string };
export type Timer = { id: number; label: string; ends_at: number; duration_ms: number };
export type Ask = { id: number; thread: number | null; question: string; answer: string | null; status: "running" | "waiting" | "done" | "failed"; run_id: string | null; error: string | null; seen: number; at: string };

/** Seed roster used when DATA_DIR/family.json is absent. Real names stay out of git. */
const DEFAULT_FAMILY = [
  { name: "Papa", role: "parent", color: "#3d6fb6", emoji: "🧔" },
  { name: "Mama", role: "parent", color: "#c8507a", emoji: "👩" },
  { name: "Kind 1", role: "child", color: "#e8892b", emoji: "🦊" },
  { name: "Kind 2", role: "child", color: "#3f9a5b", emoji: "🐢" },
];

export class Store {
  db: DatabaseSync;

  constructor(dataDir: string | ":memory:") {
    let file = ":memory:";
    if (dataDir !== ":memory:") {
      mkdirSync(dataDir, { recursive: true });
      file = join(dataDir, "family.db");
    }
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    if (this.count("members") === 0) this.seed(dataDir === ":memory:" ? null : join(dataDir, "family.json"));
  }

  private count(table: string): number {
    return Number((this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
  }

  /** First boot: roster from family.json (if present) plus a few example chores/routines/rewards. */
  private seed(familyFile: string | null): void {
    let family: Record<string, unknown>[] = DEFAULT_FAMILY;
    if (familyFile && existsSync(familyFile)) {
      const parsed = JSON.parse(readFileSync(familyFile, "utf8"));
      if (Array.isArray(parsed?.members)) family = parsed.members;
    }
    family.forEach((m, i) => this.create("members", { ...m, sort: i }));
    const kids = this.members().filter((m) => m.role === "child");
    for (const kid of kids) {
      this.create("chores", { title: "Bed opmaken", emoji: "🛏️", points: 1, member_id: kid.id });
      this.create("chores", { title: "Tafel dekken", emoji: "🍽️", points: 2, member_id: kid.id, days: "1,3,5" });
      for (const [i, [title, emoji]] of [["Aankleden", "👕"], ["Ontbijten", "🥣"], ["Tanden poetsen", "🪥"], ["Boekentas klaar", "🎒"]].entries())
        this.create("routines", { member_id: kid.id, part: "morning", title, emoji, sort: i });
      for (const [i, [title, emoji]] of [["Pyjama aan", "🩳"], ["Tanden poetsen", "🪥"], ["Lezen", "📖"]].entries())
        this.create("routines", { member_id: kid.id, part: "evening", title, emoji, sort: i });
    }
    this.create("chores", { title: "Vaatwasser uitladen", emoji: "🧽", points: 3, days: "" });
    this.create("rewards", { title: "Extra schermtijd (30 min)", emoji: "📺", cost: 10 });
    this.create("rewards", { title: "Kies het avondeten", emoji: "🍕", cost: 20 });
    this.create("rewards", { title: "Later opblijven", emoji: "🌙", cost: 25 });
  }

  // --- generic CRUD ---

  list(table: Table): Row[] {
    return this.db.prepare(`SELECT * FROM ${table} ORDER BY sort, id`).all() as Row[];
  }

  get(table: Table, id: number): Row | undefined {
    return this.db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row | undefined;
  }

  private clean(table: Table, input: Record<string, unknown>, existing?: Row): Record<string, string | number | null> {
    const out: Record<string, string | number | null> = {};
    for (const [key, f] of Object.entries(FIELDS[table]) as [string, Field][]) {
      const raw = input[key] !== undefined ? input[key] : existing ? existing[key] : f.default;
      out[key] = cleanValue(key, f, raw, this);
    }
    return out;
  }

  create(table: Table, input: Record<string, unknown>): Row {
    const v = this.clean(table, input);
    const keys = Object.keys(v);
    const r = this.db
      .prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`)
      .run(...Object.values(v));
    return this.get(table, Number(r.lastInsertRowid))!;
  }

  update(table: Table, id: number, input: Record<string, unknown>): Row {
    const existing = this.get(table, id);
    if (!existing) throw new HttpError(404, "Not found");
    const v = this.clean(table, input, existing);
    this.db.prepare(`UPDATE ${table} SET ${Object.keys(v).map((k) => `${k} = ?`).join(",")} WHERE id = ?`).run(...Object.values(v), id);
    return this.get(table, id)!;
  }

  remove(table: Table, id: number): void {
    this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
  }

  members(): Member[] {
    return this.list("members") as unknown as Member[];
  }

  member(id: number): Member | undefined {
    return this.get("members", id) as unknown as Member | undefined;
  }

  // --- points ---

  addLedger(memberId: number, delta: number, reason: string): number {
    return Number(this.db.prepare("INSERT INTO ledger (member_id, delta, reason, at) VALUES (?, ?, ?, ?)").run(memberId, delta, reason, now()).lastInsertRowid);
  }

  balances(): Map<number, { balance: number; pending: number }> {
    const out = new Map<number, { balance: number; pending: number }>();
    for (const m of this.members()) out.set(m.id, { balance: 0, pending: 0 });
    for (const r of this.db.prepare("SELECT member_id, SUM(delta) AS s FROM ledger GROUP BY member_id").all() as { member_id: number; s: number }[])
      out.get(r.member_id) && (out.get(r.member_id)!.balance = Number(r.s));
    for (const r of this.db.prepare("SELECT member_id, SUM(cost) AS s FROM redemptions WHERE status = 'pending' GROUP BY member_id").all() as { member_id: number; s: number }[])
      out.get(r.member_id) && (out.get(r.member_id)!.pending = Number(r.s));
    return out;
  }

  ledger(memberId: number, limit = 50) {
    return this.db.prepare("SELECT * FROM ledger WHERE member_id = ? ORDER BY id DESC LIMIT ?").all(memberId, limit);
  }

  adjustPoints(memberId: number, delta: number, reason: string): void {
    if (!this.member(memberId)) throw new HttpError(404, "Unknown member");
    this.addLedger(memberId, delta, reason || (delta >= 0 ? "Bonus" : "Correctie"));
  }

  // --- chores ---

  chores(): Chore[] {
    return this.list("chores") as unknown as Chore[];
  }

  choreDone(date: string): Map<number, { member_id: number; at: string }> {
    const rows = this.db.prepare("SELECT chore_id, member_id, at FROM chore_done WHERE date = ?").all(date) as { chore_id: number; member_id: number; at: string }[];
    return new Map(rows.map((r) => [r.chore_id, r]));
  }

  completeChore(choreId: number, memberId: number, date: string): void {
    const chore = this.get("chores", choreId) as unknown as Chore | undefined;
    if (!chore) throw new HttpError(404, "Unknown chore");
    if (chore.member_id !== null && chore.member_id !== memberId) throw new HttpError(400, "This chore belongs to someone else");
    if (!this.member(memberId)) throw new HttpError(404, "Unknown member");
    if (this.choreDone(date).has(choreId)) return;
    const ledgerId = chore.points ? this.addLedger(memberId, chore.points, `${chore.emoji} ${chore.title}`) : null;
    this.db.prepare("INSERT INTO chore_done (chore_id, date, member_id, ledger_id, at) VALUES (?, ?, ?, ?, ?)").run(choreId, date, memberId, ledgerId, now());
  }

  /** Undo keeps the ledger append-only: the award is reversed with a negative entry. */
  uncompleteChore(choreId: number, date: string): void {
    const done = this.db.prepare("SELECT * FROM chore_done WHERE chore_id = ? AND date = ?").get(choreId, date) as { member_id: number; ledger_id: number | null } | undefined;
    if (!done) return;
    const chore = this.get("chores", choreId) as unknown as Chore;
    if (done.ledger_id) {
      const entry = this.db.prepare("SELECT delta FROM ledger WHERE id = ?").get(done.ledger_id) as { delta: number } | undefined;
      if (entry) this.addLedger(done.member_id, -entry.delta, `↩︎ ${chore.title}`);
    }
    this.db.prepare("DELETE FROM chore_done WHERE chore_id = ? AND date = ?").run(choreId, date);
  }

  // --- routines ---

  routines(): Routine[] {
    return this.list("routines") as unknown as Routine[];
  }

  routineDone(date: string): Set<number> {
    return new Set((this.db.prepare("SELECT routine_id FROM routine_done WHERE date = ?").all(date) as { routine_id: number }[]).map((r) => r.routine_id));
  }

  setRoutine(routineId: number, date: string, done: boolean): void {
    if (!this.get("routines", routineId)) throw new HttpError(404, "Unknown routine item");
    if (done) this.db.prepare("INSERT OR IGNORE INTO routine_done (routine_id, date, at) VALUES (?, ?, ?)").run(routineId, date, now());
    else this.db.prepare("DELETE FROM routine_done WHERE routine_id = ? AND date = ?").run(routineId, date);
  }

  // --- rewards ---

  redemptions(status?: string) {
    return status
      ? this.db.prepare("SELECT * FROM redemptions WHERE status = ? ORDER BY id DESC").all(status)
      : this.db.prepare("SELECT * FROM redemptions ORDER BY id DESC LIMIT 100").all();
  }

  requestReward(rewardId: number, memberId: number) {
    const reward = this.get("rewards", rewardId) as { title: string; emoji: string; cost: number; active: number } | undefined;
    if (!reward || !reward.active) throw new HttpError(404, "Unknown reward");
    const b = this.balances().get(memberId);
    if (!b) throw new HttpError(404, "Unknown member");
    if (b.balance - b.pending < reward.cost) throw new HttpError(400, "Niet genoeg punten");
    const r = this.db
      .prepare("INSERT INTO redemptions (reward_id, title, member_id, cost, at) VALUES (?, ?, ?, ?, ?)")
      .run(rewardId, `${reward.emoji} ${reward.title}`, memberId, reward.cost, now());
    return this.db.prepare("SELECT * FROM redemptions WHERE id = ?").get(Number(r.lastInsertRowid));
  }

  decideReward(id: number, approve: boolean) {
    const r = this.db.prepare("SELECT * FROM redemptions WHERE id = ?").get(id) as { status: string; member_id: number; cost: number; title: string } | undefined;
    if (!r) throw new HttpError(404, "Unknown request");
    if (r.status !== "pending") throw new HttpError(400, "Already decided");
    const ledgerId = approve ? this.addLedger(r.member_id, -r.cost, r.title) : null;
    this.db.prepare("UPDATE redemptions SET status = ?, ledger_id = ?, decided_at = ? WHERE id = ?").run(approve ? "approved" : "rejected", ledgerId, now(), id);
    return this.db.prepare("SELECT * FROM redemptions WHERE id = ?").get(id);
  }

  // --- notes ---

  notes(): Note[] {
    // Newest first; changing a note hangs it up again, so it counts as new.
    return this.db.prepare("SELECT * FROM notes ORDER BY at DESC, id DESC LIMIT 30").all() as Note[];
  }

  addNote(n: { kind: "text" | "drawing"; text: string; image: string | null; color: string; author: string }): Note {
    const r = this.db.prepare("INSERT INTO notes (kind, text, image, color, author, at) VALUES (?, ?, ?, ?, ?, ?)").run(n.kind, n.text, n.image, n.color, n.author, now());
    return this.db.prepare("SELECT * FROM notes WHERE id = ?").get(Number(r.lastInsertRowid)) as Note;
  }

  /** Rewrites a note in place (the wall's "edit this drawing"); null when it doesn't exist (any more). */
  updateNote(id: number, n: { kind: "text" | "drawing"; text: string; image: string | null; color: string; author: string }): Note | null {
    const r = this.db.prepare("UPDATE notes SET kind = ?, text = ?, image = ?, color = ?, author = ?, at = ? WHERE id = ?").run(n.kind, n.text, n.image, n.color, n.author, now(), id);
    return r.changes ? (this.db.prepare("SELECT * FROM notes WHERE id = ?").get(id) as Note) : null;
  }

  removeNote(id: number): void {
    this.db.prepare("DELETE FROM notes WHERE id = ?").run(id);
  }

  // --- timers ---

  timers(): Timer[] {
    return this.db.prepare("SELECT * FROM timers ORDER BY ends_at").all() as Timer[];
  }

  addTimer(label: string, durationMs: number): Timer {
    const r = this.db.prepare("INSERT INTO timers (label, ends_at, duration_ms) VALUES (?, ?, ?)").run(label, Date.now() + durationMs, durationMs);
    return this.db.prepare("SELECT * FROM timers WHERE id = ?").get(Number(r.lastInsertRowid)) as Timer;
  }

  removeTimer(id: number): void {
    this.db.prepare("DELETE FROM timers WHERE id = ?").run(id);
  }

  // --- brief ---

  brief(): { text: string; source: string; at: string } | null {
    return (this.db.prepare("SELECT text, source, at FROM brief ORDER BY id DESC LIMIT 1").get() as { text: string; source: string; at: string }) ?? null;
  }

  setBrief(text: string, source: string): void {
    this.db.prepare("INSERT INTO brief (text, source, at) VALUES (?, ?, ?)").run(text, source, now());
    this.db.prepare("DELETE FROM brief WHERE id NOT IN (SELECT id FROM brief ORDER BY id DESC LIMIT 30)").run();
  }

  // --- asks (Vraag Hermes); a follow-up's thread is the id of the first question ---

  asks(limit = 60): Ask[] {
    return this.db.prepare("SELECT * FROM asks ORDER BY id DESC LIMIT ?").all(limit) as Ask[];
  }

  ask(id: number): Ask | undefined {
    return this.db.prepare("SELECT * FROM asks WHERE id = ?").get(id) as Ask | undefined;
  }

  thread(threadId: number): Ask[] {
    return this.db.prepare("SELECT * FROM asks WHERE id = ? OR thread = ? ORDER BY id").all(threadId, threadId) as Ask[];
  }

  addAsk(question: string, thread: number | null): Ask {
    const r = this.db.prepare("INSERT INTO asks (thread, question, at) VALUES (?, ?, ?)").run(thread, question, now());
    return this.ask(Number(r.lastInsertRowid))!;
  }

  updateAsk(id: number, f: Partial<Pick<Ask, "answer" | "status" | "run_id" | "error">>): void {
    const keys = Object.keys(f) as (keyof typeof f)[];
    if (!keys.length) return;
    this.db.prepare(`UPDATE asks SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => f[k] ?? null), id);
  }

  markAsksSeen(): void {
    this.db.prepare("UPDATE asks SET seen = 1 WHERE status IN ('done', 'failed')").run();
  }

  removeThread(threadId: number): void {
    this.db.prepare("DELETE FROM asks WHERE id = ? OR thread = ?").run(threadId, threadId);
  }

  // --- settings ---

  setting(key: string): string | null {
    return (this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
  }

  setSetting(key: string, value: string): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  // --- Kaart: where a parent dragged each device (metres on its floor plan) ---

  mapSpots(): Record<string, [number, number]> {
    const rows = this.db.prepare("SELECT entity_id, x, y FROM map_spots").all() as { entity_id: string; x: number; y: number }[];
    return Object.fromEntries(rows.map((r) => [r.entity_id, [r.x, r.y]]));
  }

  /** null → back to the automatic layout. */
  setMapSpot(entityId: string, spot: [number, number] | null): void {
    if (!spot) this.db.prepare("DELETE FROM map_spots WHERE entity_id = ?").run(entityId);
    else this.db.prepare("INSERT INTO map_spots (entity_id, x, y) VALUES (?, ?, ?) ON CONFLICT(entity_id) DO UPDATE SET x = excluded.x, y = excluded.y").run(entityId, ...spot);
  }
}

function cleanValue(key: string, f: Field, raw: unknown, store: Store): string | number | null {
  const empty = raw === undefined || raw === null || raw === "";
  if (empty) {
    if (f.required) throw new HttpError(400, `${key} is required`);
    if (f.type === "bool") return 0;
    if (f.type === "int") return 0;
    if (f.type === "days" || f.type === "text") return "";
    return null;
  }
  switch (f.type) {
    case "text": {
      const s = String(raw).trim().slice(0, f.max ?? 200);
      if (f.required && !s) throw new HttpError(400, `${key} is required`);
      return s;
    }
    case "int": {
      const n = Math.round(Number(raw));
      if (!Number.isFinite(n) || Math.abs(n) > 100_000) throw new HttpError(400, `${key} must be a number`);
      return n;
    }
    case "bool":
      return raw === true || raw === 1 || raw === "1" || raw === "true" ? 1 : 0;
    case "date": {
      const s = String(raw);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new HttpError(400, `${key} must be YYYY-MM-DD`);
      return s;
    }
    case "md":
      return String(raw);
    case "days": {
      const days = [...new Set((Array.isArray(raw) ? raw : String(raw).split(",")).map((d) => Number(String(d).trim())))]
        .filter((d) => Number.isInteger(d) && d >= 1 && d <= 7)
        .sort();
      return days.length === 7 ? "" : days.join(",");
    }
    case "color": {
      const s = String(raw);
      if (!/^#[0-9a-fA-F]{6}$/.test(s)) throw new HttpError(400, `${key} must be #rrggbb`);
      return s;
    }
    case "enum": {
      const s = String(raw);
      if (!f.values!.includes(s)) throw new HttpError(400, `${key} must be one of ${f.values!.join(", ")}`);
      return s;
    }
    case "member": {
      const n = Number(raw);
      if (!Number.isInteger(n) || !store.member(n)) throw new HttpError(400, `${key}: unknown member`);
      return n;
    }
  }
}
