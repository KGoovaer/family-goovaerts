---
name: family-dashboard
description: "Family kitchen wall dashboard: agenda, chores, points, rewards, notes, timers, lights, daily brief."
version: 0.1.0
author: KGoovaer
license: MIT
platforms: [linux, macos]
metadata:
  hermes:
    tags: [Family, Calendar, Chores, Home, Dashboard]
    related_skills: []
---

Use when the family asks about today or this week, wants something on the wall or in the agenda,
or for the scheduled morning brief.

Load the connection first, in the same shell command as the call:
`set -a; . ~/.hermes/family-dashboard.env; set +a` gives `$FAMILY_DASHBOARD_URL` and `$FAMILY_DASHBOARD_TOKEN`.
Send `Authorization: Bearer $FAMILY_DASHBOARD_TOKEN` on every call. Answer the family in Dutch.

## Reading

`curl -s -H "Authorization: Bearer $FAMILY_DASHBOARD_TOKEN" "$FAMILY_DASHBOARD_URL/api/summary"` returns calendar,
weather, bins, meals, per-person open chores/routines and points, countdowns, notes, pending rewards.
Answer from it; fields with `demo: true` are sample data, say so.

## Writing (JSON bodies, Content-Type: application/json)

- Agenda: `POST /api/calendar/events` `{"title","date":"YYYY-MM-DD","time":"HH:MM","durationMin":60,"calendar":"<name>"}`; omit time for all-day.
  `calendar` is one of `summary.calendars` (one per person, e.g. a kid's name): pick the person the event is for;
  omit it for the default (first) calendar. An unknown name returns 400 with the valid names; retry with one of those.
- Note on the wall: `POST /api/notes` `{"text","author":"Hermes"}`.
- Timer: `POST /api/timers` `{"label","minutes"}`.
- Points: `POST /api/members/{id}/points` `{"delta","reason"}`; ids from `GET /api/board` → `people`.
- Countdown: `POST /api/admin/countdowns` `{"title","date","emoji"}`.
- Chore: `POST /api/admin/chores` `{"title","emoji","points","member_id"(omit = shared),"days":[1..7](empty = daily)}`.
- Lights/scenes: `POST /api/home/toggle` `{"id":"light.keuken"}`.

Confirm what you changed in one line. Resolve relative dates ("zaterdag", "morgen") against today in Europe/Brussels.

## Morning brief

1. Fetch the summary.
2. Write 1–2 warm Dutch sentences the kids can read: today's appointments and what to bring, weather and clothing,
   bins to put out tonight (pickup tomorrow), dinner. No lists, max ~220 characters.
3. `POST /api/brief` `{"text":"…","source":"hermes"}`.
