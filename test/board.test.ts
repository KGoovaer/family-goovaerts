import { test } from "node:test";
import assert from "node:assert/strict";
import { Store } from "../src/db.ts";
import { countdowns, dueOn, peopleToday } from "../src/board.ts";
import { daysUntilAnnual, weekday } from "../src/dates.ts";

const MONDAY = "2026-11-30";

test("weekday is ISO (Mon=1, Sun=7)", () => {
  assert.equal(weekday(MONDAY), 1);
  assert.equal(weekday("2026-12-06"), 7);
});

test("chores are due on their weekdays, every day when days is empty", () => {
  assert.equal(dueOn("", MONDAY), true);
  assert.equal(dueOn("1,3,5", MONDAY), true);
  assert.equal(dueOn("2,4", MONDAY), false);
});

test("seeded roster: 2 parents, 2 kids with chores and routines", () => {
  const s = new Store(":memory:");
  const { people, shared } = peopleToday(s, MONDAY);
  assert.equal(people.length, 4);
  const kid = people.find((p) => p.role === "child")!;
  assert.ok(kid.chores.length >= 2, "Monday includes the Mon/Wed/Fri chore");
  assert.equal(kid.routines.filter((r) => r.part === "morning").length, 4);
  assert.equal(shared.length, 1);
  assert.equal(peopleToday(s, "2026-12-01").people.find((p) => p.id === kid.id)!.chores.length, kid.chores.length - 1);
});

test("completing a chore awards points once; undo reverses via the ledger", () => {
  const s = new Store(":memory:");
  const kid = s.members().find((m) => m.role === "child")!;
  const chore = s.chores().find((c) => c.member_id === kid.id && c.points === 2)!;
  s.completeChore(chore.id, kid.id, MONDAY);
  s.completeChore(chore.id, kid.id, MONDAY);
  assert.equal(s.balances().get(kid.id)!.balance, 2);
  s.uncompleteChore(chore.id, MONDAY);
  assert.equal(s.balances().get(kid.id)!.balance, 0);
  assert.equal(s.ledger(kid.id).length, 2, "append-only: award + reversal");
});

test("someone else's chore is refused; shared chore can be done by anyone", () => {
  const s = new Store(":memory:");
  const [k1, k2] = s.members().filter((m) => m.role === "child");
  const own = s.chores().find((c) => c.member_id === k1.id)!;
  assert.throws(() => s.completeChore(own.id, k2.id, MONDAY), /someone else/);
  const shared = s.chores().find((c) => c.member_id === null)!;
  s.completeChore(shared.id, k2.id, MONDAY);
  assert.equal(peopleToday(s, MONDAY).shared[0].doneBy, k2.id);
});

test("rewards: pending requests hold points, approval deducts, rejection releases", () => {
  const s = new Store(":memory:");
  const kid = s.members().find((m) => m.role === "child")!;
  const reward = s.list("rewards")[0] as unknown as { id: number; cost: number };
  assert.throws(() => s.requestReward(reward.id, kid.id), /Niet genoeg/);
  s.adjustPoints(kid.id, 15, "Bonus");
  const req = s.requestReward(reward.id, kid.id) as { id: number };
  assert.throws(() => s.requestReward(reward.id, kid.id), /Niet genoeg/, "pending points are held");
  s.decideReward(req.id, true);
  assert.deepEqual(s.balances().get(kid.id), { balance: 5, pending: 0 });
  s.adjustPoints(kid.id, 10, "Bonus");
  const req2 = s.requestReward(reward.id, kid.id) as { id: number };
  s.decideReward(req2.id, false);
  assert.deepEqual(s.balances().get(kid.id), { balance: 15, pending: 0 });
  assert.throws(() => s.decideReward(req2.id, true), /Already decided/);
});

test("routine items tick and untick per day", () => {
  const s = new Store(":memory:");
  const r = s.routines()[0];
  s.setRoutine(r.id, MONDAY, true);
  assert.ok(s.routineDone(MONDAY).has(r.id));
  assert.ok(!s.routineDone("2026-12-01").has(r.id));
  s.setRoutine(r.id, MONDAY, false);
  assert.ok(!s.routineDone(MONDAY).has(r.id));
});

test("config tables validate input", () => {
  const s = new Store(":memory:");
  assert.throws(() => s.create("chores", { title: "" }), /title is required/);
  assert.throws(() => s.create("members", { name: "X", color: "red" }), /#rrggbb/);
  assert.throws(() => s.create("routines", { title: "X", member_id: 999 }), /unknown member/);
  const c = s.create("chores", { title: "Planten water", days: [5, 1, 1, 9] });
  assert.equal(c.days, "1,5");
  assert.equal(s.create("chores", { title: "Elke dag", days: "1,2,3,4,5,6,7" }).days, "");
});

test("birthdays and countdowns, sorted by days left", () => {
  const s = new Store(":memory:");
  const kid = s.members().find((m) => m.role === "child")!;
  s.update("members", kid.id, { birthday: "2018-12-10" });
  s.create("countdowns", { title: "Kerstmis", date: "2026-12-25" });
  s.create("countdowns", { title: "Voorbij", date: "2026-11-01" });
  const list = countdowns(s, "2026-12-01");
  assert.deepEqual(list.map((c) => [c.title, c.days]), [[`${kid.name} wordt 8`, 9], ["Kerstmis", 24]]);
  assert.equal(daysUntilAnnual("2026-12-01", "01-15"), 45);
});
