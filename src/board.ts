// Today's per-person view: which chores and routine items are due, what's done, points. Pure over the Store.

import type { Chore, Routine, Store } from "./db.ts";
import { addDays, daysUntilAnnual, weekday } from "./dates.ts";

export function dueOn(days: string, date: string): boolean {
  return days === "" || days.split(",").map(Number).includes(weekday(date));
}

/** Morning items are shown until noon, evening items after; both visible in the detail view. */
export function currentPart(hour: number): "morning" | "evening" {
  return hour < 12 ? "morning" : "evening";
}

export type ChoreView = { id: number; title: string; emoji: string; points: number; shared: boolean; done: boolean; doneBy: number | null };
export type RoutineView = { id: number; title: string; emoji: string; part: "morning" | "evening"; done: boolean };

export function peopleToday(store: Store, date: string) {
  const members = store.members();
  const chores = store.chores().filter((c) => c.active && dueOn(c.days, date));
  const choreDone = store.choreDone(date);
  const routines = store.routines().filter((r) => dueOn(r.days, date));
  const routineDone = store.routineDone(date);
  const balances = store.balances();

  const choreView = (c: Chore): ChoreView => {
    const d = choreDone.get(c.id);
    return { id: c.id, title: c.title, emoji: c.emoji, points: c.points, shared: c.member_id === null, done: Boolean(d), doneBy: d?.member_id ?? null };
  };
  const routineView = (r: Routine): RoutineView => ({ id: r.id, title: r.title, emoji: r.emoji, part: r.part, done: routineDone.has(r.id) });

  return {
    people: members.map((m) => {
      const own = chores.filter((c) => c.member_id === m.id).map(choreView);
      const rts = routines.filter((r) => r.member_id === m.id).map(routineView);
      const total = own.length + rts.length;
      const done = own.filter((c) => c.done).length + rts.filter((r) => r.done).length;
      const b = balances.get(m.id) ?? { balance: 0, pending: 0 };
      return {
        id: m.id, name: m.name, role: m.role, color: m.color, emoji: m.emoji,
        points: b.balance, pendingPoints: b.pending,
        chores: own, routines: rts, progress: { done, total },
      };
    }),
    shared: chores.filter((c) => c.member_id === null).map(choreView),
  };
}

export type Countdown = { title: string; emoji: string; date: string; days: number; kind: "countdown" | "birthday" };

export function countdowns(store: Store, from: string, horizon = 120): Countdown[] {
  const out: Countdown[] = [];
  for (const c of store.list("countdowns") as unknown as { title: string; emoji: string; date: string }[]) {
    const days = Math.round((Date.parse(c.date) - Date.parse(from)) / 86_400_000);
    if (days >= 0 && days <= horizon) out.push({ title: c.title, emoji: c.emoji, date: c.date, days, kind: "countdown" });
  }
  for (const m of store.members()) {
    if (!m.birthday) continue;
    const days = daysUntilAnnual(from, m.birthday.slice(5));
    if (days <= horizon) {
      const next = addDays(from, days);
      const age = Number(next.slice(0, 4)) - Number(m.birthday.slice(0, 4));
      out.push({ title: `${m.name} wordt ${age}`, emoji: "🎂", date: next, days, kind: "birthday" });
    }
  }
  return out.sort((a, b) => a.days - b.days);
}
