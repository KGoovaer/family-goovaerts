// Fits the board to any screen. The wall layout is drawn for 1280x800 CSS px; from 820 px wide it is scaled to the
// viewport (--z) and given the extra room on the long side (--W, --H are the layout size in CSS px), so a tablet that
// reports another size, a desktop window or a rotated screen all show the whole board. Narrower screens (phones) get the
// compact, scrolling layout from style.css instead and need no variables.
(() => {
  const DESIGN_W = 1280, DESIGN_H = 800;
  const root = document.documentElement;
  const wide = matchMedia("(min-width: 820px)");
  const typing = () => document.activeElement?.matches?.("input, textarea, select, [contenteditable]");

  function fit() {
    if (!wide.matches) {
      for (const v of ["--z", "--W", "--H"]) root.style.removeProperty(v);
      return;
    }
    const w = innerWidth, h = innerHeight;
    const z = Math.min(w / DESIGN_W, h / DESIGN_H);
    root.style.setProperty("--z", z.toFixed(4));
    root.style.setProperty("--W", `${(w / z).toFixed(2)}px`);
    root.style.setProperty("--H", `${(h / z).toFixed(2)}px`);
  }

  fit();
  // An on-screen keyboard shrinks the viewport; keep the layout steady while someone types.
  addEventListener("resize", () => { if (!typing()) fit(); });
  addEventListener("focusout", () => setTimeout(() => { if (!typing()) fit(); }, 200));
  addEventListener("orientationchange", () => setTimeout(fit, 250));
})();
