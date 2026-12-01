// Meals from the food-planner app (KGoovaer/food-planner): this week's plan and the open shopping list.
// FOOD_PLANNER_URL, e.g. http://food-planner.food-planner.svc.cluster.local

import { addDays, today } from "../dates.ts";

export type Meal = { date: string; title: string; image: string | null; note: string; minutes: number | null };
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
