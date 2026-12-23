// "Kaart": the house drawn as a magical parchment map. Geometry traced from the 1962 building plans
// (8 × 12 m, street at the bottom), in metres. Room ids match src/integrations/house-map.ts.

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const R = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

/** rooms: polygon + spot (x, y, w, h) where label and devices go. stairs: [x, y, w, h, horizontal treads?]. */
export const PLAN = {
  kelder: {
    rooms: {
      voorraad: { poly: R(0, 0, 4.4, 2.9), spot: [0.3, 1.4, 3.8, 1.4] },
      verwarming: { poly: R(4.4, 0, 3.6, 4), spot: [4.6, 0.4, 3.2, 3.3] },
      bergruimte: { poly: R(4.4, 4, 3.6, 8), spot: [4.6, 4.5, 3.2, 7] },
      garage: { poly: R(0, 2.9, 4.4, 9.1), spot: [0.3, 3.4, 3.8, 8] },
    },
    stairs: [[0.3, 0.25, 2.8, 1.05, false]],
    doors: [[0.6, 12, 3.2]], // garage door on the street side
  },
  gelijkvloers: {
    rooms: {
      keuken: { poly: R(0, 0, 4.3, 2.9), spot: [0.25, 0.25, 2.9, 2.5] },
      eetplaats: { poly: R(4.3, 0, 3.7, 4.6), spot: [4.5, 0.3, 3.3, 4.1] },
      woonkamer: { poly: [[1.55, 2.9], [4.3, 2.9], [4.3, 4.6], [8, 4.6], [8, 8], [4.3, 8], [4.3, 9], [1.55, 9]], spot: [1.8, 4.8, 6, 3.1] },
      terras: { poly: R(0, 2.9, 1.55, 6.1), spot: [0.1, 3.3, 1.35, 5.4], outside: true },
      studio: { poly: R(0, 9, 2.4, 3), spot: [0.15, 9.2, 2.1, 2.6] },
      hal: { poly: [[4.3, 8], [8, 8], [8, 9.4], [6.4, 9.4], [6.4, 10.8], [4.3, 10.8]], spot: [4.4, 8.1, 3.5, 1.25] },
      wc: { poly: R(6.4, 9.4, 1.6, 2.6), spot: [6.5, 9.6, 1.4, 2.2] },
      inkom: { poly: R(4.3, 10.8, 2.1, 1.2), spot: [4.35, 10.85, 2, 1.1] },
    },
    stairs: [[2.4, 9, 1.9, 3, true], [3.25, 0.15, 0.95, 1.2, false]],
    doors: [[4.9, 12, 0.9]],
  },
  verdieping: {
    rooms: {
      kamer1: { poly: R(0, 0, 4.2, 2.9), spot: [0.25, 0.25, 3.7, 2.5] },
      kamer2: { poly: R(4.2, 0, 3.8, 3.8), spot: [4.4, 0.3, 3.4, 3.3] },
      overloop: { poly: [[1.5, 2.9], [4.2, 2.9], [4.2, 3.8], [2.5, 3.8], [2.5, 8.2], [5.6, 8.2], [5.6, 9.3], [2.4, 9.3], [2.4, 9], [1.5, 9]], spot: [1.55, 3.9, 0.9, 4.9] },
      ouders: { poly: R(2.5, 3.8, 5.5, 4.4), spot: [2.75, 4, 5, 4] },
      wc2: { poly: R(5.6, 8.2, 2.4, 1.1), spot: [5.7, 8.25, 2.2, 1] },
      naaikamer: { poly: R(0, 9, 2.4, 3), spot: [0.15, 9.2, 2.1, 2.6] },
      badkamer: { poly: R(4.2, 9.3, 3.8, 2.7), spot: [4.4, 9.45, 3.4, 2.4] },
    },
    stairs: [[2.4, 9.3, 1.8, 2.7, true]],
    voids: [R(0, 2.9, 1.5, 6.1)], // open loggia above the terrace
    doors: [],
  },
};

const FLOORS = [["kelder", "Kelder"], ["gelijkvloers", "Gelijkvloers"], ["verdieping", "Verdieping"]];
const PAD = 0.7;
const VIEW = { w: 8 + 2 * PAD, h: 12 + 2 * PAD };

const pts = (poly) => poly.map(([x, y]) => `${x},${y}`).join(" ");

const DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
  <filter id="mm-rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="0.09" xChannelSelector="R" yChannelSelector="G"/></filter>
  <filter id="mm-glow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="0.18"/></filter>
  <pattern id="mm-hatch" width="0.35" height="0.35" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="0.35" stroke="#6b4a2b" stroke-width="0.03" opacity="0.55"/></pattern>
  <symbol id="mm-candle" viewBox="0 0 20 20"><path class="mm-flame" d="M10 1.2c2 2.6 3 4.2 3 5.6a3 3 0 0 1-6 0c0-1.4 1-3 3-5.6z"/><path class="mm-wick" d="M10 7.4v2.2"/><rect class="mm-wax" x="7" y="9.6" width="6" height="7.4" rx="0.8"/><path class="mm-dish" d="M4.5 17.6h11"/></symbol>
  <symbol id="mm-tv" viewBox="0 0 20 20"><rect class="mm-screen" x="2.2" y="3.8" width="15.6" height="10.4" rx="1.2"/><path class="mm-stand" d="M7 17.4h6M10 14.2v3.2"/></symbol>
  <symbol id="mm-note" viewBox="0 0 20 20"><path class="mm-music" d="M7.5 15.2V4.4l9-2v10.4"/><ellipse class="mm-music-head" cx="5.6" cy="15.4" rx="2.3" ry="1.7"/><ellipse class="mm-music-head" cx="14.6" cy="12.8" rx="2.3" ry="1.7"/></symbol>
  <symbol id="mm-tree" viewBox="0 0 20 20"><path class="mm-foliage" d="M10 1.4L14.6 8H12.4L16.4 13.6H3.6L7.6 8H5.4Z"/><rect class="mm-wax" x="8.8" y="13.6" width="2.4" height="3.6"/><circle class="mm-bulb" cx="9" cy="7.4" r="1.1"/><circle class="mm-bulb" cx="12.6" cy="11.2" r="1.1"/><circle class="mm-bulb" cx="7" cy="11.6" r="1.1"/><circle class="mm-bulb" cx="10" cy="4.6" r="0.9"/></symbol>
  <symbol id="mm-garland" viewBox="0 0 20 20"><path d="M1.5 4Q10 10.5 18.5 4"/><circle class="mm-bulb" cx="4" cy="7.6" r="1.5"/><circle class="mm-bulb" cx="7.5" cy="9.2" r="1.5"/><circle class="mm-bulb" cx="10" cy="9.8" r="1.5"/><circle class="mm-bulb" cx="12.5" cy="9.2" r="1.5"/><circle class="mm-bulb" cx="16" cy="7.6" r="1.5"/></symbol>
  <symbol id="mm-foot" viewBox="0 0 10 20"><ellipse cx="5" cy="6.5" rx="3.3" ry="5.2"/><ellipse cx="5" cy="16" rx="2.6" ry="2.8"/></symbol>
</defs></svg>`;

/** Items laid out in a grid inside the room's spot, below the label. */
function layout(spot, n, size, labelH) {
  const [x, y, w, h] = spot;
  const top = y + labelH;
  const cols = Math.max(1, Math.min(n, Math.floor(w / size)));
  const rows = Math.ceil(n / cols);
  const room = Math.max(size, h - labelH);
  const cy0 = top + Math.max(0, (room - rows * size) / 2);
  return Array.from({ length: n }, (_, i) => {
    const r = Math.floor(i / cols), c = i % cols;
    const inRow = Math.min(cols, n - r * cols);
    const x0 = x + (w - inRow * size) / 2;
    return [x0 + c * size, cy0 + r * size];
  });
}

/** A short trail of footprints across the spot; animation delays are anchored to wall-clock time so re-renders don't restart it. */
function footprints(spot, k, seed) {
  const [x, y, w, h] = spot;
  const steps = 7, period = 4.2;
  const vertical = h > w * 1.3;
  const now = (Date.now() / 1000) % period;
  let out = "";
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps;
    const side = i % 2 ? 1 : -1;
    const wobble = Math.sin(t * 5 + seed) * 0.18;
    const px = vertical ? x + w / 2 + side * 0.13 * k + wobble * k : x + 0.3 + t * (w - 0.6);
    const py = vertical ? y + h - 0.3 - t * (h - 0.6) : y + h * 0.86 + side * 0.15 * k + wobble * 0.5 * k;
    const angle = vertical ? 0 : 90;
    const delay = -(now - (i * period) / steps / 1.6);
    out += `<use href="#mm-foot" class="mm-step" x="${(px - 0.15 * k).toFixed(2)}" y="${(py - 0.28 * k).toFixed(2)}" width="${(0.3 * k).toFixed(2)}" height="${(0.56 * k).toFixed(2)}" transform="rotate(${angle} ${px.toFixed(2)} ${py.toFixed(2)})" style="animation-delay:${delay.toFixed(2)}s"/>`;
  }
  return `<g class="mm-feet">${out}</g>`;
}

function deviceUse(d, kind, x, y, s, edit, placed) {
  const cls = `mm-dev mm-${d.icon ?? kind} ${d.on ? "on" : ""} ${d.unavailable ? "gone" : ""} ${edit ? "mm-drag" : ""} ${placed ? "placed" : ""}`;
  const title = `${d.name}${d.title ? ` — ${d.title}` : ""}`;
  const sym = d.icon ? `mm-${d.icon}` : kind === "candle" ? "mm-candle" : d.tv ? "mm-tv" : "mm-note";
  // Edit mode: no toggling; the centre is what gets saved when the icon is dropped.
  const act = edit ? `data-cx="${(x + s / 2).toFixed(2)}" data-cy="${(y + s / 2).toFixed(2)}"` : `data-action="map-toggle"`;
  return `<g class="${cls}" ${act} data-id="${esc(d.id)}" role="button" aria-label="${esc(title)}">
    <rect x="${x}" y="${y}" width="${s}" height="${s}" fill="transparent"/>
    ${d.on && kind === "candle" && !d.icon ? `<circle class="mm-halo" cx="${x + s / 2}" cy="${y + s * 0.32}" r="${s * 0.42}"/>` : ""}
    <use href="#${sym}" x="${x + s * 0.08}" y="${y + s * 0.02}" width="${s * 0.84}" height="${s * 0.84}"/>
    ${edit ? `<rect class="mm-drag-box" x="${x}" y="${y}" width="${s}" height="${s}" rx="${s * 0.15}"/>` : ""}
    <title>${esc(title)}</title></g>`;
}

/** Devices a parent placed sit where they were dropped (centre, metres); the rest keep the automatic grid.
 *  Returns [room, icons]: icons go in a layer above every room, so one dropped across a wall stays tappable. */
function roomSvg(id, geo, room, k, placed, edit) {
  const [sx, sy, sw] = geo.spot;
  const devices = [...room.lights.map((d) => [d, "candle"]), ...room.media.map((d) => [d, "media"])];
  const size = Math.min(0.95 * k, sw / Math.max(1, Math.min(devices.length, 3)));
  const labelH = 0.55 * k + (room.temperature != null || room.open.length ? 0.35 * k : 0);
  const auto = devices.filter(([d]) => !placed[d.id]);
  const grid = layout(geo.spot, auto.length, size, labelH);
  const icon = ([d, kind]) => {
    const p = placed[d.id];
    if (p) return deviceUse(d, kind, p[0] - size / 2, p[1] - size / 2, size, edit, true);
    const [x, y] = grid[auto.findIndex(([a]) => a === d)];
    return deviceUse(d, kind, x, y, size, edit, false);
  };
  const fs = 0.3 * k;
  const label = room.label.length > 16 && sw < 3 ? room.label.split(" ").pop() : room.label;
  const sub = [room.temperature != null ? `${String(room.temperature).replace(".", ",")}°` : "", ...room.open.map((o) => `${o} open`)].filter(Boolean).join(" · ");
  const playing = room.media.find((m) => m.on && m.title);
  const isLit = room.lights.some((l) => l.on && !l.icon);
  return [`<g class="mm-room ${geo.outside ? "outside" : ""} ${isLit ? "lit" : ""}" data-room="${id}">
    <polygon class="mm-floor" points="${pts(geo.poly)}"/>
    ${room.motion ? footprints(geo.spot, k, id.length) : ""}
    <text class="mm-label" x="${sx + sw / 2}" y="${sy + fs * 1.1}" font-size="${fs}">${esc(label)}</text>
    ${sub ? `<text class="mm-sub ${room.open.length ? "warn" : ""}" x="${sx + sw / 2}" y="${sy + fs * 2.2}" font-size="${fs * 0.78}">${esc(sub)}</text>` : ""}
    ${playing ? `<text class="mm-sub" x="${sx + sw / 2}" y="${geo.spot[1] + geo.spot[3] - 0.08}" font-size="${fs * 0.72}">“${esc(playing.title.slice(0, 22))}”</text>` : ""}
  </g>`, devices.map(icon).join("")];
}

function floorSvg(floor, rooms, k, placed, edit) {
  const plan = PLAN[floor];
  const byId = new Map(rooms.map((r) => [r.id, r]));
  const stairs = plan.stairs.map(([x, y, w, h, horiz]) => {
    const n = Math.round((horiz ? h : w) / 0.26);
    const lines = Array.from({ length: n - 1 }, (_, i) => {
      const t = ((i + 1) / n) * (horiz ? h : w);
      return horiz ? `M${x} ${y + t}h${w}` : `M${x + t} ${y}v${h}`;
    }).join("");
    return `<rect class="mm-stair-box" x="${x}" y="${y}" width="${w}" height="${h}"/><path class="mm-stair" d="${lines}"/>`;
  }).join("");
  const voids = (plan.voids ?? []).map((p) => `<polygon class="mm-void" points="${pts(p)}"/>`).join("");
  const doors = plan.doors.map(([x, y, w]) => `<path class="mm-door" d="M${x} ${y}h${w}"/>`).join("");
  const walls = Object.values(plan.rooms).map((g) => `<polygon pathLength="1" class="mm-wall ${g.outside ? "outside" : ""}" points="${pts(g.poly)}"/>`).join("");
  return `<svg class="mm-plan mm-${floor}" data-floor="${floor}" viewBox="${-PAD} ${-PAD} ${VIEW.w} ${VIEW.h}" preserveAspectRatio="xMidYMid meet">
    <g filter="url(#mm-rough)">${voids}<g class="mm-ink">${walls}<rect pathLength="1" class="mm-outer" x="0" y="0" width="8" height="12"/>${stairs}</g>${doors}</g>
    ${(() => {
      const parts = Object.entries(plan.rooms).map(([id, geo]) => roomSvg(id, geo, byId.get(id) ?? { label: id, lights: [], media: [], open: [], temperature: null }, k, placed, edit));
      return parts.map(([room]) => room).join("") + `<g class="mm-devs">${parts.map(([, icons]) => icons).join("")}</g>`;
    })()}
    <text class="mm-street" x="4" y="${12 + PAD * 0.75}" font-size="${0.28 * k}">straatkant</text>
  </svg>`;
}

const lit = (rooms) => rooms.reduce((n, r) => n + r.lights.filter((l) => l.on && !l.icon).length, 0);
const candles = (n) => (n === 0 ? "alle kaarsen uit" : n === 1 ? "1 kaars brandt" : `${n} kaarsen branden`);

function peopleHtml(people) {
  if (!people.length) return `<p class="mm-hint">Nog niemand gekoppeld (person.* in Home Assistant).</p>`;
  return people.map((p) => `<div class="mm-person ${p.home ? "home" : "away"}" style="--c:${esc(p.color ?? "#6b4a2b")}">
    <span class="mm-who">${esc(p.emoji ?? "")} ${esc(p.name)}</span><span class="mm-where">${p.home ? "👣 thuis" : esc(p.where)}</span></div>`).join("");
}

function elsewhereHtml(rooms) {
  if (!rooms.length) return "";
  return `<h3>Buiten de muren</h3>${rooms.map((r) => `<div class="mm-else">
    <span class="mm-else-name">${esc(r.label)}${r.motion ? " 👣" : ""}${r.open.length ? ` <em>${esc(r.open.join(", "))} open</em>` : ""}</span>
    <span>${[...r.lights, ...r.media].map((d) => `<button class="mm-mini ${d.on ? "on" : ""}" data-action="map-toggle" data-id="${esc(d.id)}" title="${esc(d.name)}">${d.icon === "tree" ? "🎄" : d.icon ? "✨" : r.lights.includes(d) ? "🕯️" : d.tv ? "📺" : "🎵"}</button>`).join("")}</span>
  </div>`).join("")}`;
}

/** Whole map screen. `res` is the /api/map payload (+ `spots`: entity → [x, y]). `edit`: drag icons to place them. */
export function mapHtml(res, { fresh = false, edit = false } = {}) {
  const data = res?.data;
  if (!data) {
    return `<div class="mm"><button class="mm-close" data-action="close">✕</button><div class="mm-empty">De kaart blijft leeg… ${esc(res?.error ?? "Home Assistant niet bereikbaar")}</div></div>`;
  }
  const byFloor = (f) => data.rooms.filter((r) => r.floor === f);
  const page = (f, label, k, cls) => `<section class="mm-page ${cls}">
      <h3>${label} <small>· ${cls === "small" ? `${lit(byFloor(f))} 🕯️` : candles(lit(byFloor(f)))}</small></h3>${floorSvg(f, byFloor(f), k, res.spots ?? {}, edit)}</section>`;
  const motion = data.rooms.some((r) => r.motion);
  const legend = edit
    ? `<h3>Schikken</h3>
      <p class="mm-hint mm-edit-hint">Sleep een kaars, kerstboom, tv of noot naar waar ze echt staat.<br>Sleep ze buiten het huis om ze terug automatisch te zetten.</p>
      <button class="mm-close mm-done" data-action="map-edit-done">Klaar met schikken</button>`
    : `<h3>Legende</h3>
      <div class="mm-key"><svg viewBox="0 0 20 20" class="mm-dev mm-candle on"><use href="#mm-candle"/></svg> licht aan <i>— tik om te wisselen</i></div>
      <div class="mm-key"><svg viewBox="0 0 20 20" class="mm-dev mm-candle"><use href="#mm-candle"/></svg> licht uit</div>
      ${data.rooms.some((r) => r.lights.some((l) => l.icon)) ? `<div class="mm-key"><svg viewBox="0 0 20 20" class="mm-dev mm-tree on"><use href="#mm-tree"/></svg> kerstlichtjes</div>` : ""}
      <div class="mm-key"><svg viewBox="0 0 20 20" class="mm-dev mm-media on"><use href="#mm-tv"/></svg> tv aan</div>
      <div class="mm-key"><svg viewBox="0 0 10 20" class="mm-keyfoot"><use href="#mm-foot"/></svg> beweging</div>
      <button class="mm-link" data-action="map-edit">✎ kaart schikken</button>
      <button class="mm-close" data-action="map-lights-off" ${lit(byFloor("gelijkvloers")) ? "" : "disabled"}>Kaarsen beneden uit</button>
      <button class="mm-close" data-action="open" data-view="house">Lichten &amp; scènes</button>
      <button class="mm-close" data-action="open" data-view="music">Muziek</button>
      <button class="mm-close" data-action="close">Kaart opvouwen</button>`;
  return `${DEFS}<div class="mm ${fresh ? "fresh" : ""} ${edit ? "editing" : ""}">
    <aside class="mm-side">
      <div class="mm-cartouche"><small>De</small><b>Sluipwegwijzer</b><span>van ons huis</span>${res.demo ? `<em class="mm-demo">demo — koppel Home Assistant</em>` : ""}</div>
      <h3>Wie is waar</h3>${peopleHtml(data.people)}
      ${motion ? `<p class="mm-hint">👣 voetstappen: er beweegt iets</p>` : ""}
      ${legend}
    </aside>
    ${page("gelijkvloers", "Gelijkvloers", 1, "main")}
    ${page("verdieping", "Verdieping", 1, "main")}
    <div class="mm-right">${page("kelder", "Kelder", 2, "small")}${elsewhereHtml(data.elsewhere)}</div>
  </div>`;
}

export { FLOORS };
