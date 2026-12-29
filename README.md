# Family dashboard

Kitchen wall board for the family, running on an old Galaxy Tab in landscape. Inspired by
[theNetworkChuck/the-burrow](https://github.com/theNetworkChuck/the-burrow) (MIT), including its look —
deep-teal ground, cream cards with gold keylines, letter-spaced serif labels, big "doors" along the bottom —
built from scratch on the food-planner stack.

- **Agenda**: today + the coming week from Google Calendar (per-person colours), birthdays and countdowns
- **Kids**: morning/evening routines and chores as big tap tiles, progress ring, ⭐ points,
  shared chores ("wie helpt?"), reward shop with parent approval
- **Eten**: tonight's meal on the board; the Eten screen controls [food-planner](https://github.com/KGoovaer/food-planner): plan the week (search + kid-friendly/quick/veggie/HelloFresh filters), shopping list (tick, add, send to Bring!/AH), cook mode, import a recipe link (HelloFresh, Dagelijkse Kost, …)
- **Weather** (Home Assistant or Open-Meteo) and **bin pickups** (Recycle!)
- **Notes**: finger-drawn (big sheet, undo, saved drawings can be opened and drawn on again) or typed sticky notes; **timers** with a full-screen alarm
- **Huis**: Home Assistant lights/scenes/covers
- **Kaart**: the house as a magical parchment map ("De Sluipwegwijzer", traced from the building plans): candles per light (tap to toggle), TVs, footprints where motion/occupancy sensors fire, open doors/windows, room temperature, who's home (`person.*`). The HET HUIS door opens it. Parents can drag icons to where the devices really stand (✎ kaart schikken, PIN; drag outside the house = automatic again). Deep link: `/?view=map`
- **Photos**: Immich "on this day" polaroid on the board
- **Vraag**: type (or dictate) a question on the tablet; Hermes researches it asynchronously, answers stay in a thread you can follow up on
- **Hermes**: writes a daily brief shown on the board and can add events, chores, countdowns ([docs/hermes.md](docs/hermes.md))
- Idle → album photos full screen (whole photo, blurred fill around it) with a slim strip: clock, weather,
  next appointment, dinner, bins; 22:00–06:30 → dimmed clock. `/?view=fotos` opens it directly
- Agenda items can repeat (daily, weekdays, weekly, every two weeks, monthly, yearly, or any RRULE via Hermes)
- The open screen is kept in the URL (`/?view=week&mode=month`, `/?view=food`, …), so a reload comes back to it

Parents manage everything on the wall under **Ouders** (PIN).

## Stack

Node 22 with native TypeScript, `node:sqlite`, no runtime dependencies; frontend is plain ES modules.

```
src/server.ts     entry
src/app.ts        routes (wall, parent, agent)
src/db.ts         SQLite store, points ledger
src/board.ts      what's due today, birthdays
src/integrations/ google-calendar, home-assistant, immich, food-planner, recycle, weather
web/              wall UI
```

## Running

```bash
npm install
cp .env.example .env      # optional
npm run dev               # http://localhost:8080, data in ./data
npm test && npm run typecheck
```

First boot seeds placeholder people (Papa, Mama, Kind 1, Kind 2) with sample chores, routines and rewards.
To seed your real family, put a `family.json` (see `family.example.json`) in `DATA_DIR` before first boot,
or just edit people under **Ouders → Gezin**. Default parent PIN: `PARENT_PIN` env, else `0000` — change it.

## Configuration

All integrations are optional; unconfigured ones show demo data (`DEMO_MODE=off` hides it).

| Variable | |
|---|---|
| `PORT`, `DATA_DIR`, `TZ` | `8080`, `/data`, `Europe/Brussels` |
| `PARENT_PIN` | initial parent PIN (change later in the app) |
| `AGENT_TOKEN` | bearer token for Hermes / scripts, grants parent rights |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | service account key: JSON, base64 JSON (use this through `helm --set`) or file path |
| `GOOGLE_CALENDARS` | `calendarId\|Label\|#color\|emoji;…` — first one receives new events. The emoji is optional: without it the agenda uses the emoji of the family member with the same name, else the initial |
| `HA_URL`, `HA_TOKEN` | Home Assistant + long-lived token |
| `HA_ENTITIES` | `light.keuken=Keuken,scene.film=Filmavond,…` shown under Huis; unset = lights and scenes (max 24), never garage/gate/door; covers only when listed |
| `HA_EXTRA_ENTITIES` | Same format as `HA_ENTITIES`, appended to the automatic lights/scenes (e.g. `switch.kerstboom=Kerstboom`); ignored when `HA_ENTITIES` is set |
| `HA_MUSIC_PLAYERS` | Speakers on Muziek (`media_player.sonos_move=Keuken,…`); unset = every `media_player` with `device_class: speaker` and a source list. The tiles are the speaker's Sonos favourites (add Spotify lists or radio in the Sonos app); volume capped at 60 |
| `HA_WEATHER_ENTITY` | e.g. `weather.forecast_home`; unset = first `weather.*` entity. Without HA: `WEATHER_LAT`/`WEATHER_LON` via Open-Meteo |
| `RECYCLE_POSTCODE`, `RECYCLE_STREET`, `RECYCLE_HOUSENUMBER` | bin calendar |
| `FOOD_PLANNER_URL` | food-planner base URL (cluster-internal is fine; images are proxied) |
| `HERMES_URL`, `HERMES_API_KEY` | "Vraag" screen: Hermes API server (`API_SERVER_*` in `~/.hermes/.env`, port 8642) |
| `STT_API_KEY` (+ `STT_URL`, `STT_MODEL`) | 🎤 talk to Hermes: speech-to-text, any OpenAI-compatible `/audio/transcriptions`. Default Groq (`https://api.groq.com/openai/v1`, `whisper-large-v3-turbo`); OpenAI or a local speaches server work too (`STT_URL` without key) |
| `TTS_URL` (+ `TTS_API_KEY`, `TTS_MODEL`, `TTS_VOICE`) | server voice for spoken answers (OpenAI-compatible `/audio/speech`), so the tablet only plays audio. [`docs/tts-server`](docs/tts-server/README.md) is a free offline Flemish one (Piper). Unset = the tablet's own voice (Fully Kiosk / WebView), which is silent when the tablet has none. Parents can test it under Ouders → Instellingen |
| `IMMICH_URL`, `IMMICH_API_KEY`, `IMMICH_ALBUM_ID` | photos; album makes every photo (on this day + screensaver) come from that album only |

### Google Calendar

1. Google Cloud console → new project → enable *Google Calendar API* → *Service account* → create JSON key.
2. In Google Calendar, share each family calendar with the service account e-mail:
   *See all event details* (read) or *Make changes to events* (to add from the wall / Hermes).
3. `GOOGLE_CALENDARS` lists the calendar IDs (Settings → calendar → *Calendar ID*; your own is your Gmail address).

### Immich

API key with `asset.read`, `asset.view`, `memory.read` (and `album.read` with `IMMICH_ALBUM_ID`).

## Deployment

Pushing to `main` runs tests and publishes `ghcr.io/kgoovaer/family-goovaerts:latest`. Deployed by the homelab repo
with ArgoCD (like food-planner). Tablet setup: [docs/tablet.md](docs/tablet.md).

No login on the wall: keep it on the internal gateway / LAN only.
