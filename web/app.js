// Wall board. Plain ES module, no build step. Polls the API; overlays for week, notes, timers, house,
// photos, rewards, per-person detail and the PIN-protected parent admin. Idle → the family newspaper
// (day screen with album photos), at night → dimmed clock.

import { mapHtml } from "./map.js";

const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const LOCALE = "nl-BE";

const IDLE_MS = 5 * 60_000;
const NIGHT = { from: 22, to: 6.5 }; // hours

const state = {
  status: null, board: null, calendar: null, weather: null, bins: null, meals: null, memory: [], random: [],
  view: null, viewArg: null, pin: sessionStorage.getItem("pin") || "", adminTab: "members", adminEdit: null,
};

// ---------- api ----------

async function api(method, path, body, parent = false) {
  const headers = { "Content-Type": "application/json" };
  if (parent && state.pin) headers["x-parent-pin"] = state.pin;
  const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && parent) { state.pin = ""; sessionStorage.removeItem("pin"); }
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data;
}
const get = (p) => api("GET", p);

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.hidden = true), 2500);
}

async function safe(fn) {
  try { return await fn(); } catch (e) { toast(e.message); }
}

// ---------- dates ----------

const pad = (n) => String(n).padStart(2, "0");
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (date, n) => { const d = new Date(date + "T12:00:00"); d.setDate(d.getDate() + n); return localDate(d); };
const dayName = (date, opts = { weekday: "long", day: "numeric", month: "long" }) => new Date(date + "T12:00:00").toLocaleDateString(LOCALE, opts);
const timeOf = (iso) => new Date(iso).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
function relDay(date) {
  const d = Math.round((Date.parse(date + "T12:00:00") - Date.parse(localDate() + "T12:00:00")) / 86400000);
  return d === 0 ? "Vandaag" : d === 1 ? "Morgen" : d === 2 ? "Overmorgen" : dayName(date, { weekday: "long" });
}

/** Days an event covers (all-day end is exclusive). */
function eventDays(ev) {
  if (!ev.allDay) return [localDate(new Date(ev.start))];
  const out = [];
  for (let d = ev.start; d < ev.end && out.length < 40; d = addDays(d, 1)) out.push(d);
  return out;
}

// ---------- header ----------

function renderClock() {
  const now = new Date();
  const hm = now.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  $("#time").textContent = hm;
  $("#saver-time").textContent = hm;
  $("#saver-clock").textContent = hm;
  $("#saver-date").textContent = now.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long" });
  $("#date").textContent = now.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long" });
}

const WEATHER_ICON = {
  "clear-night": "🌙", cloudy: "☁️", exceptional: "⚠️", fog: "🌫️", hail: "🌨️", lightning: "🌩️", "lightning-rainy": "⛈️",
  partlycloudy: "⛅", pouring: "🌧️", rainy: "🌦️", snowy: "❄️", "snowy-rainy": "🌨️", sunny: "☀️", windy: "💨", "windy-variant": "💨",
};
const WEATHER_WORD = {
  "clear-night": "Helder", cloudy: "Bewolkt", exceptional: "Onweer", fog: "Mist", hail: "Hagel", lightning: "Onweer", "lightning-rainy": "Onweer",
  partlycloudy: "Half bewolkt", pouring: "Stortregen", rainy: "Regen", snowy: "Sneeuw", "snowy-rainy": "Natte sneeuw", sunny: "Zonnig", windy: "Winderig", "windy-variant": "Winderig",
};
const deg = (v) => (v != null ? Math.round(v) + "°" : "");

function renderWeather() {
  const w = state.weather?.data;
  if (!w) return ($("#weather").innerHTML = "");
  const d = w.days[0];
  $("#weather").innerHTML = `<span class="w-icon">${WEATHER_ICON[w.now.condition] ?? "🌡️"}</span><span class="w-temp">${deg(w.now.temp)}</span>
    <span class="w-word">${esc(WEATHER_WORD[w.now.condition] ?? "")}${d ? `<small>${deg(d.max)} / ${deg(d.min)}</small>` : ""}</span>`;
}

function renderBins() {
  const list = state.bins?.data ?? [];
  const today = localDate();
  const upcoming = list.filter((p) => p.date >= today);
  if (!upcoming.length) return ($("#bins").innerHTML = "");
  const first = upcoming[0].date;
  const next = upcoming.filter((p) => p.date === first);
  const soon = first <= addDays(today, 1);
  $("#bins").innerHTML = `<div class="bin ${soon ? "soon" : ""}"><span class="d">Afval</span><span>${esc(relDay(first).toLowerCase())}: ${next.map((p) => `<i style="background:${esc(p.color)}"></i>${esc(p.name)}`).join(" ")}</span></div>`;
}

function binsLine() {
  const today = localDate();
  const up = (state.bins?.data ?? []).filter((p) => p.date >= today);
  if (!up.length) return "";
  return `${esc(relDay(up[0].date))}: ${up.filter((p) => p.date === up[0].date).map((p) => esc(p.name)).join(", ")}`;
}

function renderBrief() {
  const b = state.board?.brief;
  $("#brief").innerHTML = b?.text
    ? `<div class="label">Hermes zegt <em>${esc(new Date(b.at).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" }))}</em></div><div class="txt">${esc(b.text)}</div>`
    : `<div class="label">Hermes</div><div class="txt">Nog geen dagbericht. Tik op de gouden bol onderaan en vraag maar iets.</div>`;
}

// ---------- agenda ----------

const initial = (s) => esc(String(s ?? "?").trim().charAt(0).toUpperCase() || "?");

/** A person's face in the agenda: their emoji (explicit on the calendar, else the family member with that name), else the
 *  initial. Emoji matter because two people can share one: Jutta and Jenno are both a J. */
function face(label, color) {
  const key = String(label ?? "").trim().toLowerCase();
  const emoji = state.status?.calendars?.find((c) => c.label.toLowerCase() === key)?.emoji
    ?? state.board?.people?.find((p) => p.name.trim().toLowerCase() === key)?.emoji;
  return `<span class="face ${emoji ? "em" : ""}" style="--c:${esc(color)}">${emoji ? esc(emoji) : initial(label)}</span>`;
}
const TODAY_ROWS = 4;

/** How much the board is scaled on screen (fit.js): 1 on the design size and on phones. */
const scaleOf = (el) => el.getBoundingClientRect().width / (el.offsetWidth || 1) || 1;

const overflows = (el) => el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 1;

function renderAgenda() {
  const events = state.calendar?.data ?? [];
  $("#cal-demo").hidden = !state.calendar?.demo;
  const today = localDate();
  const now = Date.now();

  const todays = events.filter((e) => eventDays(e).includes(today));
  const earlier = todays.filter((e) => !e.allDay && Date.parse(e.end) < now);
  const timed = todays.filter((e) => !e.allDay && Date.parse(e.end) >= now);
  const rows = [...timed, ...todays.filter((e) => e.allDay)];
  const n = todays.length;
  $("#today-count").textContent = n ? `${n} ${n === 1 ? "ding" : "dingen"}` : "";

  // The card has a fixed height, so fit what is shown to it: as many upcoming rows as fit (with a "+n meer" line),
  // then faded earlier ones while there is still room, so the card isn't empty in the evening.
  const agenda = $("#agenda");
  const html = (nBefore, nShown) => {
    const before = nBefore ? earlier.slice(earlier.length - nBefore) : [];
    const shown = rows.slice(0, nShown);
    let h = before.map((e) => eventHtml(e, false, true)).join("") + shown.map((e, i) => eventHtml(e, i === 0 && !e.allDay)).join("");
    if (!rows.length) h += `<div class="more-line">${n ? "Niets meer vandaag." : "Niets gepland vandaag."}</div>`;
    const bits = [rows.length > nShown ? `+${rows.length - nShown} meer` : "", earlier.length > nBefore ? `${earlier.length - nBefore} eerder` : ""].filter(Boolean);
    if (bits.length) h += `<div class="more-line">${bits.join(" · ")}</div>`;
    if (state.calendar?.error) h += `<div class="more-line">⚠️ Agenda niet bereikbaar</div>`;
    return h;
  };
  let nShown = rows.length, nBefore = 0;
  agenda.innerHTML = html(nBefore, nShown);
  while (overflows(agenda) && nShown > 1) agenda.innerHTML = html(nBefore, --nShown);
  while (nBefore < earlier.length && nBefore + nShown < TODAY_ROWS) {
    agenda.innerHTML = html(nBefore + 1, nShown);
    if (overflows(agenda)) { agenda.innerHTML = html(nBefore, nShown); break; }
    nBefore++;
  }

  // Binnenkort: the next days, one line per event.
  const lines = [];
  for (let i = 1; i < 8 && lines.length < 7; i++) {
    const date = addDays(today, i);
    events.filter((e) => eventDays(e).includes(date)).forEach((e, j) => {
      if (lines.length >= 7) return;
      const d = j ? "" : i === 1 ? "morgen" : dayName(date, { weekday: "short", day: "numeric" });
      lines.push(`<div class="sl"><span class="d">${esc(d)}</span><span class="t">${e.allDay ? "" : esc(timeOf(e.start))}</span>
        <span class="n" style="--c:${esc(e.color)}"><i></i>${esc(e.title)}</span></div>`);
    });
  }
  const soon = $("#soon");
  const card = soon.closest(".soon");
  const soonHtml = (k) => lines.slice(0, k).join("") + (k < lines.length ? `<div class="more-line">+${lines.length - k} meer</div>` : "") || `<div class="empty">Een rustige week.</div>`;
  let k = lines.length;
  soon.innerHTML = soonHtml(k);
  while (k > 1 && overflows(card)) soon.innerHTML = soonHtml(--k);
  renderCountdowns();
}

function eventHtml(e, next, past = false) {
  return `<div class="ev ${next ? "next" : ""} ${past ? "past" : ""}"><div class="t">${e.allDay ? "hele dag" : esc(timeOf(e.start))}</div>
    ${face(e.calendar, e.color)}
    <div class="n">${next ? `<span class="next">VOLGENDE</span>` : ""}${esc(e.title)}${!next && e.location ? `<small>${esc(e.location)}</small>` : ""}</div></div>`;
}

function renderCountdowns() {
  const cds = state.board?.countdowns ?? [];
  if (!cds.length) return ($("#countdowns").innerHTML = "");
  const i = Math.floor(Date.now() / 10_000) % cds.length;
  const c = cds[i];
  const when = c.days === 0 ? "vandaag!" : c.days === 1 ? "morgen" : `${c.days} dagen`;
  $("#countdowns").innerHTML = `<span class="e">${esc(c.emoji)}</span><span>${esc(c.title)} ·</span> <b>${when}</b>
    ${cds.length > 1 ? `<span class="pager">${cds.map((_, j) => `<i class="${j === i ? "on" : ""}"></i>`).join("")}</span>` : ""}`;
}

// ---------- people ----------

function ring(p, color) {
  const pct = p.total ? p.done / p.total : 0;
  const c = 2 * Math.PI * 28;
  return `<svg class="ring" viewBox="0 0 60 60"><circle cx="30" cy="30" r="28" stroke="rgba(201,162,39,.25)"/><circle cx="30" cy="30" r="28" stroke="${esc(color)}"
    stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}" transform="rotate(-90 30 30)" stroke-linecap="round"/></svg>`;
}

const itemHtml = (kind, it, memberId) => `
  <button class="item ${it.done ? "done" : ""}" data-action="${kind}" data-id="${it.id}" data-member="${memberId ?? ""}" data-done="${it.done ? 1 : 0}">
    <span class="check"></span><span class="e">${esc(it.emoji)}</span>${esc(it.title)}${it.points ? `<span class="p">+${it.points}★</span>` : ""}</button>`;

function renderPeople() {
  const b = state.board;
  if (!b) return;
  const kids = b.people.filter((p) => p.role === "child");
  const parents = b.people.filter((p) => p.role === "parent" && (p.chores.length || p.routines.length));
  const shown = [...kids, ...parents];
  $("#tasks-sub").textContent = `vandaag · ${b.part === "morning" ? "ochtend" : "avond"} nu`;
  $("#kids").style.setProperty("--n", Math.max(1, Math.min(shown.length, 3)));
  $("#kids").innerHTML = shown.map((p) => {
    const routines = p.routines.filter((r) => r.part === b.part);
    const items = [...routines.map((r) => itemHtml("routine", r, p.id)), ...p.chores.map((c) => itemHtml("chore", c, p.id))];
    return `<div class="kid">
      <button class="kid-head" data-action="person" data-id="${p.id}">
        <div class="avatar">${esc(p.emoji)}${ring(p.progress, p.color)}</div>
        <span class="of">${p.progress.done} van ${p.progress.total}</span>
        <span class="kid-row" data-action="stars" data-id="${p.id}"><span class="kid-name">${esc(p.name)}</span><span class="koin">${p.points}</span></span>
      </button>
      <div class="items">${items.join("") || `<div class="empty">Alles klaar! 🎉</div>`}</div>
    </div>`;
  }).join("");

  const shared = b.shared;
  $("#shared").innerHTML = shared.length ? `<div class="label">Wie helpt?</div><div class="items">${shared.map((c) => {
    const by = c.doneBy && b.people.find((p) => p.id === c.doneBy);
    return `<button class="item ${c.done ? "done" : ""}" data-action="shared" data-id="${c.id}" data-done="${c.done ? 1 : 0}">
      <span class="check"></span><span class="e">${esc(c.emoji)}</span>${esc(c.title)}<span class="p">${by ? esc(by.emoji + " " + by.name) : `+${c.points}★`}</span></button>`;
  }).join("")}</div>` : "";

  const pending = b.pendingRewards;
  $("#pending-badge").hidden = !pending;
  $("#pending-badge").textContent = pending;
  renderCountdowns();
}

// ---------- side ----------

const PLATE = `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="12"/><circle cx="24" cy="24" r="7"/><path d="M5 9v8a3 3 0 0 0 6 0V9M8 17v22M43 9c-4 2-5 7-5 12h5M43 9v30"/></svg>`;
const MOUNTAINS = `<svg viewBox="0 0 160 120" preserveAspectRatio="xMidYMid slice"><rect width="160" height="120" fill="#6b3a1c"/><circle cx="92" cy="46" r="22" fill="#fbf2df"/>
  <path d="M30 120 62 66 96 120z" fill="#e9a66a"/><path d="M66 120 102 72 140 120z" fill="#f6dfb8"/></svg>`;

function renderDinner() {
  const m = state.meals?.data;
  const today = localDate();
  const tonight = m?.meals.find((x) => x.date === today);
  const tomorrow = m?.meals.find((x) => x.date === addDays(today, 1));
  $("#dinner").innerHTML = `${PLATE}<span class="lbl">DINER</span>
    <span><span class="ttl">${esc(tonight?.title ?? "Nog niet gepland")}</span>
    <span class="sub">${tomorrow ? `morgen: ${esc(tomorrow.title)}` : ""}${m?.shoppingOpen ? ` · 🛒 ${m.shoppingOpen} op de lijst` : ""}</span></span>`;
}

function renderMemory() {
  const mem = state.memory;
  const photo = mem.length ? mem[Math.floor(Date.now() / 60_000) % mem.length] : state.random[0];
  if (!photo) {
    $("#memory").innerHTML = `<div class="ph">${MOUNTAINS}</div><div class="cap"><b>Foto's</b><small>het familiealbum</small></div>`;
    return;
  }
  const year = photo.date?.slice(0, 4);
  const cap = photo.yearsAgo
    ? `<b>Op deze dag, ${esc(year ?? "")}</b><small>${photo.yearsAgo === 1 ? "vorig jaar" : `${photo.yearsAgo} jaar geleden`}</small>`
    : `<b>Uit het album</b><small>${photo.date ? esc(new Date(photo.date + "T12:00:00").toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" })) : ""}</small>`;
  $("#memory").innerHTML = `<div class="ph"><img src="/api/photos/${esc(photo.id)}" alt=""><span class="open">Open</span></div><div class="cap">${cap}</div>`;
}

function renderNotes() {
  const n = state.board?.notes?.[0];
  const body = !n ? `<span class="empty">Nog geen briefje</span>`
    : n.kind === "drawing" ? `<img src="${esc(n.image)}" alt="">` : esc(n.text);
  $("#notes").innerHTML = `<div class="label">Het briefje</div><div class="slip-body">${body}</div>
    <div class="slip-foot">→ ${n ? "Tik om te lezen" : "Tik om te schrijven"}</div>`;
}

const noteHtml = (n, i, _a, del = false) => `
  <div class="note ${del ? "editable" : ""}" ${del ? `data-action="edit-note" data-id="${n.id}"` : ""} style="--nc:${esc(n.color)};--r:${(i % 3) - 1}deg">${del ? `<button class="del" data-action="del-note" data-id="${n.id}">✕</button>` : ""}
    ${n.kind === "drawing" ? `<img src="${esc(n.image)}" alt="">${n.text ? esc(n.text) : ""}` : esc(n.text)}
    <small>${esc(n.author)} · ${esc(new Date(n.at).toLocaleDateString(LOCALE, { day: "numeric", month: "short" }))}${del ? " · ✏️ tik om te wijzigen" : ""}</small></div>`;

function fmtLeft(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

const STOPWATCH = `<svg viewBox="0 0 32 32"><circle cx="16" cy="18" r="11"/><path d="M16 18l4-5M13 4h6M16 4v3M25 8l2-2"/></svg>`;
let clockSkew = 0;
function renderTimers() {
  const timers = state.board?.timers ?? [];
  const now = Date.now() + clockSkew;
  const pill = $("#timer-pill");
  const first = timers[0];
  pill.classList.toggle("ring", timers.some((t) => t.ends_at <= now));
  pill.innerHTML = first
    ? `${STOPWATCH}${esc(first.label)} <b>${first.ends_at <= now ? "klaar!" : fmtLeft(first.ends_at - now)}</b>${timers.length > 1 ? ` +${timers.length - 1}` : ""}`
    : `${STOPWATCH}TIMER`;
  if (state.view === "timers") renderTimerList();
  const ringing = timers.filter((t) => t.ends_at <= now);
  const alarm = $("#alarm");
  if (ringing.length) {
    if (alarm.hidden) wake();
    alarm.hidden = false;
    alarm.innerHTML = `<div>⏰ ${ringing.map((t) => esc(t.label)).join(", ")} is klaar!</div>
      <button data-action="stop-alarm" data-ids="${ringing.map((t) => t.id).join(",")}">Stop</button>`;
    beep();
  } else alarm.hidden = true;
}

/** Running timers inside the Timers overlay (the board only shows the header pill). */
function renderTimerList() {
  const el = $("#running-timers");
  if (!el) return;
  const now = Date.now() + clockSkew;
  el.innerHTML = (state.board?.timers ?? []).map((t) => `
    <div class="req"><span class="grow">⏲️ ${esc(t.label)}</span><b>${t.ends_at <= now ? "Klaar!" : fmtLeft(t.ends_at - now)}</b>
    <button class="btn danger" data-action="del-timer" data-id="${t.id}">✕</button></div>`).join("");
}

let audio;
function beep() {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.25, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.4);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.4);
  } catch { /* no audio until first touch */ }
}

function confetti(x, y) {
  for (let i = 0; i < 14; i++) {
    const s = document.createElement("div");
    s.className = "confetti";
    s.textContent = ["⭐", "🎉", "✨", "🌟"][i % 4];
    s.style.left = x + "px";
    s.style.top = y + "px";
    s.style.setProperty("--dx", `${(Math.random() - 0.5) * 260}px`);
    s.style.setProperty("--dy", `${-80 - Math.random() * 180}px`);
    s.style.setProperty("--rot", `${(Math.random() - 0.5) * 720}deg`);
    document.body.append(s);
    setTimeout(() => s.remove(), 1000);
  }
}

function renderAll() {
  renderAskBadge(); renderBrief(); renderPeople(); renderDinner(); renderAgenda(); renderMemory(); renderNotes(); renderTimers();
  if (state.view) renderView();
}

// ---------- overlays ----------

const VIEWS = {
  week: { title: "Agenda", render: viewWeek },
  notes: { title: "Notities", render: viewNotes },
  timers: { title: "Timers", render: viewTimers },
  house: { title: "Huis", render: viewHouse },
  map: { title: "Kaart", render: viewMap },
  music: { title: "Muziek", render: viewMusic },
  photos: { title: "Foto's", render: viewPhotos },
  rewards: { title: "Beloningen", render: viewRewards },
  person: { title: "", render: viewPerson },
  stars: { title: "", render: viewStars },
  admin: { title: "Ouders", render: viewAdmin },
  ask: { title: "Vraag het Hermes", render: viewAsk },
  food: { title: "Eten", render: viewFood },
};

function open(view, arg = null) {
  state.view = view;
  state.viewArg = arg;
  $("#overlay").hidden = false;
  $("#sheet-body").dataset.static = "";
  if (view === "week") { cal.anchor = localDate(); cal.mode = arg?.mode ?? "week"; cal.adding = null; }
  if (view === "notes") { notesUi.mode = "draw"; notesUi.edit = null; }
  $(".sheet").classList.toggle("map-sheet", view === "map");
  mapFresh = view === "map";
  if (view === "map") { mapData = null; mapDrawnUntil = 0; } // never show last time's map: wait for fresh data so the ink is drawn again, every open
  document.querySelectorAll(".dock button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  renderView(true);
  if (view === "house") pollHouse();
  if (view === "music") { musicData = null; pollMusic(); }
  if (view === "map") pollMap();
  if (view === "ask") pollAsk();
}

function close() {
  state.view = null;
  $("#overlay").hidden = true;
  $("#sheet-body").innerHTML = "";
  delete $("#sheet-body").dataset.stars;
  $(".sheet").classList.remove("map-sheet");
  mapEdit = false;
  document.querySelectorAll(".dock button").forEach((b) => b.classList.toggle("active", b.dataset.action === "home"));
}

/** Overlays with live input (drawing, forms) only render on open, not on every poll. */
function renderView(first = false) {
  const v = VIEWS[state.view];
  if (!v) return;
  if (!first && ["notes", "admin", "timers", "ask", "food", "week"].includes(state.view) && $("#sheet-body").dataset.static) return;
  $("#sheet-title").textContent = v.title;
  v.render($("#sheet-body"), first);
}

// ---------- agenda overlay: dag / week / maand ----------

const cal = { mode: "week", anchor: null, data: {}, adding: null };
const REPEAT_OPTS = [["none", "Niet"], ["daily", "Elke dag"], ["weekdays", "Elke weekdag"], ["weekly", "Elke week"], ["biweekly", "Om de twee weken"], ["monthly", "Elke maand"], ["yearly", "Elk jaar"]];
const CAL_STALE = 5 * 60_000;
const diffDays = (a, b) => Math.round((Date.parse(b + "T12:00:00") - Date.parse(a + "T12:00:00")) / 86400000);
const monthStart = (date) => date.slice(0, 8) + "01";
const addMonths = (date, n) => { const d = new Date(monthStart(date) + "T12:00:00"); d.setMonth(d.getMonth() + n); return localDate(d); };

/** Visible dates for the current mode; months are whole Monday-based weeks (≤ 42 days, the API max). */
function calRange() {
  const a = cal.anchor;
  if (cal.mode === "day") return { from: a, days: 1 };
  if (cal.mode === "week") return { from: mondayOf(a), days: 7 };
  const from = mondayOf(monthStart(a));
  const last = addDays(addMonths(a, 1), -1);
  return { from, days: Math.ceil((diffDays(from, last) + 1) / 7) * 7 };
}

/** Events for the visible range: cached per range, refetched in the background when stale. */
function calEvents() {
  const { from, days } = calRange();
  const key = `${from}:${days}`;
  const hit = cal.data[key];
  if (!hit || (Date.now() - hit.at > CAL_STALE && !hit.loading)) {
    cal.data[key] = { ...hit, at: hit?.at ?? 0, loading: true };
    get(`/api/calendar?from=${from}&days=${days}`)
      .then((res) => { cal.data[key] = { at: Date.now(), res }; })
      .catch((e) => { cal.data[key] = { at: Date.now(), res: { data: null, error: e.message } }; })
      .finally(() => { if (state.view === "week") renderView(); });
  }
  return { res: hit?.res, loading: !hit?.res };
}

function calTitle() {
  const { from, days } = calRange();
  if (cal.mode === "day") return dayName(cal.anchor);
  if (cal.mode === "month") return new Date(cal.anchor + "T12:00:00").toLocaleDateString(LOCALE, { month: "long", year: "numeric" });
  const short = { day: "numeric", month: "short" };
  return `${dayName(from, short)} – ${dayName(addDays(from, days - 1), short)}`;
}

function viewWeek(el) {
  cal.anchor ??= localDate();
  // While adding, polls must not wipe the form (or the PIN pad).
  el.dataset.static = cal.adding ? "1" : "";
  if (cal.adding && !state.pin) return pinPad(el);
  const { res, loading } = calEvents();
  const events = res?.data ?? [];
  const { from, days } = calRange();
  const today = localDate();
  const onToday = today >= from && today < addDays(from, days);
  const modes = [["day", "Dag"], ["week", "Week"], ["month", "Maand"]];
  const body = cal.adding ? calAddForm() : cal.mode === "day" ? calDay(events) : cal.mode === "week" ? calWeek(events) : calMonth(events);
  el.innerHTML = `<div class="cal">
    <div class="food-bar cal-bar"><div class="tabs">${modes.map(([m, l]) => `<button class="chip ${cal.mode === m ? "on" : ""}" data-action="cal-mode" data-mode="${m}">${l}</button>`).join("")}</div>
      <div class="food-nav"><button class="chip" data-action="cal-step" data-d="-1">◀</button><b class="cal-title">${esc(calTitle())}</b><button class="chip" data-action="cal-step" data-d="1">▶</button></div>
      <span class="cal-status">${loading ? `<em class="dots">laden</em>` : res?.error ? "⚠️ Agenda niet bereikbaar" : res?.demo ? `<span class="demo-tag">demo</span>` : ""}
        <button class="chip" data-action="cal-today" ${onToday ? "disabled" : ""}>Vandaag</button>
        <button class="chip primary" data-action="cal-add">＋ Afspraak</button></span></div>
    ${body}</div>`;
}

/** New event, assigned to a person by picking their calendar. Parent PIN, like the admin form. */
function calAddForm() {
  const a = cal.adding;
  const cals = state.status?.calendars ?? [];
  const on = state.status?.integrations?.calendar;
  const durs = [[30, "½ uur"], [60, "1 uur"], [90, "1½ uur"], [120, "2 uur"], [180, "3 uur"], [240, "4 uur"]];
  return `<form class="form cal-add" id="cal-add" onsubmit="return false">
    <label class="wide">Wat?<input name="title" placeholder="bv. Zwemles" autocomplete="off"></label>
    ${cals.length ? `<div class="wide who"><span>Voor wie?</span><div class="who-list">${cals.map((c, i) => `<label class="who-chip"><input type="radio" name="calendar" value="${esc(c.label)}" ${i === 0 ? "checked" : ""}>
      <span style="--c:${esc(c.color)}">${face(c.label, c.color)}${esc(c.label)}</span></label>`).join("")}</div></div>` : ""}
    <label>Datum<input name="date" type="date" value="${esc(a.date)}"></label>
    <label>Uur (leeg = hele dag)<input name="time" type="time" value="${esc(a.time ?? "")}"></label>
    <label>Hoe lang?<select name="durationMin">${durs.map(([v, t]) => `<option value="${v}" ${v === 60 ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <label>Herhalen<select name="repeat">${REPEAT_OPTS.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></label>
    <div class="actions"><button type="button" class="btn" data-action="cal-add-cancel">Annuleren</button>
      <button type="button" class="btn primary" data-action="cal-add-save" ${on ? "" : "disabled"}>📅 Toevoegen</button>
      ${on ? "" : `<span class="empty">Google Agenda is niet gekoppeld.</span>`}</div></form>`;
}

const mealOn = (date) => (state.meals?.data?.meals ?? []).find((m) => m.date === date);
const isPast = (e) => (e.allDay ? addDays(e.end, -1) < localDate() : Date.parse(e.end) < Date.now());

function calWeek(events) {
  const { from } = calRange();
  const today = localDate();
  return `<div class="week">${Array.from({ length: 7 }, (_, i) => {
    const date = addDays(from, i);
    const evs = events.filter((e) => eventDays(e).includes(date));
    const meal = mealOn(date);
    const t = date === today;
    return `<div class="wd ${t ? "today" : ""} ${date < today ? "gone" : ""}"><button class="day-head ${t ? "today" : ""}" data-action="cal-day" data-date="${date}">${esc(dayName(date, { weekday: "short", day: "numeric" }))}</button>
      ${evs.map((e) => eventHtml(e, false, isPast(e))).join("") || `<div class="empty">—</div>`}
      ${meal ? `<div class="meal">🍽️ ${esc(meal.title)}</div>` : ""}</div>`;
  }).join("")}</div>`;
}

function calMonth(events) {
  const { from, days } = calRange();
  const today = localDate();
  const month = cal.anchor.slice(0, 7);
  const rows = days / 7;
  const max = rows > 5 ? 3 : 4;
  const heads = Array.from({ length: 7 }, (_, i) => `<div class="mh">${esc(dayName(addDays(from, i), { weekday: "short" }))}</div>`).join("");
  const cells = Array.from({ length: days }, (_, i) => {
    const date = addDays(from, i);
    const evs = events.filter((e) => eventDays(e).includes(date));
    const shown = evs.length > max ? max - 1 : max;
    return `<button class="md ${date.slice(0, 7) !== month ? "out" : ""} ${date === today ? "today" : ""} ${date < today ? "gone" : ""}" data-action="cal-day" data-date="${date}">
      <span class="num">${Number(date.slice(8))}</span>
      ${evs.slice(0, shown).map((e) => `<span class="me ${e.allDay ? "all" : ""}" style="--c:${esc(e.color)}">${e.allDay ? "" : `<b>${esc(timeOf(e.start))}</b>`}${esc(e.title)}</span>`).join("")}
      ${evs.length > shown ? `<span class="more">+${evs.length - shown} meer</span>` : ""}</button>`;
  }).join("");
  return `<div class="month" style="--rows:${rows}">${heads}${cells}</div>`;
}

/** Day view: all-day strip, then an hour grid with timed events side by side when they overlap. */
function calDay(events) {
  const date = cal.anchor;
  const evs = events.filter((e) => eventDays(e).includes(date));
  const allDay = evs.filter((e) => e.allDay);
  const mins = (iso) => {
    const d = new Date(iso);
    const day = localDate(d);
    return day < date ? 0 : day > date ? 1440 : d.getHours() * 60 + d.getMinutes();
  };
  const timed = evs.filter((e) => !e.allDay).map((e) => {
    const s = mins(e.start);
    return { e, s, end: Math.max(mins(e.end), s + 30) };
  }).sort((a, b) => a.s - b.s || b.end - a.end);

  // Overlap layout: greedy columns within each cluster of overlapping events.
  let cluster = [], cols = [], clusterEnd = -1;
  const flush = () => { cluster.forEach((x) => (x.cols = cols.length)); cluster = []; cols = []; };
  for (const x of timed) {
    if (x.s >= clusterEnd) flush();
    let c = cols.findIndex((end) => end <= x.s);
    if (c < 0) { c = cols.length; cols.push(x.end); } else cols[c] = x.end;
    x.col = c;
    cluster.push(x);
    clusterEnd = Math.max(clusterEnd, x.end);
  }
  flush();

  const first = Math.min(7, ...timed.map((x) => Math.floor(x.s / 60)));
  const last = Math.max(22, ...timed.map((x) => Math.ceil(x.end / 60)));
  const span = (last - first) * 60;
  const pct = (m) => ((m - first * 60) / span) * 100;
  const hours = Array.from({ length: last - first }, (_, i) => `<div class="hr" style="top:${pct((first + i) * 60)}%"><span>${pad(first + i)}:00</span></div>`).join("");
  const blocks = timed.map(({ e, s, end, col, cols: n }) => `<div data-action="noop" class="blk ${isPast(e) ? "past" : ""} ${end - s < 50 ? "short" : ""}" style="--c:${esc(e.color)};top:${pct(s)}%;height:${pct(end) - pct(s)}%;left:${(col / n) * 100}%;width:${100 / n}%">
      ${face(e.calendar, e.color)}
      <div class="bt"><b>${esc(timeOf(e.start))} – ${esc(timeOf(e.end))}</b> ${esc(e.title)}${e.location ? `<small>${esc(e.location)}</small>` : ""}</div></div>`).join("");
  const nowM = new Date().getHours() * 60 + new Date().getMinutes();
  const now = date === localDate() && nowM >= first * 60 && nowM <= last * 60 ? `<div class="now" style="top:${pct(nowM)}%"></div>` : "";
  const meal = mealOn(date);
  const strip = [
    ...allDay.map((e) => `<span class="ad" style="--c:${esc(e.color)}">${face(e.calendar, e.color)}${esc(e.title)}</span>`),
    meal ? `<span class="ad meal">🍽️ ${esc(meal.title)}</span>` : "",
  ].filter(Boolean).join("");
  return `<div class="cal-day">
    ${strip ? `<div class="allday">${strip}</div>` : ""}
    <div class="hours">${hours}<div class="lane" data-action="cal-slot" data-first="${first}" data-last="${last}">${blocks}${now}</div>${timed.length || allDay.length ? "" : `<div class="empty nothing">Niets gepland.</div>`}</div></div>`;
}

const NOTE_COLORS = ["#fff4a8", "#ffd6e0", "#d4f1d4", "#d6e9ff", "#ffe2c4"];
const INK = ["#2b2a27", "#d9302b", "#2f6fc4", "#3f9a5b", "#8e44ad", "#e8892b"];

// Notes: one big sheet to draw or type on. A saved drawing can be opened again (tap it in the list), drawn on further
// and hung up again; every stroke can be undone.
const notesUi = { mode: "draw", edit: null }; // edit: the saved note being changed

function viewNotes(el) {
  el.dataset.static = "1";
  const notes = state.board?.notes ?? [];
  if (notesUi.mode === "list") {
    el.innerHTML = `<div class="notes-top"><button class="btn primary" data-action="note-new">✏️ Nieuw briefje</button><span class="notes-count">${notes.length ? `${notes.length} ${notes.length === 1 ? "briefje" : "briefjes"} — tik er een om te wijzigen` : "Nog geen briefjes"}</span></div>
      <div class="note-list">${notes.map((n, i) => noteHtml(n, i, null, true)).join("")}</div>`;
    return;
  }
  const people = state.board?.people ?? [];
  const edit = notesUi.edit;
  if (edit) pen.paper = edit.color;
  el.innerHTML = `
    <div class="draw-wrap">
      <div class="canvas-box" id="canvas-box"><canvas id="canvas"></canvas></div>
      <div class="tools">
        <div class="tool-row">
          <button class="btn" id="undo" data-action="undo-canvas" disabled>↩️ Ongedaan</button>
          <button class="btn" data-action="clear-canvas">🧽 Wissen</button>
        </div>
        <div class="swatches">${INK.map((c) => `<button class="swatch ${c === pen.ink ? "on" : ""}" data-ink="${c}" style="background:${c}"></button>`).join("")}</div>
        <div class="swatches ${edit?.kind === "drawing" ? "locked" : ""}">${NOTE_COLORS.map((c) => `<button class="swatch ${c === pen.paper ? "on" : ""}" data-paper="${c}" style="background:${c}"></button>`).join("")}</div>
        <textarea id="note-text" rows="2" placeholder="…of typ een briefje">${esc(edit?.text ?? "")}</textarea>
        <select id="note-author" class="btn"><option value="">Van wie?</option>${people.map((p) => { const v = `${p.emoji} ${p.name}`; return `<option ${v === edit?.author ? "selected" : ""}>${esc(v)}</option>`; }).join("")}</select>
        <button class="btn" data-action="note-list">📋 Briefjes${notes.length ? ` (${notes.length})` : ""}</button>
        <button class="btn primary" data-action="save-note">📌 ${edit ? "Opslaan" : "Ophangen"}</button>
        ${edit ? `<button class="btn" data-action="note-new">✕ Niet wijzigen</button>` : ""}
      </div>
    </div>`;
  setupCanvas(edit?.kind === "drawing" ? edit.image : null);
}

// Everything on the sheet is a list of operations (strokes and wipes) on top of an optional saved image, so undo is
// just dropping the last one and drawing the rest again.
const pen = { ink: INK[0], paper: NOTE_COLORS[0], ops: [], base: null, baseReady: false, ctx: null, width: 6, resize: null };

/** (Re)sizes the drawing buffer to the sheet; the operations are kept, so a rotated or resized screen just redraws. */
function canvasFit() {
  const canvas = $("#canvas");
  const box = $("#canvas-box");
  if (!canvas || !box) return;
  const ratio = (window.devicePixelRatio || 1) * scaleOf(box); // sharp when the board is scaled up
  canvas.width = box.clientWidth * ratio;
  canvas.height = box.clientHeight * ratio;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  pen.ctx = ctx;
  canvasRedraw();
}

function setupCanvas(baseSrc = null) {
  const canvas = $("#canvas");
  const box = $("#canvas-box");
  pen.ops = [];
  pen.base = null;
  pen.baseReady = false;
  canvasFit();
  pen.resize?.disconnect();
  pen.resize = new ResizeObserver(canvasFit);
  pen.resize.observe(box);
  if (!pen.onResize) addEventListener("resize", pen.onResize = () => canvasFit()); // a rescaled board keeps its layout size
  box.style.setProperty("--nc", pen.paper);
  if (baseSrc) {
    const img = new Image();
    img.onload = () => { pen.base = img; pen.baseReady = true; canvasRedraw(); };
    img.src = baseSrc;
  }
  canvasChanged();

  let stroke = null;
  const pos = (e) => { const r = canvas.getBoundingClientRect(), k = scaleOf(canvas); return [(e.clientX - r.left) / k, (e.clientY - r.top) / k]; };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    stroke = { ink: pen.ink, pts: [pos(e)] };
    pen.ops.push(stroke);
    canvasStroke(stroke, stroke.pts.length - 1);
    canvasChanged();
  };
  canvas.onpointermove = (e) => {
    if (!stroke) return;
    stroke.pts.push(pos(e));
    canvasStroke(stroke, stroke.pts.length - 1);
  };
  canvas.onpointerup = canvas.onpointercancel = () => (stroke = null);
}

/** Draws segment i of a stroke (a dot for the first point). */
function canvasStroke(st, i) {
  const ctx = pen.ctx;
  ctx.strokeStyle = ctx.fillStyle = st.ink;
  ctx.lineWidth = pen.width;
  const [x, y] = st.pts[i];
  if (i === 0) { ctx.beginPath(); ctx.arc(x, y, pen.width / 2, 0, Math.PI * 2); ctx.fill(); return; }
  ctx.beginPath(); ctx.moveTo(...st.pts[i - 1]); ctx.lineTo(x, y); ctx.stroke();
}

function canvasRedraw() {
  const canvas = $("#canvas");
  if (!canvas || !pen.ctx) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  pen.ctx.clearRect(0, 0, w, h);
  if (pen.baseReady) pen.ctx.drawImage(pen.base, 0, 0, w, h);
  for (const op of pen.ops) {
    if (op.wipe) pen.ctx.clearRect(0, 0, w, h);
    else op.pts.forEach((_, i) => canvasStroke(op, i));
  }
}

function canvasChanged() {
  const undo = $("#undo");
  if (undo) undo.disabled = !pen.ops.length;
}

/** Drawings are saved at 1024 px wide, on the paper colour, as PNG. */
function canvasPng() {
  const src = $("#canvas");
  const out = document.createElement("canvas");
  out.width = 1024;
  out.height = Math.round((1024 * src.height) / src.width);
  const ctx = out.getContext("2d");
  ctx.fillStyle = pen.paper;
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(src, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}

const TIMER_PRESETS = [["🥚", "Eitjes", 7], ["🍝", "Pasta", 10], ["🍕", "Pizza", 12], ["🪥", "Tanden", 2], ["📺", "Schermtijd", 30], ["🛁", "Bad", 20], ["🧹", "Opruimen", 15], ["😴", "Dutje", 45]];

function viewTimers(el) {
  el.dataset.static = "1";
  el.innerHTML = `<div id="running-timers"></div><div class="grid">${TIMER_PRESETS.map(([e, l, m]) => `<button class="tile" data-action="timer" data-label="${l}" data-min="${m}"><span>${e}</span>${l}<small>${m} min</small></button>`).join("")}</div>
    <h2 class="section-title">Zelf instellen</h2>
    <div class="grid">${[1, 3, 5, 15, 20, 25, 60].map((m) => `<button class="tile" data-action="timer" data-label="Timer" data-min="${m}"><span>⏲️</span>${m} min</button>`).join("")}</div>`;
}

let houseData = null;
async function pollHouse() {
  if (state.view !== "house") return;
  houseData = await get("/api/home").catch(() => null);
  if (state.view === "house") renderView();
  setTimeout(pollHouse, 5000);
}

const DOMAIN_ICON = { light: "💡", switch: "🔌", scene: "🎬", script: "▶️", cover: "🪟", fan: "🌀", media_player: "🔊", input_boolean: "🔘" };
function viewHouse(el) {
  const devices = houseData?.data ?? [];
  el.innerHTML = `${houseData?.demo ? `<p class="empty">Demo — koppel Home Assistant via HA_URL / HA_TOKEN / HA_ENTITIES.</p>` : ""}
    <div class="grid">${devices.map((d) => `<button class="tile ${d.on ? "on" : ""}" data-action="toggle" data-id="${esc(d.id)}" ${d.state === "unavailable" ? "disabled" : ""}>
      <span>${DOMAIN_ICON[d.domain] ?? "⚙️"}</span>${esc(d.name)}<small>${d.domain === "scene" || d.domain === "script" ? "starten" : d.on ? "aan" : "uit"}</small></button>`).join("") || `<div class="empty">Geen apparaten ingesteld.</div>`}</div>`;
}

// ---------- Muziek: Sonos favourites (Spotify lists, radio) via Home Assistant ----------

let musicData = null;
let musicTimer = null;
async function pollMusic() {
  clearTimeout(musicTimer);
  if (state.view !== "music") return;
  musicData = await get("/api/music").catch(() => musicData ?? { data: null, error: "offline" });
  if (state.view === "music") renderView();
  musicTimer = setTimeout(pollMusic, 5000);
}

function viewMusic(el) {
  if (!musicData) return (el.innerHTML = `<div class="empty">Even luisteren…</div>`);
  const speakers = musicData.data ?? [];
  const head = musicData.demo ? `<p class="empty">Demo — koppel Home Assistant met een Sonos.</p>` : musicData.error && !speakers.length ? `<p class="empty">⚠️ Home Assistant niet bereikbaar.</p>` : "";
  el.innerHTML = head + (speakers.map((sp) => {
    const off = !sp.available;
    const vol = sp.volume == null ? "" : `<span class="mu-vol"><button class="btn" data-action="music" data-id="${esc(sp.id)}" data-do="volume" data-value="${Math.max(0, sp.volume - 0.05)}" ${off ? "disabled" : ""}>🔉</button>
      <b>${Math.round(sp.volume * 100)}</b><button class="btn" data-action="music" data-id="${esc(sp.id)}" data-do="volume" data-value="${sp.volume + 0.05}" ${off || sp.volume >= 0.6 ? "disabled" : ""}>🔊</button></span>`;
    const ctl = (act, label) => `<button class="btn mu-ctl" data-action="music" data-id="${esc(sp.id)}" data-do="${act}" ${off ? "disabled" : ""}>${label}</button>`;
    return `<section class="mu-speaker ${off ? "off" : ""}">
      <div class="mu-now"><span class="mu-name">🔈 ${esc(sp.name)}</span>
        <span class="mu-track">${off ? "staat uit of is niet thuis" : sp.title ? `${sp.playing ? "♪ " : ""}${esc(sp.title)}${sp.artist ? ` <small>${esc(sp.artist)}</small>` : ""}` : sp.playing ? "speelt" : "stil"}</span>
        <span class="mu-ctls">${ctl("previous", "⏮")}${ctl(sp.playing ? "pause" : "play", sp.playing ? "⏸" : "▶️")}${ctl("next", "⏭")}${vol}</span></div>
      <div class="grid">${sp.favorites.map((f) => `<button class="tile ${f.name === sp.source && sp.playing ? "on" : ""}" data-action="music" data-id="${esc(sp.id)}" data-do="favorite" data-value="${esc(f.name)}" ${off ? "disabled" : ""}>
        <span>${f.radio ? "📻" : "🎵"}</span>${esc(f.name)}</button>`).join("") || `<div class="empty">Geen Sonos-favorieten. Voeg ze toe in de Sonos-app.</div>`}</div>
    </section>`;
  }).join("") || `<div class="empty">Geen speakers gevonden.</div>`);
}

let mapData = null;
let mapFresh = false;
let mapTimer = null;
let mapEdit = false; // parent is dragging icons to where the devices really are
let mapDrag = null;
let mapDrawnUntil = 0; // the map is being drawn: polls must not re-render (that would cut the animation short)
const MAP_DRAW_MS = 2600;
const mapPinning = () => mapEdit && !state.pin;
async function pollMap() {
  clearTimeout(mapTimer);
  if (state.view !== "map") return;
  mapData = await get("/api/map").catch((e) => ({ data: null, error: e.message }));
  if (state.view === "map" && !mapDrag && !mapPinning()) renderView();
  mapTimer = setTimeout(pollMap, 4000);
}

function viewMap(el, first = false) {
  if (mapPinning()) return pinPad(el);
  if (!mapData) { el.innerHTML = `<div class="mm"><div class="mm-empty">De kaart tekent zich…</div></div>`; return; }
  if (!first && Date.now() < mapDrawnUntil) return;
  el.innerHTML = mapHtml(mapData, { fresh: mapFresh, edit: mapEdit });
  if (mapFresh) mapDrawnUntil = Date.now() + MAP_DRAW_MS;
  mapFresh = false;
}

/** Edit mode: drag an icon within its floor; drop saves its centre (metres), drop outside the house → automatic again. */
function svgPoint(svg, e) {
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  return [p.x, p.y];
}
document.addEventListener("pointerdown", (e) => {
  const g = e.target.closest?.(".mm.editing .mm-drag");
  if (!g) return;
  e.preventDefault();
  const svg = g.ownerSVGElement;
  mapDrag = { g, svg, start: svgPoint(svg, e), d: [0, 0] };
  g.classList.add("dragging");
  g.setPointerCapture(e.pointerId);
});
document.addEventListener("pointermove", (e) => {
  if (!mapDrag) return;
  const [x, y] = svgPoint(mapDrag.svg, e);
  mapDrag.d = [x - mapDrag.start[0], y - mapDrag.start[1]];
  mapDrag.g.setAttribute("transform", `translate(${mapDrag.d[0]} ${mapDrag.d[1]})`);
});
const endDrag = (cancel) => async () => {
  if (!mapDrag) return;
  const { g, d } = mapDrag;
  mapDrag = null;
  const moved = Math.hypot(d[0], d[1]) > 0.1;
  if (cancel || !moved) { g.removeAttribute("transform"); g.classList.remove("dragging"); return; }
  const x = Number(g.dataset.cx) + d[0], y = Number(g.dataset.cy) + d[1];
  const inside = x >= 0 && x <= 8 && y >= 0 && y <= 12;
  await safe(async () => {
    const r = await api("PUT", "/api/map/spots", { id: g.dataset.id, x: inside ? x : null, y: inside ? y : null }, true);
    mapData = { ...mapData, spots: r.spots };
    if (!inside) toast("Terug automatisch geplaatst");
  });
  if (state.view === "map") renderView();
};
document.addEventListener("pointerup", endDrag(false));
document.addEventListener("pointercancel", endDrag(true));

function viewPhotos(el) {
  const photos = [...state.memory, ...state.random];
  el.innerHTML = photos.length
    ? `<div class="grid" style="grid-template-columns:repeat(4,1fr)">${photos.slice(0, 24).map((p) => `<img src="/api/photos/${esc(p.id)}" style="width:100%;height:180px;object-fit:cover;border-radius:14px" loading="lazy" alt="">`).join("")}</div>
       <p><button class="btn primary" data-action="saver">📰 Het dagblad</button></p>`
    : `<p class="empty">Koppel Immich (IMMICH_URL / IMMICH_API_KEY) om familiefoto's te tonen.</p>`;
}

async function viewRewards(el) {
  const kids = (state.board?.people ?? []).filter((p) => p.role === "child");
  const who = state.viewArg?.member ?? kids[0]?.id;
  const data = await get("/api/rewards");
  if (state.view !== "rewards") return;
  const me = state.board.people.find((p) => p.id === who);
  const available = me ? me.points - me.pendingPoints : 0;
  const names = Object.fromEntries(state.board.people.map((p) => [p.id, p]));
  el.innerHTML = `
    <div class="who">${kids.map((k) => `<button class="${k.id === who ? "on" : ""}" style="--c:${esc(k.color)}" data-action="rewards-who" data-id="${k.id}">${esc(k.emoji)} ${esc(k.name)} · ${k.points}⭐</button>`).join("")}</div>
    <div class="grid">${data.rewards.map((r) => `<button class="tile" data-action="request-reward" data-id="${r.id}" data-member="${who}" ${available < r.cost ? "disabled" : ""}>
      <span>${esc(r.emoji)}</span>${esc(r.title)}<small>${r.cost}⭐</small></button>`).join("")}</div>
    <h2 class="section-title">Wacht op goedkeuring</h2>
    ${data.pending.map((q) => `<div class="req"><span class="grow">${esc(names[q.member_id]?.emoji ?? "")} ${esc(names[q.member_id]?.name ?? "")}: ${esc(q.title)} (${q.cost}⭐)</span>
      <button class="btn primary" data-action="decide" data-id="${q.id}" data-d="approve">✓ Goed</button>
      <button class="btn danger" data-action="decide" data-id="${q.id}" data-d="reject">✕</button></div>`).join("") || `<div class="empty">Niets</div>`}`;
}

// Stars for kids who can't read numbers yet: every star drawn, in ten-frames (2 rows of 5), so "a full box" is ten.
// Stars already promised to a requested reward are drawn faded.
const STAR_SIZES = [[1, 92], [2, 70], [4, 54], [6, 40], [10, 30], [Infinity, 22]];

function viewStars(el, first) {
  const p = state.board?.people.find((x) => x.id === state.viewArg);
  if (!p) return close();
  $("#sheet-title").textContent = `${p.emoji} ${p.name}`;
  const total = Math.max(0, p.points);
  const held = Math.min(total, Math.max(0, p.pendingPoints ?? 0));
  const key = `${p.id}/${total}/${held}`;
  if (!first && el.dataset.stars === key) return; // board polls re-render; don't replay the animation
  const seen = first || !el.dataset.stars ? 0 : Number(el.dataset.stars.split("/")[1]); // only new stars pop in
  el.dataset.stars = key;
  const frames = Math.max(1, Math.ceil(total / 10));
  const size = STAR_SIZES.find(([max]) => frames <= max)[1];
  const step = Math.min(90, 1800 / Math.max(total, 1));
  let i = 0;
  const frame = () => `<div class="ten">${Array.from({ length: 10 }, () => {
    const n = i++;
    if (n >= total) return `<i class="slot"></i>`;
    return `<i class="star ${n >= total - held ? "held" : ""} ${n < seen ? "still" : ""}" style="--d:${Math.round(Math.max(0, n - seen) * step)}ms">★</i>`;
  }).join("")}</div>`;
  el.innerHTML = `<div class="stars" style="--s:${size}px">
    <div class="stars-who" style="--c:${esc(p.color)}">${esc(p.emoji)}</div>
    <div class="tens">${Array.from({ length: frames }, frame).join("")}</div>
    ${total ? "" : `<div class="stars-empty">🙂 ➜ ✅ ➜ ⭐</div>`}
    <button class="btn primary" data-action="open" data-view="rewards" data-member="${p.id}">🎁</button>
  </div>`;
}

async function viewPerson(el) {
  const p = state.board?.people.find((x) => x.id === state.viewArg);
  if (!p) return close();
  $("#sheet-title").textContent = `${p.emoji} ${p.name} · ${p.points}⭐`;
  const ledger = await get(`/api/members/${p.id}/ledger`);
  if (state.view !== "person") return;
  const part = (k) => p.routines.filter((r) => r.part === k).map((r) => itemHtml("routine", r, p.id)).join("") || `<div class="empty">—</div>`;
  el.innerHTML = `<div class="person">
    <div class="col"><h2>☀️ Ochtend</h2><div class="items">${part("morning")}</div><h2 class="section-title">🌙 Avond</h2><div class="items">${part("evening")}</div></div>
    <div class="col"><h2>Taken vandaag</h2><div class="items">${p.chores.map((c) => itemHtml("chore", c, p.id)).join("") || `<div class="empty">Geen taken vandaag</div>`}</div>
      <p><button class="btn primary" data-action="open" data-view="rewards" data-member="${p.id}">🎁 Beloningen</button></p></div>
    <div class="col ledger"><h2>Punten</h2>${ledger.map((l) => `<div><span>${esc(l.reason)}</span><b class="${l.delta > 0 ? "plus" : "min"}">${l.delta > 0 ? "+" : ""}${l.delta}</b></div>`).join("") || `<div class="empty">Nog geen punten</div>`}</div>
  </div>`;
}

// ---------- admin ----------

const DAYS = ["ma", "di", "wo", "do", "vr", "za", "zo"];
const ADMIN = {
  members: { label: "Gezin", fields: { name: ["Naam", "text"], role: ["Rol", "enum", { parent: "Ouder", child: "Kind" }], emoji: ["Emoji", "text"], color: ["Kleur", "color"], birthday: ["Verjaardag", "date"], sort: ["Volgorde", "number"] }, show: (r) => `${r.emoji} ${r.name}`, sub: (r) => (r.role === "child" ? "kind" : "ouder") + (r.birthday ? ` · 🎂 ${r.birthday}` : "") },
  chores: { label: "Taken", fields: { title: ["Taak", "text"], emoji: ["Emoji", "text"], points: ["Punten", "number"], member_id: ["Voor", "member"], days: ["Dagen", "days"], active: ["Actief", "bool"], sort: ["Volgorde", "number"] }, show: (r) => `${r.emoji} ${r.title}`, sub: (r) => `${memberName(r.member_id) ?? "iedereen"} · ${r.points}⭐ · ${daysLabel(r.days)}${r.active ? "" : " · uit"}` },
  routines: { label: "Routines", fields: { member_id: ["Voor", "member"], part: ["Moment", "enum", { morning: "Ochtend", evening: "Avond" }], title: ["Stap", "text"], emoji: ["Emoji", "text"], days: ["Dagen", "days"], sort: ["Volgorde", "number"] }, show: (r) => `${r.emoji} ${r.title}`, sub: (r) => `${memberName(r.member_id)} · ${r.part === "morning" ? "ochtend" : "avond"} · ${daysLabel(r.days)}` },
  rewards: { label: "Beloningen", fields: { title: ["Beloning", "text"], emoji: ["Emoji", "text"], cost: ["Kost", "number"], active: ["Actief", "bool"], sort: ["Volgorde", "number"] }, show: (r) => `${r.emoji} ${r.title}`, sub: (r) => `${r.cost}⭐${r.active ? "" : " · uit"}` },
  countdowns: { label: "Aftellen", fields: { title: ["Wat", "text"], date: ["Datum", "date"], emoji: ["Emoji", "text"] }, show: (r) => `${r.emoji} ${r.title}`, sub: (r) => r.date },
};
const memberName = (id) => state.board?.people.find((p) => p.id === id)?.name;
const daysLabel = (d) => (d ? d.split(",").map((n) => DAYS[n - 1]).join(" ") : "elke dag");

async function viewAdmin(el) {
  el.dataset.static = "1";
  if (!state.pin) return pinPad(el);
  const tabs = [...Object.entries(ADMIN).map(([k, v]) => [k, v.label]), ["points", "Punten"], ["settings", "Instellingen"]];
  const tab = state.adminTab;
  let body = "";
  try {
    if (ADMIN[tab]) body = await adminTable(tab);
    else if (tab === "points") body = adminPoints();
    else body = await adminSettings();
  } catch (e) {
    if (!state.pin) return pinPad(el);
    body = `<p class="empty">${esc(e.message)}</p>`;
  }
  if (state.view !== "admin") return;
  el.innerHTML = `<div class="tabs">${tabs.map(([k, l]) => `<button class="chip ${k === tab ? "on" : ""}" data-action="admin-tab" data-tab="${k}">${l}</button>`).join("")}
    <button class="chip" data-action="lock" style="margin-left:auto">🔒 Vergrendel</button></div>${body}`;
}

function pinPad(el, entered = "") {
  const pad = `<p class="empty" style="text-align:center">Ouder-PIN</p><div class="pin-dots">${"●".repeat(entered.length) || "&nbsp;"}</div>
    <div class="pinpad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, "⌫", 0, "OK"].map((k) => `<button data-action="pin" data-k="${k}" data-v="${entered}">${k}</button>`).join("")}</div>`;
  // The map sheet has no header, so it gets its own way back.
  el.innerHTML = state.view === "map" ? `<div class="mm-pin">${pad}<button class="mm-close" data-action="map-edit-done">Terug naar de kaart</button></div>` : pad;
}

async function adminTable(table) {
  const rows = await api("GET", `/api/admin/${table}`, undefined, true);
  const def = ADMIN[table];
  const edit = state.adminEdit;
  const current = edit === "new" ? {} : rows.find((r) => r.id === edit);
  return `<div class="rows">${rows.map((r) => `<div class="row"><span class="grow">${esc(def.show(r))} <small>${esc(def.sub(r))}</small></span>
      <button class="chip" data-action="admin-edit" data-id="${r.id}">✏️</button>
      <button class="chip" data-action="admin-del" data-table="${table}" data-id="${r.id}">🗑️</button></div>`).join("")}</div>
    ${current ? adminForm(table, current) : `<p><button class="btn primary" data-action="admin-edit" data-id="new">＋ Toevoegen</button></p>`}`;
}

function adminForm(table, r) {
  const fields = ADMIN[table].fields;
  const people = state.board?.people ?? [];
  const input = (key, [label, type, opts]) => {
    const v = r[key] ?? "";
    if (type === "enum") return `<label>${label}<select name="${key}">${Object.entries(opts).map(([k, l]) => `<option value="${k}" ${v === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>`;
    if (type === "member") return `<label>${label}<select name="${key}">${table === "chores" ? `<option value="">Iedereen (wie helpt)</option>` : ""}${people.map((p) => `<option value="${p.id}" ${v === p.id ? "selected" : ""}>${esc(p.emoji + " " + p.name)}</option>`).join("")}</select></label>`;
    if (type === "bool") return `<label>${label}<select name="${key}"><option value="1" ${v !== 0 ? "selected" : ""}>Ja</option><option value="0" ${v === 0 ? "selected" : ""}>Nee</option></select></label>`;
    if (type === "days") {
      const on = String(v).split(",").filter(Boolean).map(Number);
      return `<label>${label} <small>(niets = elke dag)</small><div class="days" data-days="${key}">${DAYS.map((d, i) => `<button type="button" class="${on.includes(i + 1) ? "on" : ""}" data-action="day" data-d="${i + 1}">${d}</button>`).join("")}</div></label>`;
    }
    return `<label>${label}<input name="${key}" type="${type}" value="${esc(v)}"></label>`;
  };
  return `<form class="form" id="admin-form" data-table="${table}" data-id="${r.id ?? ""}">${Object.entries(fields).map(([k, f]) => input(k, f)).join("")}
    <div class="actions"><button type="button" class="btn primary" data-action="admin-save">💾 Bewaren</button><button type="button" class="btn" data-action="admin-cancel">Annuleren</button></div></form>`;
}

function adminPoints() {
  const kids = state.board?.people ?? [];
  return `<div class="rows">${kids.map((p) => `<div class="row"><span class="grow">${esc(p.emoji)} ${esc(p.name)} <small>${p.points}⭐</small></span>
    ${[-5, -1, 1, 5, 10].map((d) => `<button class="chip" data-action="points" data-id="${p.id}" data-d="${d}">${d > 0 ? "+" : ""}${d}</button>`).join("")}</div>`).join("")}</div>`;
}

async function adminSettings() {
  const s = state.status;
  const yes = (b) => (b ? "✅" : "—");
  return `<div class="rows">
    <div class="row"><span class="grow">Google Agenda</span>${yes(s?.integrations.calendar)}</div>
    <div class="row"><span class="grow">Weer</span>${esc(s?.integrations.weather)}</div>
    <div class="row"><span class="grow">Ophaling (Recycle!)</span>${yes(s?.integrations.recycle)}</div>
    <div class="row"><span class="grow">Food planner</span>${yes(s?.integrations.foodPlanner)}</div>
    <div class="row"><span class="grow">Immich</span>${yes(s?.integrations.immich)}</div>
    <div class="row"><span class="grow">Home Assistant</span>${yes(s?.integrations.homeAssistant)}</div>
    <div class="row"><span class="grow">Praten met Hermes (spraakherkenning)</span>${yes(s?.integrations.voice?.listen)}</div>
    <div class="row"><span class="grow">Stem van Hermes</span><span>${s?.integrations.voice?.serverVoice ? "server" : "dit toestel"}</span><button class="btn" data-action="test-voice">🔊 Test</button><span id="voice-test"></span></div>
  </div>
  <form class="form" id="pin-form"><label>Nieuwe ouder-PIN<input name="pin" type="password" inputmode="numeric" pattern="[0-9]*"></label>
    <div class="actions"><button type="button" class="btn primary" data-action="save-pin">PIN wijzigen</button></div></form>
  <form class="form" id="event-form"><label>Nieuwe afspraak<input name="title" placeholder="Wat?"></label><label>Datum<input name="date" type="date" value="${localDate()}"></label>
    <label>Uur (leeg = hele dag)<input name="time" type="time"></label>
    <label>Herhalen<select name="repeat">${REPEAT_OPTS.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select></label>
    <label>Herhalen tot (leeg = altijd)<input name="until" type="date"></label>
    ${s?.calendars?.length > 1 ? `<label>Voor wie?<select name="calendar">${s.calendars.map((c) => `<option value="${esc(c.label)}">${esc(c.label)}</option>`).join("")}</select></label>` : ""}
    <div class="actions"><button type="button" class="btn primary" data-action="add-event" ${s?.integrations.calendar ? "" : "disabled"}>📅 Toevoegen</button></div></form>
  <p><button class="btn" data-action="reload">🔄 Herladen</button></p>`;
}

// ---------- eten (food-planner) ----------

const FOOD_FILTERS = [["kids", "🧒 Kindvriendelijk"], ["quick", "⚡ ≤ 30 min"], ["easy", "👌 Makkelijk"], ["veggie", "🥦 Veggie"], ["fish", "🐟 Vis"], ["healthy", "💚 Gezond"], ["favorite", "⭐ Favoriet"], ["hellofresh", "📦 HelloFresh"], ["dessert", "🍰 Dessert"]];
const QUICK_NOTES = ["🍕 Pizza-avond", "🍽️ Uit eten", "🥡 Restjes", "🍟 Frietjes"];
const food = { mode: "week", week: null, plan: null, shop: null, status: null, recipe: null, servings: 4, done: new Set(), pick: null };
const foodImg = (p) => (p ? (p.startsWith("/images/") ? `/api/meals/image?path=${encodeURIComponent(p)}` : p) : null);
const mondayOf = (date) => { const d = new Date(date + "T12:00:00"); return addDays(date, -((d.getDay() + 6) % 7)); };
const fmtQty = (q) => (q == null ? "" : Number.isInteger(q) ? String(q) : q < 1 && [0.25, 0.5, 0.75].includes(Math.round(q * 4) / 4) ? { 0.25: "¼", 0.5: "½", 0.75: "¾" }[Math.round(q * 4) / 4] : String(Math.round(q * 10) / 10).replace(".", ","));

function viewFood(el) {
  el.dataset.static = "1";
  if (!food.week) food.week = mondayOf(localDate());
  el.innerHTML = `<div id="food"></div>`;
  loadFood();
}

async function loadFood() {
  try {
    food.status ??= await get("/api/food/status").catch(() => ({}));
    if (food.mode === "shop") food.shop = await get(`/api/food/shopping?week=${food.week}`);
    else {
      food.plan = await get(`/api/food/plan?start=${food.week}`);
      if (food.status.hellofresh && !food.box) food.box = await get("/api/food/hellofresh/box").catch(() => null);
    }
    renderFood();
  } catch (e) {
    $("#food").innerHTML = `<p class="empty">${esc(e.message)}</p>`;
  }
}

function foodTabs() {
  const range = `${dayName(food.week, { day: "numeric", month: "short" })} – ${dayName(addDays(food.week, 6), { day: "numeric", month: "short" })}`;
  return `<div class="food-bar"><div class="tabs">
      <button class="chip ${food.mode === "week" ? "on" : ""}" data-action="food-mode" data-mode="week">📅 Weekmenu</button>
      <button class="chip ${food.mode === "shop" ? "on" : ""}" data-action="food-mode" data-mode="shop">🛒 Boodschappen</button></div>
    <div class="food-nav"><button class="chip" data-action="food-week" data-d="-7">◀</button><b>${esc(range)}</b><button class="chip" data-action="food-week" data-d="7">▶</button></div></div>`;
}

function renderFood() {
  const el = $("#food");
  if (!el) return;
  if (food.mode === "pick") return renderPick(el);
  if (food.mode === "recipe") return renderRecipe(el);
  if (food.mode === "shop") return renderShop(el);
  const entries = food.plan?.entries ?? [];
  const today = localDate();
  el.innerHTML = foodTabs() + hfStrip() + `<div class="food-week">${Array.from({ length: 7 }, (_, i) => {
    const date = addDays(food.week, i);
    const list = entries.filter((e) => e.date === date);
    return `<div class="fd ${date === today ? "today" : ""} ${date < today ? "past" : ""}" data-date="${date}">
      <div class="day-head ${date === today ? "today" : ""}">${esc(dayName(date, { weekday: "short", day: "numeric" }))}</div>
      ${list.map((e) => `<div class="fd-meal" data-entry="${e.id}" data-date="${date}">
          <button class="fd-main" ${e.recipe ? `data-action="food-recipe" data-id="${e.recipe.id}" data-servings="${e.servings}"` : "disabled"}>
            ${e.recipe?.image ? `<img src="${esc(foodImg(e.recipe.image))}" alt="" loading="lazy">` : `<div class="ph">${e.recipe ? "🍽️" : "📝"}</div>`}
            <span>${esc(e.recipe?.title ?? e.note)}</span>${e.recipe?.totalMinutes ? `<small>⏱ ${e.recipe.totalMinutes} min · ${e.servings} p.</small>` : ""}</button>
          <div class="fd-tools"><button class="chip" data-action="food-pick" data-date="${date}" data-entry="${e.id}">✎</button><button class="chip" data-action="food-unplan" data-entry="${e.id}">🗑</button></div>
        </div>`).join("")}
      <button class="fd-add" data-action="food-pick" data-date="${date}">＋ ${list.length ? "Nog iets" : "Kies"}</button>
    </div>`;
  }).join("")}</div>
  <div class="food-import"><input id="food-url" placeholder="Plak een receptlink (HelloFresh, Dagelijkse Kost, …) om te importeren"><button class="btn" data-action="food-import">📥 Importeren</button></div>`;
}

function hfStrip() {
  const meals = food.box?.meals ?? [];
  if (!meals.length) return "";
  return `<div class="hf"><div class="hf-head">📦 HelloFresh-box <small>${esc(food.box.weeks.join(" · "))}</small></div><div class="hf-row">${meals.map((m, i) => `
    <div class="hf-meal">${m.image ? `<img src="${esc(m.image)}" alt="" loading="lazy">` : ""}
      <div><b>${esc(m.name)}</b>${m.planned?.next ? `<small>✓ ${esc(dayName(m.planned.next, { weekday: "short", day: "numeric" }))}</small>`
        : m.recipeId ? `<button class="chip" data-action="hf-plan" data-i="${i}">📅 Inplannen</button>`
        : `<button class="chip" data-action="hf-sync">📥 Importeren</button>`}</div></div>`).join("")}</div>
    ${food.hfPlan != null ? `<div class="hf-days">Welke dag? ${Array.from({ length: 7 }, (_, d) => addDays(food.week, d)).map((date) => `<button class="chip" data-action="hf-day" data-date="${date}">${esc(dayName(date, { weekday: "short", day: "numeric" }))}</button>`).join("")}<button class="chip" data-action="hf-cancel">✕</button></div>` : ""}</div>`;
}

function renderPick(el) {
  const p = food.pick;
  el.innerHTML = `<div class="food-bar"><button class="chip" data-action="food-back">◀ Terug</button><b>${esc(dayName(p.date))}</b><span></span></div>
    <div class="pick-search"><input id="pick-q" placeholder="Zoek op gerecht of ingrediënt…" value="${esc(p.q)}"></div>
    <div class="ask-ideas">${FOOD_FILTERS.map(([k, l]) => `<button class="chip ${p.filters.includes(k) ? "on" : ""}" data-action="pick-filter" data-f="${k}">${l}</button>`).join("")}</div>
    <div class="ask-ideas">${QUICK_NOTES.map((n) => `<button class="chip" data-action="pick-note" data-note="${esc(n)}">${esc(n)}</button>`).join("")}</div>
    <div id="pick-list" class="pick-list"></div>`;
  $("#pick-q").addEventListener("input", () => { p.q = $("#pick-q").value; clearTimeout(renderPick.t); renderPick.t = setTimeout(loadPick, 250); });
  loadPick();
}

async function loadPick() {
  const p = food.pick;
  p.list = await get(`/api/food/recipes?q=${encodeURIComponent(p.q)}&filters=${p.filters.join(",")}`).catch((e) => (toast(e.message), []));
  const box = $("#pick-list");
  if (!box) return;
  box.innerHTML = p.list.map((r) => `<button class="pick" data-action="pick-recipe" data-id="${r.id}">
      ${r.image ? `<img src="${esc(foodImg(r.image))}" alt="" loading="lazy">` : `<div class="ph">🍽️</div>`}
      <span>${r.favorite ? "⭐ " : ""}${esc(r.title)}</span><small>${r.totalMinutes ? `⏱ ${r.totalMinutes} min` : ""}${r.childFriendly ? " · 🧒" : ""}${r.planned?.next ? ` · gepland ${esc(dayName(r.planned.next, { day: "numeric", month: "short" }))}` : r.planned?.last ? ` · laatst ${esc(dayName(r.planned.last, { day: "numeric", month: "short" }))}` : ""}</small></button>`).join("")
    || `<p class="empty">Niets gevonden.</p>`;
}

async function renderRecipe(el) {
  const r = food.recipe;
  if (!r) return;
  const f = r.servings > 0 ? food.servings / r.servings : 1;
  el.innerHTML = `<div class="food-bar"><button class="chip" data-action="food-back">◀ Terug</button><b>${esc(r.title)}</b><span></span></div>
    <div class="cook">
      <div class="cook-side">
        ${r.image ? `<img src="${esc(foodImg(r.image))}" alt="">` : ""}
        <div class="servings"><button class="chip" data-action="cook-serv" data-d="-1">−</button><b>${food.servings} personen</b><button class="chip" data-action="cook-serv" data-d="1">＋</button></div>
        <ul class="cook-ing">${r.ingredients.map((i, n) => `<li class="${food.done.has("i" + n) ? "done" : ""}" data-action="cook-tick" data-k="i${n}"><b>${esc([fmtQty(i.quantity == null ? null : i.quantity * f), i.unit].filter(Boolean).join(" "))}</b> ${esc(i.name)}</li>`).join("")}</ul>
      </div>
      <ol class="cook-steps">${r.steps.map((st, n) => `<li class="${food.done.has("s" + n) ? "done" : ""}" data-action="cook-tick" data-k="s${n}">${esc(st)}</li>`).join("")}</ol>
    </div>`;
}

function renderShop(el) {
  const s = food.shop ?? { items: [], pantry: [], extras: [] };
  const open = s.items.filter((i) => !i.checked).length + s.extras.filter((e) => !e.checked).length;
  el.innerHTML = foodTabs() + `<div class="shop">
    <div class="shop-add"><input id="shop-new" placeholder="Iets toevoegen (melk, batterijen, …)"><button class="btn primary" data-action="shop-add">＋</button>
      ${food.status?.bring ? `<button class="btn" data-action="shop-send" data-to="bring">📲 Naar Bring!</button>` : ""}${food.status?.ah ? `<button class="btn" data-action="shop-send" data-to="ah">🛒 Naar AH</button>` : ""}</div>
    <p class="empty">${open} te kopen${s.meals ? ` · voor ${s.meals} maaltijden` : ""}${s.boxMeals ? ` · 📦 ${s.boxMeals} uit de HelloFresh-box (zit in de doos)` : ""}</p>
    <div class="shop-list">
      ${s.items.map((i) => `<button class="shop-item ${i.checked ? "done" : ""}" data-action="shop-check" data-key="${esc(i.key)}" data-on="${i.checked ? 1 : 0}"><span>${esc(i.name)}</span><small>${esc(i.amountText)}</small></button>`).join("")}
      ${s.extras.map((e) => `<button class="shop-item ${e.checked ? "done" : ""}" data-action="shop-extra" data-id="${e.id}" data-on="${e.checked ? 1 : 0}"><span>${esc(e.text)}</span><small>extra</small></button>`).join("")}
    </div>
    ${s.pantry.length ? `<h2 class="section-title">In de kast? Tik aan wat op is</h2><div class="ask-ideas">${s.pantry.map((i) => `<button class="chip" data-action="shop-need" data-key="${esc(i.key)}">${esc(i.name)}</button>`).join("")}</div>` : ""}
    ${s.extras.some((e) => e.checked) ? `<p><button class="chip" data-action="shop-clear">🧹 Afgevinkte extra's wissen</button></p>` : ""}
  </div>`;
}

/** Weekmenu: drag a meal onto another day; it keeps its recipe, note and servings. A tap still opens the recipe. */
let mealDrag = null;
let mealDropAt = 0;
// The click that ends a drag must not open the recipe.
document.addEventListener("click", (e) => { if (Date.now() - mealDropAt < 400) { e.stopPropagation(); e.preventDefault(); } }, { capture: true });
document.addEventListener("pointerdown", (e) => {
  const card = e.target.closest?.(".fd-meal");
  if (!card || e.target.closest(".fd-tools")) return;
  mealDrag = { card, id: e.pointerId, x: e.clientX, y: e.clientY, k: scaleOf(card), on: false, over: null };
});
document.addEventListener("pointermove", (e) => {
  const d = mealDrag;
  if (!d || e.pointerId !== d.id) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y;
  if (!d.on) {
    if (Math.hypot(dx, dy) < 12) return;
    d.on = true;
    d.card.setPointerCapture(e.pointerId);
    d.card.classList.add("dragging");
  }
  d.card.style.transform = `translate(${dx / d.k}px, ${dy / d.k}px)`; // the card lives inside the scaled board
  const col = document.elementsFromPoint(e.clientX, e.clientY).filter((n) => !d.card.contains(n)).map((n) => n.closest(".fd")).find(Boolean) ?? null;
  if (col !== d.over) { d.over?.classList.remove("drop"); d.over = col; col?.classList.add("drop"); }
});
const endMealDrag = (cancel) => async (e) => {
  const d = mealDrag;
  if (!d || e.pointerId !== d.id) return;
  mealDrag = null;
  if (!d.on) return;
  d.over?.classList.remove("drop");
  d.card.classList.remove("dragging");
  d.card.style.transform = "";
  mealDropAt = Date.now();
  const to = d.over?.dataset.date;
  if (cancel || !to || to === d.card.dataset.date) return;
  d.over.insertBefore(d.card, d.over.querySelector(".fd-add"));
  await safe(async () => {
    await foodWrite("PUT", `/api/food/plan/${d.card.dataset.entry}`, { date: to });
    toast(`Verplaatst naar ${dayName(to, { weekday: "long" })}`);
  });
  loadFood();
};
document.addEventListener("pointerup", endMealDrag(false));
document.addEventListener("pointercancel", endMealDrag(true));

async function foodWrite(method, path, body) {
  await api(method, path, body);
  refresh("meals", "/api/meals", renderDinner);
}

// ---------- vraag hermes ----------

const ASK_IDEAS = ["Welke speelkeuken voor een 4-jarige?", "Wat kunnen we dit weekend doen met de kinderen?", "Snel recept met wat we in huis hebben", "Waarom is de lucht blauw? Leg uit voor een kind"];
let askData = null;
let askThread = null;

function viewAsk(el) {
  el.dataset.static = "1";
  el.innerHTML = `
    <div class="ask-form">
      <div id="ask-reply" class="ask-reply" hidden></div>
      <textarea id="ask-q" rows="2" placeholder="Wat wil je weten? Tik op 🎤 op het toetsenbord om in te spreken."></textarea>
      <button class="btn primary" data-action="ask">Vraag</button>
    </div>
    <div class="ask-ideas">${ASK_IDEAS.map((q) => `<button class="chip" data-action="ask-idea" data-q="${esc(q)}">${esc(q)}</button>`).join("")}</div>
    <div id="ask-list" class="ask-list"></div>`;
  renderAskList();
}

const host = (url) => { try { return esc(new URL(url.replace(/&amp;/g, "&")).hostname.replace(/^www\./, "")); } catch { return "link"; } };

function md(text) {
  const inline = (t) => esc(t)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_m, label, url) => `<span class="ask-link">${label}<small>${host(url)}</small></span>`)
    .replace(/(^|\s)(https?:\/\/[^\s<]+)/g, (_m, sp, url) => `${sp}<span class="ask-link"><small>${host(url)}</small></span>`);
  let html = "", list = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const item = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)/);
    if (item) { if (!list) { html += "<ul>"; list = true; } html += `<li>${inline(item[1])}</li>`; continue; }
    if (list) { html += "</ul>"; list = false; }
    if (!line || /^\|?[-:| ]+\|?$/.test(line)) continue;
    const h = line.match(/^#{1,6}\s+(.*)/);
    html += h ? `<h4>${inline(h[1])}</h4>` : `<p>${inline(line.replace(/^\||\|$/g, "").replace(/\s*\|\s*/g, " · "))}</p>`;
  }
  return html + (list ? "</ul>" : "");
}

function renderAskList() {
  const box = $("#ask-list");
  if (!box) return;
  if (askData && !askData.enabled) { box.innerHTML = `<p class="empty">Hermes is nog niet gekoppeld (HERMES_URL / HERMES_API_KEY).</p>`; return; }
  const asks = askData?.data ?? [];
  const threads = asks.filter((a) => !a.thread).map((root) => [root, ...asks.filter((a) => a.thread === root.id).reverse()].sort((a, b) => a.id - b.id));
  box.innerHTML = threads.map((t) => `<div class="ask-thread">
      ${t.map((a) => `<div class="ask-q">🙋 ${esc(a.question)}</div>
        <div class="ask-a ${a.status}">${a.status === "done" ? md(a.answer) : a.status === "failed" ? `⚠️ ${esc(a.error)}` : a.status === "waiting" ? "⏸️ Hermes wacht op goedkeuring (Discord)." : `<span class="dots">Hermes zoekt het uit</span>`}</div>`).join("")}
      <div class="ask-tools"><small>${esc(new Date(t[0].at).toLocaleString(LOCALE, { weekday: "short", hour: "2-digit", minute: "2-digit" }))}</small>
        <button class="chip" data-action="ask-follow" data-id="${t[0].id}">↪ Doorvragen</button>
        <button class="chip" data-action="ask-del" data-id="${t[0].id}">🗑</button></div>
    </div>`).join("") || `<p class="empty">Nog geen vragen. Stel er een, of tik een voorbeeld aan.</p>`;
}

async function pollAsk() {
  if (state.view !== "ask") return;
  askData = await get("/api/ask").catch(() => askData);
  if (state.view !== "ask") return;
  renderAskList();
  if (askData?.data?.some((a) => !a.seen && (a.status === "done" || a.status === "failed"))) {
    await api("POST", "/api/ask/seen").catch(() => {});
    if (state.board?.asks) { state.board.asks.unread = 0; renderAskBadge(); }
  }
  clearTimeout(pollAsk.t);
  pollAsk.t = setTimeout(pollAsk, askData?.data?.some((a) => a.status === "running") ? 3000 : 15000);
}

function renderAskBadge() {
  const a = state.board?.asks ?? { running: 0, unread: 0 };
  const b = $("#ask-badge");
  b.hidden = !a.unread && !a.running;
  b.textContent = a.unread || "…";
  b.classList.toggle("busy", !a.unread && a.running > 0);
}

// ---------- praat met hermes (mic) ----------
// Tap the orb → record until a pause → server transcribes and asks Hermes (voice instructions) → the answer is
// shown and spoken. Tapping again within 2 min continues the same conversation. Voice output: server voice
// (TTS_URL) if configured, else Fully Kiosk's textToSpeech, else the browser's speechSynthesis.

const VOICE_FOLLOW_MS = 2 * 60_000;
const voice = { phase: "idle", rec: null, stream: null, ctx: null, meter: null, thread: null, lastAt: 0, askId: null, audioEl: null, speakTimer: null, token: 0 };

function voiceShow(icon, html, phase) {
  voice.phase = phase;
  const el = $("#voice");
  el.hidden = phase === "idle";
  el.className = `voice ${phase}`;
  el.innerHTML = `<span class="v-icon">${icon}</span><div class="v-text">${html}</div>${phase === "listening" ? `<div class="v-level"><i></i></div>` : ""}`;
  $("#mic").classList.toggle("on", ["listening", "thinking", "speaking"].includes(phase));
  clearTimeout(voice.hide);
  if (phase === "error") voice.hide = setTimeout(() => voice.phase === "error" && voiceShow("", "", "idle"), 8000);
  wake();
}

async function voiceListen() {
  if (!state.status?.integrations?.voice?.listen) return toast(state.status?.integrations?.hermes ? "Spraak is nog niet ingesteld (STT_API_KEY)" : "Hermes is nog niet gekoppeld");
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast("Deze browser kan niet opnemen (microfoon uit?)");
  voiceQuiet();
  const token = ++voice.token;
  try {
    voice.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    voiceShow("🎤", "Geen toegang tot de microfoon. Zet microfoon aan in Fully Kiosk.", "error");
    return;
  }
  if (token !== voice.token) return voiceRelease();
  const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
  const rec = new MediaRecorder(voice.stream, type ? { mimeType: type } : undefined);
  const chunks = [];
  let heard = false, quietSince = 0;
  const startedAt = Date.now();
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    clearInterval(voice.meter);
    voiceRelease();
    if (token !== voice.token) return;
    if (!heard) return voiceShow("🤔", "Ik hoorde niets. Tik op de gouden bol en praat maar.", "error");
    voiceSend(new Blob(chunks, { type: rec.mimeType || type || "audio/webm" }), token);
  };
  voice.rec = rec;
  rec.start(250);
  beep();

  // Stop after ~1.3 s of quiet once speech was heard; give up after 7 s of nothing; hard cap 20 s.
  voice.ctx ??= new AudioContext();
  await voice.ctx.resume().catch(() => {});
  const analyser = voice.ctx.createAnalyser();
  analyser.fftSize = 1024;
  voice.ctx.createMediaStreamSource(voice.stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  voiceShow("👂", voice.thread && Date.now() - voice.lastAt < VOICE_FOLLOW_MS ? "Ik luister… (vervolg)" : "Ik luister…", "listening");
  voice.meter = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    const rms = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
    const bar = $("#voice .v-level i");
    if (bar) bar.style.width = `${Math.min(100, rms * 600)}%`;
    const now = Date.now();
    if (rms > 0.02) { heard = true; quietSince = 0; } else if (heard && !quietSince) quietSince = now;
    if ((heard && quietSince && now - quietSince > 1300) || (!heard && now - startedAt > 7000) || now - startedAt > 20_000) voiceStopRec();
  }, 100);
}

function voiceStopRec() {
  clearInterval(voice.meter);
  if (voice.rec?.state === "recording") voice.rec.stop();
}

function voiceRelease() {
  voice.stream?.getTracks().forEach((t) => t.stop());
  voice.stream = null;
  voice.rec = null;
}

async function voiceSend(blob, token) {
  voiceShow("⏳", "Even luisteren…", "thinking");
  const follow = voice.thread && Date.now() - voice.lastAt < VOICE_FOLLOW_MS;
  let ask;
  try {
    const res = await fetch(`/api/voice${follow ? `?thread=${voice.thread}` : ""}`, { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
    ask = await res.json();
    if (!res.ok) throw new Error(ask?.error || `HTTP ${res.status}`);
  } catch (e) {
    if (token === voice.token) voiceShow("🤔", esc(e.message), "error");
    return;
  }
  voice.askId = ask.id;
  voice.thread = ask.thread ?? ask.id;
  const q = `<div class="v-q">🙋 ${esc(ask.question)}</div>`;
  const until = Date.now() + 3 * 60_000;
  while (token === voice.token) {
    if (ask.status === "done" || ask.status === "failed") break;
    if (ask.status === "waiting") return voiceShow("⏸️", `${q}Hermes wacht op goedkeuring (Discord).`, "error");
    if (Date.now() > until) return voiceShow("🐢", `${q}Dat duurt lang. Het antwoord komt bij 🤖 Vraag.`, "error");
    voiceShow("🤖", `${q}<span class="dots">Hermes denkt na</span>`, "thinking");
    await new Promise((r) => setTimeout(r, 1000));
    ask = await get(`/api/ask/${ask.id}`).catch(() => ask);
  }
  if (token !== voice.token) return;
  voice.lastAt = Date.now();
  api("POST", "/api/ask/seen").catch(() => {});
  if (ask.status === "failed") return voiceShow("⚠️", `${q}${esc(ask.error)}`, "error");
  voiceShow("🗣️", `${q}<div class="v-a">${md(ask.answer)}</div>`, "speaking");
  const engine = await say(ask.answer, token);
  if (token === voice.token && voice.phase === "speaking") {
    $("#mic").classList.remove("on");
    voice.phase = "answered";
    if (!engine) $("#voice .v-text").insertAdjacentHTML("beforeend", `<div class="v-hint">🔇 Dit toestel kan niet praten — het antwoord staat hierboven.</div>`);
    $("#voice").className = "voice answered";
    clearTimeout(voice.hide);
    voice.hide = setTimeout(() => token === voice.token && voice.phase === "answered" && voiceShow("", "", "idle"), 25_000);
  }
}

/** Speaks text; resolves when done (or roughly when, for Fully's fire-and-forget TTS) with the engine that spoke:
 *  "server" | "fully" | "browser", or "" when this device has no way to speak (the caller says so instead of staying silent). */
async function say(text, token) {
  const plain = String(text).replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/https?:\/\/\S+/g, "").replace(/[*_#`>|]/g, "").replace(/^\s*[-•]\s+/gm, "").trim();
  if (!plain) return "server";
  if (state.status?.integrations?.voice?.serverVoice) {
    try {
      const res = await fetch("/api/voice/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: plain }) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const url = URL.createObjectURL(await res.blob());
      if (token !== voice.token) return "server";
      voice.audioEl = new Audio(url);
      await voice.audioEl.play(); // rejects when the browser blocks autoplay: then the tablet's own voice takes over
      await new Promise((resolve) => { voice.audioEl.onended = voice.audioEl.onerror = voice.audioEl.onpause = resolve; });
      URL.revokeObjectURL(url);
      return "server";
    } catch (e) { console.warn("server voice failed", e); }
  }
  if (token !== voice.token) return "";
  if (window.fully?.textToSpeech) {
    window.fully.textToSpeech(plain, "nl-BE");
    await new Promise((r) => (voice.speakTimer = setTimeout(r, 1500 + plain.length * 65)));
    return "fully";
  }
  if (window.speechSynthesis && window.SpeechSynthesisUtterance) {
    const u = new SpeechSynthesisUtterance(plain);
    const voices = speechSynthesis.getVoices();
    u.voice = voices.find((v) => v.lang === "nl-BE") ?? voices.find((v) => v.lang?.startsWith("nl")) ?? null;
    u.lang = u.voice?.lang ?? "nl-BE";
    await new Promise((resolve) => { u.onend = u.onerror = resolve; speechSynthesis.speak(u); });
    return "browser";
  }
  return "";
}

/** Stops speaking/recording/waiting (a newer token makes running flows bail out). */
function voiceQuiet() {
  voice.token++;
  clearTimeout(voice.speakTimer);
  clearTimeout(voice.hide);
  clearInterval(voice.meter);
  if (voice.rec?.state === "recording") voice.rec.stop();
  voiceRelease();
  voice.audioEl?.pause();
  window.fully?.stopTextToSpeech?.();
  window.speechSynthesis?.cancel();
}

// ---------- actions ----------

const ACTIONS = {
  "hf-plan": (b) => { food.hfPlan = Number(b.dataset.i); renderFood(); },
  "hf-cancel": () => { food.hfPlan = null; renderFood(); },
  async "hf-day"(b) {
    const m = food.box.meals[food.hfPlan];
    await foodWrite("POST", "/api/food/plan", { date: b.dataset.date, recipeId: m.recipeId, note: "" });
    food.hfPlan = null; food.box = null; toast(`📦 ${m.name} ingepland`); loadFood();
  },
  async "hf-sync"() {
    toast("HelloFresh-recepten worden opgehaald…");
    food.box = await api("POST", "/api/food/hellofresh/sync"); renderFood();
  },
  "food-mode": (b) => { food.mode = b.dataset.mode; loadFood(); },
  "food-week": (b) => { food.week = addDays(food.week, Number(b.dataset.d)); loadFood(); },
  "food-back": () => {
    food.mode = food.mode === "recipe" ? food.back ?? "week" : "week";
    food.mode === "pick" ? renderFood() : loadFood();
  },
  "food-pick": (b) => { food.mode = "pick"; food.pick = { date: b.dataset.date, entry: b.dataset.entry ? Number(b.dataset.entry) : null, q: "", filters: food.pick?.filters ?? [], list: [] }; renderFood(); },
  "pick-filter": (b) => { const p = food.pick; const f = b.dataset.f; p.filters = p.filters.includes(f) ? p.filters.filter((x) => x !== f) : [...p.filters, f]; b.classList.toggle("on"); loadPick(); },
  async "pick-recipe"(b) {
    const p = food.pick;
    const body = { date: p.date, recipeId: Number(b.dataset.id), note: "" };
    await foodWrite(p.entry ? "PUT" : "POST", p.entry ? `/api/food/plan/${p.entry}` : "/api/food/plan", body);
    toast("Ingepland 👍"); food.mode = "week"; loadFood();
  },
  async "pick-note"(b) {
    const p = food.pick;
    const body = { date: p.date, recipeId: null, note: b.dataset.note };
    await foodWrite(p.entry ? "PUT" : "POST", p.entry ? `/api/food/plan/${p.entry}` : "/api/food/plan", body);
    food.mode = "week"; loadFood();
  },
  async "food-unplan"(b) { await foodWrite("DELETE", `/api/food/plan/${b.dataset.entry}`); loadFood(); },
  async "food-recipe"(b) {
    food.recipe = await get(`/api/food/recipes/${b.dataset.id}`);
    food.servings = Number(b.dataset.servings) || food.recipe.servings || 4;
    food.done = new Set(); food.back = food.mode; food.mode = "recipe"; renderFood();
  },
  "cook-serv": (b) => { food.servings = Math.max(1, food.servings + Number(b.dataset.d)); renderFood(); },
  "cook-tick": (b) => { const k = b.dataset.k; food.done.has(k) ? food.done.delete(k) : food.done.add(k); b.classList.toggle("done"); },
  async "food-import"() {
    const url = $("#food-url").value.trim();
    if (!url) return toast("Plak eerst een link");
    toast("Recept wordt opgehaald…");
    const r = await api("POST", "/api/food/import", { url });
    toast(`📥 ${r.title} toegevoegd`); $("#food-url").value = "";
  },
  async "shop-check"(b) { await foodWrite("PUT", "/api/food/shopping/check", { week: food.week, key: b.dataset.key, checked: b.dataset.on !== "1" }); loadFood(); },
  async "shop-need"(b) { await foodWrite("PUT", "/api/food/shopping/check", { week: food.week, key: `need:${b.dataset.key}`, checked: true }); loadFood(); },
  async "shop-extra"(b) { await foodWrite("PUT", `/api/food/shopping/extras/${b.dataset.id}`, { checked: b.dataset.on !== "1" }); loadFood(); },
  async "shop-add"() {
    const text = $("#shop-new").value.trim();
    if (!text) return;
    await foodWrite("POST", "/api/food/shopping/extras", { week: food.week, text }); loadFood();
  },
  async "shop-clear"() {
    for (const e of food.shop.extras.filter((x) => x.checked)) await api("DELETE", `/api/food/shopping/extras/${e.id}`);
    refresh("meals", "/api/meals", renderDinner); loadFood();
  },
  async "shop-send"(b) { const r = await api("POST", `/api/food/shopping/${b.dataset.to}`, { week: food.week }); toast(`✅ ${r.sent} items verstuurd${r.skipped ? ` · ${r.skipped} zonder AH-product overgeslagen` : ""}`); },
  "ask-idea": (b) => { $("#ask-q").value = b.dataset.q; $("#ask-q").focus(); },
  "ask-follow": (b) => {
    askThread = Number(b.dataset.id);
    const q = askData?.data?.find((a) => a.id === askThread)?.question ?? "";
    $("#ask-reply").hidden = false;
    $("#ask-reply").innerHTML = `↪ Doorvragen op: <b>${esc(q)}</b> <button class="chip" data-action="ask-unfollow">✕</button>`;
    $("#ask-q").focus();
  },
  "ask-unfollow": () => { askThread = null; $("#ask-reply").hidden = true; },
  async "ask-del"(b) {
    await api("DELETE", `/api/ask/${b.dataset.id}`);
    if (askThread === Number(b.dataset.id)) ACTIONS["ask-unfollow"]();
    pollAsk();
  },
  async ask() {
    const question = $("#ask-q").value.trim();
    if (!question) return toast("Typ eerst een vraag");
    await api("POST", "/api/ask", { question, thread: askThread });
    $("#ask-q").value = "";
    $("#ask-q").blur();
    ACTIONS["ask-unfollow"]();
    pollAsk();
  },
  mic() {
    // Listening → stop now and send; otherwise (idle, thinking, speaking) start listening (barge-in).
    if (voice.phase === "listening") return voiceStopRec();
    return voiceListen();
  },
  "voice-close": () => { voiceQuiet(); voiceShow("", "", "idle"); },
  home: close,
  close,
  open: (b) => open(b.dataset.view, b.dataset.member ? { member: Number(b.dataset.member) } : b.dataset.mode ? { mode: b.dataset.mode } : null),
  person: (b) => open("person", Number(b.dataset.id)),
  stars: (b) => open("stars", Number(b.dataset.id)),
  async chore(b, e) {
    const done = b.dataset.done === "1";
    if (done) await api("DELETE", `/api/chores/${b.dataset.id}/done`);
    else { await api("POST", `/api/chores/${b.dataset.id}/done`, { memberId: Number(b.dataset.member) }); confetti(e.clientX, e.clientY); }
    await refreshBoard();
  },
  async routine(b, e) {
    const done = b.dataset.done !== "1";
    await api("POST", `/api/routines/${b.dataset.id}/done`, { done });
    if (done) confetti(e.clientX, e.clientY);
    await refreshBoard();
  },
  async shared(b) {
    if (b.dataset.done === "1") { await api("DELETE", `/api/chores/${b.dataset.id}/done`); return refreshBoard(); }
    // Ask who did it.
    const people = state.board.people;
    $("#sheet-title").textContent = "Wie heeft geholpen?";
    state.view = "pick";
    $("#overlay").hidden = false;
    $("#sheet-body").innerHTML = `<div class="grid">${people.map((p) => `<button class="tile" data-action="shared-by" data-id="${b.dataset.id}" data-member="${p.id}"><span>${esc(p.emoji)}</span>${esc(p.name)}</button>`).join("")}</div>`;
  },
  async "shared-by"(b, e) {
    await api("POST", `/api/chores/${b.dataset.id}/done`, { memberId: Number(b.dataset.member) });
    confetti(e.clientX, e.clientY);
    close();
    await refreshBoard();
  },
  "rewards-who": (b) => { state.viewArg = { member: Number(b.dataset.id) }; renderView(); },
  async "request-reward"(b) {
    await api("POST", `/api/rewards/${b.dataset.id}/request`, { memberId: Number(b.dataset.member) });
    toast("Gevraagd! Mama of papa keurt het goed 🙌");
    await refreshBoard();
  },
  async decide(b) {
    if (!state.pin) { state.adminTab = "points"; return open("admin"); }
    await api("POST", `/api/redemptions/${b.dataset.id}/${b.dataset.d}`, undefined, true);
    await refreshBoard();
  },
  async toggle(b) {
    await api("POST", "/api/home/toggle", { id: b.dataset.id });
    houseData = await get("/api/home");
    renderView();
  },
  async music(b) {
    const value = b.dataset.do === "volume" ? Number(b.dataset.value) : b.dataset.value;
    b.disabled = true;
    try { await api("POST", "/api/music", { id: b.dataset.id, action: b.dataset.do, value }); }
    finally { setTimeout(pollMusic, b.dataset.do === "favorite" ? 1500 : 400); } // Sonos needs a moment before HA shows the new state
  },
  "map-edit": () => { mapEdit = true; renderView(true); },
  "map-edit-done": () => { mapEdit = false; renderView(true); },
  async "map-lights-off"(b) {
    b.disabled = true;
    await api("POST", "/api/map/lights-off");
    toast("🕯️ Kaarsen beneden uit");
    await pollMap();
  },
  async "map-toggle"(b) {
    b.classList.toggle("on");
    await api("POST", "/api/map/toggle", { id: b.dataset.id });
    await pollMap();
  },
  async timer(b) {
    await api("POST", "/api/timers", { label: b.dataset.label, minutes: Number(b.dataset.min) });
    toast(`⏲️ ${b.dataset.label}: ${b.dataset.min} min`);
    close();
    await refreshBoard();
  },
  async "del-timer"(b) { await api("DELETE", `/api/timers/${b.dataset.id}`); await refreshBoard(); },
  async "stop-alarm"(b) {
    await Promise.all(b.dataset.ids.split(",").map((id) => api("DELETE", `/api/timers/${id}`)));
    await refreshBoard();
  },
  async "test-voice"() {
    const out = $("#voice-test");
    out.textContent = "…";
    voiceQuiet();
    const engine = await say("Hallo, dit is de stem van Hermes. Hoor je mij?", ++voice.token);
    out.textContent = engine ? `✅ ${{ server: "via de server", fully: "via Fully Kiosk", browser: "via de browser" }[engine]}` : "🔇 geen stem op dit toestel";
  },
  "undo-canvas": () => { pen.ops.pop(); canvasRedraw(); canvasChanged(); },
  "clear-canvas": () => { if (!pen.ops.length && !pen.baseReady) return; pen.ops.push({ wipe: true }); canvasRedraw(); canvasChanged(); },
  "note-list": () => { notesUi.mode = "list"; renderView(true); },
  "note-new": () => { notesUi.mode = "draw"; notesUi.edit = null; pen.paper = NOTE_COLORS[0]; renderView(true); },
  "edit-note": (b) => {
    const n = (state.board?.notes ?? []).find((x) => x.id === Number(b.dataset.id));
    if (!n) return;
    notesUi.mode = "draw";
    notesUi.edit = n;
    renderView(true);
  },
  async "save-note"() {
    const text = $("#note-text").value.trim();
    const author = $("#note-author").value;
    const edit = notesUi.edit;
    const drawing = pen.ops.length > 0 || edit?.kind === "drawing";
    let body;
    if (drawing) body = { kind: "drawing", image: canvasPng(), color: pen.paper, author, text };
    else if (text) body = { kind: "text", text, color: pen.paper, author };
    else return toast("Teken of typ eerst iets ✏️");
    if (edit) await api("PUT", `/api/notes/${edit.id}`, body);
    else await api("POST", "/api/notes", body);
    notesUi.edit = null;
    await refreshBoard();
    close();
  },
  async "del-note"(b, e) {
    e.stopPropagation();
    await api("DELETE", `/api/notes/${b.dataset.id}`);
    await refreshBoard();
    $("#sheet-body").dataset.static = "";
    renderView(true);
  },
  saver: () => { close(); startSaver(); },
  pin(b) {
    let v = b.dataset.v;
    const k = b.dataset.k;
    if (k === "⌫") v = v.slice(0, -1);
    else if (k === "OK") {
      state.pin = v;
      return api("POST", "/api/auth/check", {}, true).then(() => { sessionStorage.setItem("pin", v); renderView(true); }).catch((e) => { toast(e.message); pinPad($("#sheet-body")); });
    } else if (v.length < 12) v += k;
    pinPad($("#sheet-body"), v);
  },
  lock: () => { state.pin = ""; sessionStorage.removeItem("pin"); renderView(true); },
  "admin-tab": (b) => { state.adminTab = b.dataset.tab; state.adminEdit = null; renderView(true); },
  "admin-edit": (b) => { state.adminEdit = b.dataset.id === "new" ? "new" : Number(b.dataset.id); renderView(true); },
  "admin-cancel": () => { state.adminEdit = null; renderView(true); },
  day: (b) => b.classList.toggle("on"),
  async "admin-save"() {
    const form = $("#admin-form");
    const body = Object.fromEntries(new FormData(form));
    for (const el of form.querySelectorAll("[data-days]")) body[el.dataset.days] = [...el.querySelectorAll("button.on")].map((x) => Number(x.dataset.d));
    const { table, id } = form.dataset;
    await api(id ? "PUT" : "POST", `/api/admin/${table}${id ? "/" + id : ""}`, body, true);
    state.adminEdit = null;
    await refreshBoard();
    renderView(true);
  },
  async "admin-del"(b) {
    if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Zeker?"; return; }
    await api("DELETE", `/api/admin/${b.dataset.table}/${b.dataset.id}`, undefined, true);
    await refreshBoard();
    renderView(true);
  },
  async points(b) {
    await api("POST", `/api/members/${b.dataset.id}/points`, { delta: Number(b.dataset.d), reason: Number(b.dataset.d) > 0 ? "Bonus van mama/papa" : "Correctie" }, true);
    await refreshBoard();
    renderView(true);
  },
  async "save-pin"() {
    await api("PUT", "/api/auth/pin", { pin: $("#pin-form [name=pin]").value }, true);
    state.pin = $("#pin-form [name=pin]").value;
    sessionStorage.setItem("pin", state.pin);
    toast("PIN gewijzigd");
  },
  async "add-event"() {
    const f = Object.fromEntries(new FormData($("#event-form")));
    await api("POST", "/api/calendar/events", f, true);
    toast("Afspraak toegevoegd 📅");
    state.calendar = await get("/api/calendar?days=14");
    cal.data = {};
    renderAgenda();
  },
  "cal-mode": (b) => { cal.mode = b.dataset.mode; renderView(); },
  "cal-step": (b) => {
    const d = Number(b.dataset.d);
    cal.anchor = cal.mode === "day" ? addDays(cal.anchor, d) : cal.mode === "week" ? addDays(cal.anchor, 7 * d) : addMonths(cal.anchor, d);
    renderView();
  },
  "cal-add": () => {
    const { from, days } = calRange();
    const today = localDate();
    const date = cal.mode === "day" ? cal.anchor : today >= from && today < addDays(from, days) ? today : from;
    cal.adding = { date, time: "" };
    renderView(true);
    $("#cal-add [name=title]")?.focus();
  },
  "cal-slot": (b, e) => {
    const r = b.getBoundingClientRect();
    const first = Number(b.dataset.first), last = Number(b.dataset.last);
    const m = Math.min(Math.floor((first * 60 + ((e.clientY - r.top) / r.height) * (last - first) * 60) / 30) * 30, 23 * 60 + 30);
    cal.adding = { date: cal.anchor, time: `${pad(Math.floor(m / 60))}:${pad(m % 60)}` };
    renderView(true);
    $("#cal-add [name=title]")?.focus();
  },
  "cal-add-cancel": () => { cal.adding = null; renderView(true); },
  async "cal-add-save"() {
    const f = Object.fromEntries(new FormData($("#cal-add")));
    if (!String(f.title).trim()) return toast("Wat is de afspraak? ✏️");
    await api("POST", "/api/calendar/events", f, true);
    toast(`Afspraak toegevoegd${f.calendar ? ` voor ${f.calendar}` : ""} 📅`);
    cal.adding = null;
    cal.anchor = f.date;
    cal.data = {};
    renderView(true);
    state.calendar = await get("/api/calendar?days=14");
    renderAgenda();
  },
  "cal-today": () => { cal.anchor = localDate(); renderView(); },
  "cal-day": (b) => { cal.mode = "day"; cal.anchor = b.dataset.date; renderView(); },
  reload: () => location.reload(),
};

document.addEventListener("click", (e) => {
  const sw = e.target.closest("[data-ink],[data-paper]");
  if (sw) {
    const attr = sw.dataset.ink ? "ink" : "paper";
    sw.parentElement.querySelectorAll(".swatch").forEach((s) => s.classList.toggle("on", s === sw));
    pen[attr] = sw.dataset[attr];
    if (attr === "paper") $("#canvas-box").style.setProperty("--nc", pen.paper);
    return;
  }
  const b = e.target.closest("[data-action]");
  if (!b) return;
  const fn = ACTIONS[b.dataset.action];
  if (fn) safe(() => fn(b, e));
});

$("#overlay").addEventListener("click", (e) => { if (e.target.id === "overlay") close(); });

// ---------- screensaver & night ----------

let lastTouch = Date.now();
let saverTimer = null;
const isNight = () => { const h = new Date().getHours() + new Date().getMinutes() / 60; return h >= NIGHT.from || h < NIGHT.to; };

function wake() {
  lastTouch = Date.now();
  if (!$("#saver").hidden) { $("#saver").hidden = true; clearInterval(saverTimer); }
}
document.addEventListener("keydown", wake, { capture: true });

// The tap that wakes the screen only wakes it: once the saver is gone, that same touch would otherwise land on whatever
// lies beneath (a chore, a door) and fire it. Swallow the rest of that gesture, including the synthesized click.
let wakeTap = false;
document.addEventListener("pointerdown", (e) => {
  if (!$("#saver").hidden) {
    wakeTap = true;
    setTimeout(() => (wakeTap = false), 10_000); // safety net
    e.preventDefault();
    e.stopPropagation();
  }
  wake();
}, { capture: true });
["pointerup", "pointercancel", "mousedown", "mouseup", "touchstart", "touchend", "click"].forEach((type) =>
  document.addEventListener(type, (e) => {
    if (!wakeTap) return;
    e.preventDefault();
    e.stopPropagation();
    // The gesture is over once the finger lifts; the synthesized click follows right after it.
    if (type === "pointerup" || type === "pointercancel") setTimeout(() => (wakeTap = false), 400);
    if (type === "click") wakeTap = false;
  }, { capture: true, passive: false }));

// The idle screen: album photos, full screen, with a small strip of clock, weather and what's next. At night only a dim clock.
function startSaver() {
  const saver = $("#saver");
  saver.hidden = false;
  const photos = [...state.memory, ...state.random];
  $("#photo").classList.toggle("empty", !photos.length);
  let i = 0, flip = false;
  const show = () => {
    saver.classList.toggle("night", isNight());
    renderClock();
    saverInfo();
    if (!photos.length || isNight()) return;
    const [a, b] = flip ? ["#saver-a", "#saver-b"] : ["#saver-b", "#saver-a"];
    const p = photos[i++ % photos.length];
    const src = `/api/photos/${p.id}`;
    const fg = $(`${a} .fg`);
    fg.onload = () => { $(`${a} .bg`).src = src; $(a).classList.add("show"); $(b).classList.remove("show"); saverCaption(p); };
    fg.src = src;
    flip = !flip;
  };
  show();
  clearInterval(saverTimer);
  saverTimer = setInterval(show, 15_000);
}

function saverCaption(p) {
  const when = p.date ? new Date(p.date + "T12:00:00").toLocaleDateString(LOCALE, { day: "numeric", month: "long", year: "numeric" }) : "";
  $("#saver-cap").innerHTML = p.yearsAgo
    ? `<b>${p.yearsAgo === 1 ? "Een jaar" : `${p.yearsAgo} jaar`} geleden vandaag</b>${esc(when)}`
    : esc(when);
}

function saverInfo() {
  const w = state.weather?.data;
  const d0 = w?.days?.[0];
  const events = state.calendar?.data ?? [];
  const today = localDate();
  const next = events.find((e) => (e.allDay ? e.start >= today : Date.parse(e.start) > Date.now()));
  const meal = state.meals?.data?.meals.find((x) => x.date === today);
  const bits = [
    w ? `<span><i>${WEATHER_ICON[w.now.condition] ?? ""}</i>${deg(w.now.temp)}${d0 ? ` <small>${deg(d0.max)} / ${deg(d0.min)}</small>` : ""}</span>` : "",
    next ? `<span><i>📅</i>${esc(relDay(next.allDay ? next.start : localDate(new Date(next.start))))}${next.allDay ? "" : " " + esc(timeOf(next.start))} · ${esc(next.title)}</span>` : "",
    meal?.title && new Date().getHours() < 20 ? `<span><i>🍽️</i>${esc(meal.title)}</span>` : "",
    (state.bins?.data ?? []).some((p) => p.date >= today && p.date <= addDays(today, 1)) ? `<span><i>🗑️</i>${binsLine()}</span>` : "",
  ].filter(Boolean);
  $("#saver-meta").innerHTML = bits.join("");
  $("#saver-next").textContent = next ? `${relDay(next.allDay ? next.start : localDate(new Date(next.start)))}${next.allDay ? "" : " " + timeOf(next.start)}: ${next.title}` : "";
}

setInterval(() => {
  if ($("#saver").hidden && Date.now() - lastTouch > IDLE_MS && $("#alarm").hidden) { close(); startSaver(); }
}, 15_000);

// ---------- polling ----------

async function refreshBoard() {
  const b = await get("/api/board");
  clockSkew = b.now - Date.now();
  state.board = b;
  renderAll();
}

async function refresh(key, path, render) {
  try { state[key] = await get(path); render(); } catch (e) { console.warn(path, e); }
}

const every = (ms, fn) => { fn(); setInterval(fn, ms); };

async function start() {
  state.status = await get("/api/status").catch(() => null);
  renderClock();
  setInterval(renderClock, 1000);
  setInterval(renderTimers, 1000);
  every(20_000, () => safe(refreshBoard));
  every(5 * 60_000, () => refresh("calendar", "/api/calendar?days=14", renderAgenda));
  every(15 * 60_000, () => refresh("weather", "/api/weather", renderWeather));
  every(60 * 60_000, () => refresh("bins", "/api/bins", () => { renderBins(); renderAgenda(); }));
  every(10 * 60_000, () => refresh("meals", "/api/meals", () => { renderDinner(); renderAgenda(); }));
  // The agenda is fitted to its card: do it again once web fonts are in and when the window changes size.
  document.fonts?.ready.then(renderAgenda);
  addEventListener("resize", renderAgenda);
  every(60 * 60_000, async () => {
    state.memory = (await get("/api/photos/today").catch(() => null))?.data ?? [];
    state.random = (await get("/api/photos/random").catch(() => null))?.data ?? [];
    renderMemory();
  });
  // Re-render periodic bits (agenda "past" fading, memory rotation) and reload once a night for updates.
  setInterval(() => { renderAgenda(); renderMemory(); }, 60_000);
  setInterval(renderCountdowns, 10_000);

  setInterval(() => { const n = new Date(); if (n.getHours() === 4 && n.getMinutes() === 0) location.reload(); }, 60_000);
  // Deep link, e.g. /?view=map for a kiosk start page.
  const deep = new URLSearchParams(location.search).get("view");
  if (deep === "fotos" || deep === "dagblad") setTimeout(startSaver, 1500); // the photo screen, once data is in
  else if (deep && VIEWS[deep] && deep !== "person") open(deep);
}

start();
