// Meals from the food-planner app (KGoovaer/food-planner): this week's plan and the open shopping list.
// FOOD_PLANNER_URL, e.g. http://food-planner.food-planner.svc.cluster.local

import { addDays, today } from "../dates.ts";

export type Meal = { date: string; title: string; image: string | null; note: string; minutes: number | null };
export type RecipeCard = {
  id: number; title: string; image: string | null; totalMinutes: number | null; course: string; proteins: string[];
  childFriendly: boolean; easy: boolean; healthy: boolean; favorite: boolean; planned: { count: number; last: string | null; next: string | null } | null; tags: string[]; search: string;
};
export type Meals = { meals: Meal[]; shoppingOpen: number | null; url: string | null };

export class FoodPlanner {
  readonly base: string;
  constructor(base: string) {
    this.base = base;
  }

  static fromEnv(env = process.env): FoodPlanner | null {
    return env.FOOD_PLANNER_URL ? new FoodPlanner(env.FOOD_PLANNER_URL.replace(/\/$/, "")) : null;
  }

  private async json(path: string): Promise<any> {
    const res = await fetch(this.base + path, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`food-planner ${path}: HTTP ${res.status}`);
    return res.json();
  }

  async week(): Promise<Meals> {
    const t = today();
    // The planner's weeks start on Monday; ask for two weeks so "the next 7 days" is always covered.
    const plan = await this.json(`/api/plan?start=${t}&days=14`);
    const meals: Meal[] = (plan.entries as any[])
      .filter((e) => e.date >= t && e.date < addDays(t, 7))
      .map((e) => ({
        date: e.date,
        title: e.recipe?.title ?? e.note,
        note: e.recipe ? e.note : "",
        image: e.recipe?.image ? `/api/meals/image?path=${encodeURIComponent(e.recipe.image)}` : null,
        minutes: e.recipe?.totalMinutes ?? null,
      }));
    let shoppingOpen: number | null = null;
    try {
      const s = await this.json(`/api/shopping?week=${t}`);
      shoppingOpen = [...(s.items ?? []), ...(s.extras ?? [])].filter((i: any) => !i.checked).length;
    } catch {
      /* the list is a nice-to-have */
    }
    return { meals, shoppingOpen, url: process.env.FOOD_PLANNER_PUBLIC_URL ?? null };
  }

  /** Forwards a call to the planner's API; returns its status and JSON body. */
  async call(method: string, path: string, body?: unknown): Promise<{ status: number; body: unknown }> {
    const res = await fetch(this.base + path, {
      method,
      headers: { Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout((method === "POST" && path.startsWith("/api/import")) || path.startsWith("/api/ah/") ? 90_000 : 15_000),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  /** Slim recipe list for the wall's picker (the full list carries every ingredient name). */
  async recipes(): Promise<RecipeCard[]> {
    const all = (await this.json("/api/recipes")) as any[];
    return all.map((r) => ({
      id: r.id, title: r.title, image: r.image, totalMinutes: r.totalMinutes, course: r.course, proteins: r.proteins ?? [],
      childFriendly: Boolean(r.childFriendly), easy: Boolean(r.easy), healthy: Boolean(r.healthy), favorite: Boolean(r.favorite),
      planned: r.planned ?? null, tags: [...(r.tags ?? []), ...(/hellofresh\./i.test(r.sourceUrl ?? "") ? ["hellofresh"] : [])], search: `${r.title} ${(r.tags ?? []).join(" ")} ${r.ingredientNames ?? ""}`.toLowerCase(),
    }));
  }

  /** Recipe images live under /images/ on the planner; proxied so the tablet only talks to this app. */
  async image(path: string): Promise<Response> {
    if (!/^\/images\/[\w.-]+$/.test(path)) throw new Error("bad image path");
    return fetch(this.base + path, { signal: AbortSignal.timeout(15_000) });
  }
}

export function demoMeals(): Meals {
  const t = today();
  const titles = ["Spaghetti bolognese", "Vispannetje met puree", "Kip curry met rijst", "Soep met brood", "Pizza-avond", "Stoofvlees met frietjes", "Wokgroenten met noedels"];
  return { meals: titles.map((title, i) => ({ date: addDays(t, i), title, image: null, note: "", minutes: 20 + ((i * 15) % 60) })), shoppingOpen: 12, url: null };
}

const FILTERS: Record<string, (r: RecipeCard) => boolean> = {
  kids: (r) => r.childFriendly,
  quick: (r) => r.totalMinutes != null && r.totalMinutes <= 30,
  easy: (r) => r.easy,
  veggie: (r) => r.proteins.includes("vegetarian"),
  fish: (r) => r.proteins.includes("fish") || r.proteins.includes("seafood"),
  healthy: (r) => r.healthy,
  favorite: (r) => r.favorite,
  hellofresh: (r) => r.tags.some((t) => /hellofresh/i.test(t)),
};

/** Picker search: every word must match title, tags or ingredients; mains first, favourites and "not cooked lately" on top. */
export function pickRecipes(all: RecipeCard[], q: string, filters: string[], limit = 60) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return all
    .filter((r) => (filters.includes("dessert") ? r.course === "dessert" : r.course !== "dessert"))
    .filter((r) => filters.every((f) => !FILTERS[f] || FILTERS[f](r)))
    .filter((r) => words.every((w) => r.search.includes(w)))
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || (a.planned?.last ?? "").localeCompare(b.planned?.last ?? "") || a.title.localeCompare(b.title, "nl"))
    .slice(0, limit)
    .map(({ search: _s, tags: _t, ...r }) => r);
}
