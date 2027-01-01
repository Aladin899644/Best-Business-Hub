import assert from "node:assert";
import fs from "node:fs";
import vm from "node:vm";

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };

const js = read("design-themes.js");
const css = read("design-themes.css");
const baseCss = read("style.css");
const landing = read("landing.html");
const index = read("index.html");
const hub = read("hub.html");
const topbar = read("src/components/Topbar.tsx");
const script = read("script.js");
const boot = read("boot-loader.js");
const sw = read("service-worker.js");
const server = read("server.js");

const EXPECTED = [
  "glassmorphism", "claymorphism", "neumorphism", "brutalism",
  "bento-grid", "skeuomorphism", "liquid-glass", "spatial-ui"
];
for (const id of EXPECTED) {
  ok(js.includes(`id: "${id}"`), `switcher offers ${id}`);
  ok(css.includes(`html[data-design-style="${id}"]`), `css tokens for ${id}`);
  ok(index.includes(`<option value="${id}">`), `settings select offers ${id}`);
}
ok(js.includes('DEFAULT_STYLE = "liquid-glass"'), "default is current Liquid Glass + Bento");
ok(js.includes('STORAGE_KEY = "sera-design-style-v1"'), "persisted per browser");
ok(js.includes('window.addEventListener("storage"'), "tabs and embedded hub stay in sync");
ok(js.includes('role", "menuitemradio"') && js.includes("aria-checked"), "menu radio semantics");
ok(js.includes('e.key === "Escape"') && js.includes('e.key === "ArrowDown"') && js.includes('e.key === "Home"'), "keyboard operation");
ok(js.includes("aria-live") && js.includes("স্টাইল চালু হয়েছে"), "Bengali live announcement");
ok(css.includes(":focus-visible") && css.includes("prefers-reduced-motion") && css.includes("forced-colors"), "accessible focus/motion/forced-colors");
ok(css.includes("@media print") && css.includes(".sera-theme-switcher"), "switcher hidden in print");

for (const [name, html] of [["landing", landing], ["dashboard", index], ["hub", hub]]) {
  ok(html.includes("design-themes.css?v=10"), `${name} loads theme css`);
  ok(html.includes("design-themes.js?v=4"), `${name} loads theme js before paint`);
}
ok(landing.includes("data-sera-theme-switcher"), "landing header switcher slot");
ok((index.match(/data-sera-theme-switcher/g) || []).length >= 3, "login, customer and dashboard switcher slots");
ok(topbar.includes("data-sera-theme-switcher"), "standalone tools topbar switcher slot");
ok(script.includes("DESIGN_STYLE_ORDER") && script.includes("sera-design-style"), "dashboard logic syncs all 8 styles");
ok(script.includes("normalizeDesignStyle(args.theme)"), "Jarvis appearance accepts new styles and legacy aliases");
ok(boot.includes("SeraDesignTheme") && boot.includes("dataset.designStyle"), "boot loader applies saved style, no flash");
ok(sw.includes("sera-business-hub-v152") && sw.includes("design-themes.css?v=10") && sw.includes("design-themes.js?v=4"), "SW precaches theme assets at v152");
ok(server.includes('"design-themes.css": "10"') && server.includes('"design-themes.js": "4"'), "server immutable cache knows theme assets");
ok(index.includes("script.js?v=138") && sw.includes("script.js?v=138"), "dashboard script cache bumped");
ok(index.includes("boot-loader.js?v=5") && sw.includes("boot-loader.js?v=5"), "boot loader cache bumped");

// Functional: default, legacy migration, persistence, cycle, invalid input.
function loadTheme(store = {}) {
  const listeners = {};
  const document = {
    documentElement: { dataset: {}, style: {} },
    body: null,
    readyState: "loading",
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener: (type, fn) => { listeners[type] = fn; }
  };
  const window = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    dispatchEvent: () => true,
    setTimeout
  };
  const localStorage = {
    getItem: (k) => store[k] ?? null,
    setItem: (k, v) => { store[k] = String(v); }
  };
  const context = vm.createContext({
    window, document, localStorage, location: { search: "" },
    URLSearchParams, CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    console
  });
  window.window = window;
  vm.runInContext(js, context);
  return { api: window.SeraDesignTheme, store, document };
}
{
  const { api, document } = loadTheme();
  assert.equal(api.get(), "liquid-glass"); n++;
  assert.equal(api.defaultStyle, "liquid-glass"); n++;
  assert.equal(document.documentElement.dataset.designStyle, "liquid-glass"); n++;
  ok(api.styles.find((style) => style.id === "liquid-glass").desc.includes("ডিফল্ট লুক"), "fresh-profile default copy names Liquid Glass as default");
  ok(!js.includes("বর্তমান লুক"), "default copy does not claim Liquid Glass is always current");
  assert.equal(api.styles.length, 8); n++;
  const seen = new Set([api.get()]);
  for (let i = 0; i < 7; i++) seen.add(api.cycle());
  assert.equal(seen.size, 8); n++;
  assert.equal(api.set("not-a-style"), "liquid-glass"); n++;
}
{
  const store = { "sera-theme": "light" };
  const { api } = loadTheme(store);
  assert.equal(api.get(), "neumorphism"); n++;
  api.set("brutalism", { silent: true });
  assert.equal(store["sera-design-style-v1"], "brutalism"); n++;
  assert.equal(store["sera-theme"], "light"); n++;
  const again = loadTheme(store);
  assert.equal(again.api.get(), "brutalism"); n++;
}
for (const [legacy, expected] of [["glass", "liquid-glass"], ["dark", "spatial-ui"], ["night", "skeuomorphism"]]) {
  assert.equal(loadTheme({ "sera-theme": legacy }).api.get(), expected); n++;
}

// Contrast: body text, muted text and accent-button text stay readable.
function hexRgb(hex) {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
}
function luminance([r, g, b]) {
  const f = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function contrast(a, b) {
  const [hi, lo] = [luminance(hexRgb(a)), luminance(hexRgb(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
for (const id of EXPECTED) {
  const block = css.match(new RegExp(`html\\[data-design-style="${id}"\\] \\{([\\s\\S]*?)\\n\\}`))[1];
  const token = (name) => block.match(new RegExp(`--sera-${name}:\\s*(#[0-9a-fA-F]{6})`))[1];
  const bg = token("bg"), bg2 = token("bg-2"), ink = token("ink"), muted = token("muted");
  const accent = token("accent"), onAccent = token("on-accent");
  ok(Math.min(contrast(ink, bg), contrast(ink, bg2)) >= 4.5, `${id} body text contrast`);
  ok(Math.min(contrast(muted, bg), contrast(muted, bg2)) >= 3.5, `${id} muted text contrast`);
  ok(contrast(onAccent, accent) >= 3.5, `${id} accent button contrast`);
}

// Sidebar shop type ("দোকান: স্টুডিও দোকান") must not keep the base
// near-white strong colour on light sidebars: label + value + mobile
// branch use --sera-sidebar-ink, contrast-checked against every
// sidebar background stop (translucent stops composited over bg/bg-2).
ok(css.includes(".sidebar .sidebar-shop-status strong,\nhtml[data-design-style] .mobile-app-drawer .mobile-drawer-branch{color:var(--sera-sidebar-ink);opacity:1}"), "shop type label/value/branch use sidebar ink");
ok(css.includes('html[data-design-style="skeuomorphism"] .sidebar .user-chip{background:rgba(43,26,16,.78)'), "skeuomorphism profile chip dark enough for cream name");
function parseColor(c) {
  c = c.trim();
  if (c.startsWith("#")) { const [r,g,b] = hexRgb(c); return [r,g,b,1]; }
  const m = c.match(/rgba?\(([^)]+)\)/)[1].split(",").map(Number);
  return [m[0]/255, m[1]/255, m[2]/255, m[3] ?? 1];
}
function lumRgb([r,g,b]) {
  const f = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126*f(r) + 0.7152*f(g) + 0.0722*f(b);
}
for (const id of EXPECTED) {
  const block = css.match(new RegExp(`html\\[data-design-style="${id}"\\] \\{([\\s\\S]*?)\\n\\}`))[1];
  const tokenRaw = (name) => block.match(new RegExp(`--sera-${name}:\\s*([^;]+);`))[1];
  const inkHex = id === "skeuomorphism" ? "#fff3d6" : tokenRaw("ink").trim();
  const stops = tokenRaw("sidebar").match(/#[0-9a-fA-F]{6}|rgba?\([^)]+\)/g).map(parseColor);
  const bases = [tokenRaw("bg").trim(), tokenRaw("bg-2").trim()].map(parseColor);
  let worst = Infinity;
  for (const [r,g,b,a] of stops) for (const [br,bgc,bb] of bases) {
    const comp = [r*a+br*(1-a), g*a+bgc*(1-a), b*a+bb*(1-a)];
    const [hi,lo] = [lumRgb(hexRgb(inkHex)), lumRgb(comp)].sort((x,y)=>y-x);
    worst = Math.min(worst, (hi+0.05)/(lo+0.05));
  }
  ok(worst >= 4.5, `${id} sidebar shop-type contrast ${worst.toFixed(2)} >= 4.5`);
}

// Dashboard hero subtitle/features: banner surface is style-driven, so
// copy uses ink/muted (not base near-white) in every style. Contrast is
// checked against the hero surface composited over both body bases and
// both body radial washes; Glassmorphism includes its darker hero wash.
ok(css.includes("html[data-design-style] body .hero-welcome-banner .hero-banner-subtitle{color:var(--sera-muted)!important;opacity:1!important}"), "hero subtitle uses muted in all styles");
ok(css.includes("html[data-design-style] body .hero-welcome-banner .hero-feature-list{color:var(--sera-ink)!important;opacity:1!important}"), "hero features use ink in all styles");
ok(css.includes("html[data-design-style] body .hero-welcome-banner .hero-feature-list i{color:var(--sera-accent)!important;opacity:1!important}"), "hero feature checks use accent in all styles");
ok(css.includes('html[data-design-style="glassmorphism"] .hero-welcome-banner{background:linear-gradient(135deg,rgba(15,35,90,.68),rgba(30,27,75,.68)),var(--sera-surface)}'), "glass hero wash dark enough for copy");
ok(baseCss.includes("color: var(--sera-muted, rgba(239, 246, 255, .94))"), "base hero subtitle follows theme even if theme css is stale");
ok(baseCss.includes("color: var(--sera-ink, #f0f9ff)"), "base hero features follow theme even if theme css is stale");
const composite = (fg, bg) => fg.slice(0, 3).map((v, i) => v * fg[3] + bg[i] * (1 - fg[3]));
const contrastRgb = (a, b) => {
  const [hi, lo] = [lumRgb(a), lumRgb(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
for (const id of EXPECTED) {
  const block = css.match(new RegExp(`html\\[data-design-style="${id}"\\] \\{([\\s\\S]*?)\\n\\}`))[1];
  const tokenRaw = (name) => block.match(new RegExp(`--sera-${name}:\\s*([^;]+);`))[1];
  const token = (name) => parseColor(tokenRaw(name));
  const worst = { ink: Infinity, muted: Infinity, accent: Infinity };
  for (const baseName of ["bg", "bg-2"]) {
    let behind = token(baseName).slice(0, 3);
    behind = composite([...token("accent").slice(0, 3), 0.2], behind);
    behind = composite([...token("accent-2").slice(0, 3), 0.16], behind);
    const washes = id === "glassmorphism"
      ? [[15/255, 35/255, 90/255, 0.68], [30/255, 27/255, 75/255, 0.68]]
      : [null];
    for (const wash of washes) {
      const hero = composite(token("surface"), wash ? composite(wash, behind) : behind);
      for (const name of Object.keys(worst)) {
        worst[name] = Math.min(worst[name], contrastRgb(token(name).slice(0, 3), hero));
      }
    }
  }
  ok(worst.muted >= 4.5, `${id} hero subtitle contrast ${worst.muted.toFixed(2)} >= 4.5`);
  ok(worst.ink >= 4.5, `${id} hero feature contrast ${worst.ink.toFixed(2)} >= 4.5`);
  ok(worst.accent >= 3, `${id} hero feature check contrast ${worst.accent.toFixed(2)} >= 3`);
}

for (const id of ["brutalism", "neumorphism"]) {
  ok(css.includes(`html[data-design-style="${id}"] body .btn.ghost`), `${id} ghost button contrast override`);
  ok(css.includes(`html[data-design-style="${id}"] .hero-banner-subtitle`), `${id} hero subtitle contrast override`);
  ok(css.includes(`html[data-design-style="${id}"] .scard .open`), `${id} service-card open contrast override`);
}
console.log(`design-themes: ${n} checks passed`);
