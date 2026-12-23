# Hermes integration

Hermes runs on Proxmox and talks to the dashboard over HTTP. The dashboard stays dumb and local;
Hermes adds the AI: a morning brief on the wall and chat/voice edits ("zet zaterdag zwemles om 10u in de agenda").

Auth: `Authorization: Bearer $AGENT_TOKEN` (same rights as the parent PIN). Base URL: the dashboard's internal URL.

## Read

`GET /api/summary` — the whole day in one JSON: calendar (7 days), weather, bins, meals, per person open
chores/routines and points, countdowns, text notes, pending reward requests. Feed this to the model for the brief.

## Write

| What | Call |
|---|---|
| Daily brief in the header | `POST /api/brief {"text": "…", "source": "hermes"}` (max 2000 chars; keep it to ~2 lines) |
| Calendar event | `POST /api/calendar/events {"title", "date": "YYYY-MM-DD", "time": "HH:MM"?, "durationMin"?, "calendar": "Label"?}`; labels in `summary.calendars`, unknown → 400. Recurring: add `"repeat"` (`daily`/`weekdays`/`weekly`/`biweekly`/`monthly`/`yearly`) or `"rrule"` (`FREQ=WEEKLY;BYDAY=MO,WE`), optional end `"until"` or `"count"` |
| Change a calendar event | `PATCH /api/calendar/events/:id {"title"?, "date"?, "time"?, "durationMin"?, "location"?, "calendar"?}` — only what you send changes; `"time": ""` makes it all-day, a time makes an all-day item timed. Ids: `id` of the events in `summary.calendar` / `GET /api/calendar`. `calendar` is optional (all calendars are searched). Recurring: the id of one occurrence changes only that occurrence |
| Remove a calendar event | `DELETE /api/calendar/events/:id` (optional `?calendar=Label`); answers with what was removed. Unknown id → 404 |
| Note on the board | `POST /api/notes {"text", "author": "Hermes", "color": "#d6e9ff"}` |
| Timer | `POST /api/timers {"label", "minutes"}` |
| Bonus/correction points | `POST /api/members/:id/points {"delta", "reason"}` |
| Chores, routines, rewards, countdowns, members | `GET/POST /api/admin/:table`, `PUT/DELETE /api/admin/:table/:id` |
| Approve/reject reward | `POST /api/redemptions/:id/approve` / `reject` |
| Lights/scenes | `POST /api/home/toggle {"id": "light.keuken"}` (only entities on the wall list: `HA_ENTITIES`, or the automatic lights/scenes plus `HA_EXTRA_ENTITIES`) |

Member IDs: `GET /api/board` → `people[].id`.

## Morning brief

Schedule in Hermes (cron, e.g. 06:30 weekdays, 08:00 weekends):

1. `GET /api/summary`
2. Prompt: write a warm 1–2 sentence Dutch greeting for the family covering today's appointments,
   what to bring (gym bag, swimming gear), weather/clothing, bins to put out tonight, dinner. Kid-readable.
3. `POST /api/brief`

A ready-made skill is in [`hermes-skill/SKILL.md`](hermes-skill/SKILL.md): copy it to
`~/.hermes/skills/productivity/family-dashboard/` on the Hermes host and put `FAMILY_DASHBOARD_URL` and
`FAMILY_DASHBOARD_TOKEN` in `~/.hermes/family-dashboard.env` (mode 600). Schedule the brief with
`hermes cron create '30 6 * * *' --name family-morning-brief --skill family-dashboard --deliver local --timezone Europe/Brussels '<prompt>'`.

## Talk to Hermes (the gold orb on the wall)

Tap the gold orb in the Hermes door (bottom of the board) and speak; recording stops after ~1.3 s of quiet. The tablet posts the audio to
`POST /api/voice`, the dashboard transcribes it (`STT_*`, Whisper) and starts a normal Hermes run with
`VOICE_INSTRUCTIONS` (short spoken Dutch, no Markdown, may use the family-dashboard skill to add events or
timers). The tablet polls `GET /api/ask/:id`, shows the answer and speaks it. Tapping the orb again within 2 min
continues the conversation (same thread). Voice questions also show up in the Hermes screen (tap the door's text).
