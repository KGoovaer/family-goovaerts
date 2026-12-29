# family-goovaerts

Kitchen wall dashboard for one family (2 adults, 2 kids) on a landscape Galaxy Tab S7/S8
(~1280×800 CSS px, Fully Kiosk Browser). Node 22 native TypeScript, `node:sqlite`, no framework;
`web/` is plain ES modules with no build step. Same stack as KGoovaer/food-planner.

## Layout

- `src/app.ts` — every route; wall routes are login-free, parent routes call `requireParent`
  (PIN header or `AGENT_TOKEN` bearer).
- `src/db.ts` — schema + `Store`. Config tables (members, chores, routines, rewards, countdowns) go
  through the generic CRUD driven by `FIELDS`; adding a column there also needs the `ADMIN` field map in `web/app.js`.
- `src/board.ts` — pure "today" logic (what's due, progress, birthdays).
- `src/integrations/*` — one file per upstream, each with a `demo*()` fallback.
- `src/integrations/house-map.ts` + `web/map.js` — Kaart: room ids/aliases server-side, plan geometry (metres, from the 1962 plans) client-side; ids must match (tested).
- `web/app.js` — whole UI: board render functions, `VIEWS` overlays, `ACTIONS` click handlers (event delegation on `data-action`).

## Rules

- Points are an append-only **ledger**: corrections are new entries, never edits or deletes.
- Every integration is optional: unconfigured → demo data flagged `demo: true`, upstream failure →
  `data: null` + `error`, cached results served stale. The board must keep rendering.
- Secrets stay server-side; the tablet only talks to this app (Immich thumbnails and food-planner images are proxied).
- Real family names, birthdays, PINs stay out of git: they live in the DB or `DATA_DIR/family.json`.
- The wall is one 1280×800 screen with no page scroll; check UI changes at that viewport. `web/fit.js` scales it to other
  landscape sizes (≥ 820 px wide: use `var(--W)`/`var(--H)`/`var(--z)`, never `100vw`/`100vh`; divide pointer deltas by the
  board scale, see `scaleOf`), and the compact media query at the end of `style.css` is the phone layout: check both.
- UI text is Dutch (nl-BE); code and docs English.
- UI copy stays minimal: only what someone acts on; no counts/timestamps nobody acts on (use a `title` tooltip), no
  `·`/`|` separators between facts (use spacing), no env var names on screen, no gradients/glows beyond the documented look.

## Checks

`npm run typecheck && npm test` must be green. UI changes: `npm run dev`, open http://localhost:8080
at 1280×800, take a screenshot.

## Docs

- Deploying, env vars, integrations setup: `README.md`.
- Hermes agent API and daily brief: `docs/hermes.md`.
- Tablet / kiosk setup: `docs/tablet.md`.
- Ideas not built yet: `docs/backlog.md`.
