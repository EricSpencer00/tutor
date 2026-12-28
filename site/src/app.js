const data = JSON.parse(document.getElementById("data").textContent);
const app = document.getElementById("app");
const KEY = "tutor:v1";

/* ---------- dates: plain local calendar days ---------- */
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d, 12); };
const plus = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const between = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
const today = () => iso(new Date());
const nice = (s, opts = { weekday: "short", day: "numeric", month: "short" }) => parse(s).toLocaleDateString(undefined, opts);
const last = plus(data.start, data.days.length - 1);
const valid = (s) => /^\d{4}-\d\d-\d\d$/.test(s) && iso(parse(s)) === s && s >= data.start && s <= last;
const pieceOn = (s) => data.pieces[data.days[between(data.start, s < data.start ? data.start : s > last ? last : s)]];
const pieceById = (id) => data.pieces.find((p) => p.id === id);

/* ---------- storage ---------- */
const blank = () => ({ pos: {} });
let memory = null; // used only when the browser refuses storage
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null");
    return { ...blank(), ...(saved || memory || {}) };
  } catch {
    return memory || blank();
  }
}
// Re-reads before writing, so a second tab never overwrites this one's place.
function change(fn) {
  const state = load();
  fn(state);
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    memory = null;
  } catch {
    memory = state;
  }
  return state;
}

/* ---------- DOM ---------- */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false || v === null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k === "cls" ? "class" : k, v === true ? "" : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
const year = (y) => (y < 0 ? `${-y} BC` : `${y}`);
const byline = (p) => `${p.author}, ${year(p.year)}`;

/* ---------- day ---------- */
function dayView(day) {
  const piece = pieceOn(day);
  document.title = `${piece.title} · Daily Tutor`;
  const at = load().pos[piece.id];
  const read = piece.text
    ? h("a", { cls: "button primary", href: `#${day}/read` }, at ? `Continue · ${at.pct}%` : "Read")
    : h("a", { cls: "button primary", href: piece.url, target: "_blank", rel: "noopener" }, "Read");
  return [
    h("p", { cls: "meta" }, `${nice(day)} · ${piece.topic} · ${piece.minutes} min`),
    h("h1", {}, piece.title),
    h("p", { cls: "byline" }, `${byline(piece)} — ${piece.source}`),
    h("p", { cls: "why" }, piece.why || h("q", {}, piece.quote)),
    read,
    pastSection(day),
    footer(piece, day),
  ];
}

function pastSection(shown) {
  const days = Array.from({ length: 14 }, (_, i) => plus(today(), -i)).filter((d) => d !== shown && d >= data.start);
  return h("section", {}, h("h2", {}, "Last two weeks"),
    h("ul", { cls: "list" }, days.map((d) => {
      const p = pieceOn(d);
      return h("li", {}, h("a", { href: `#${d}` },
        h("span", { cls: "when" }, nice(d, { weekday: "short", day: "numeric" })),
        h("span", { cls: "what" }, p.title),
        h("span", { cls: "done" }, `${p.minutes} min`)));
    })));
}

function footer(piece, day) {
  const issue = (word) => `https://github.com/${data.repo}/issues/new?${new URLSearchParams({
    title: `[${word}] ${piece.id}: ${piece.title}`, labels: "feedback", body: `Pick for ${day}.\n\n`,
  })}`;
  const link = (href, text) => h("a", { href, target: "_blank", rel: "noopener" }, text);
  return h("footer", { cls: "site-foot" }, link(issue("good"), "Good pick"), link(issue("bad"), "Bad pick"),
    link(`https://github.com/${data.repo}`, "Source"));
}

/* ---------- reader ---------- */
const texts = new Map();
async function textOf(id) {
  if (!texts.has(id)) {
    const r = await fetch(`texts/${id}.html`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    texts.set(id, await r.text());
  }
  return texts.get(id);
}
let stopReader = null;
async function readerView(day, token) {
  const piece = pieceOn(day);
  if (!piece.text) { location.replace(`#${day}`); return; }
  document.title = `${piece.title} · Daily Tutor`;
  let html;
  try {
    html = await textOf(piece.id);
  } catch {
    if (token !== turn) return;
    show([h("h1", {}, piece.title), h("p", {}, "Could not load the text."),
      h("a", { cls: "button", href: piece.url, target: "_blank", rel: "noopener" }, "Open the source")]);
    return;
  }
  if (token !== turn) return;
  const body = h("div", { cls: "reader-text" });
  body.innerHTML = html; // our own build output: p, h2, em, br only
  show([h("article", { cls: "reader" },
    h("a", { cls: "small back", href: `#${day}` }, "Back"),
    h("h1", {}, piece.title),
    h("p", { cls: "byline" }, `${byline(piece)} — `, h("a", { href: piece.url, target: "_blank", rel: "noopener" }, piece.source)),
    body)]);

  const blocks = [...body.children];
  const at = load().pos[piece.id];
  if (at && blocks[at.i]) blocks[at.i].scrollIntoView();
  let timer;
  const note = () => {
    // First block still visible, by binary search: long texts have hundreds.
    let lo = 0, hi = blocks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (blocks[mid].getBoundingClientRect().bottom > 8) hi = mid; else lo = mid + 1;
    }
    const box = body.getBoundingClientRect();
    const pct = Math.max(0, Math.min(99, Math.round((-box.top / box.height) * 100)));
    change((s) => { if (lo > 0) s.pos[piece.id] = { i: lo, pct }; else delete s.pos[piece.id]; });
  };
  const onscroll = () => { clearTimeout(timer); timer = setTimeout(note, 250); };
  const onhide = () => { clearTimeout(timer); note(); };
  addEventListener("scroll", onscroll, { passive: true });
  addEventListener("pagehide", onhide);
  stopReader = () => { clearTimeout(timer); removeEventListener("scroll", onscroll); removeEventListener("pagehide", onhide); };
}

/* ---------- settings ---------- */
function settingsView() {
  document.title = "Settings · Daily Tutor";
  return [h("h1", {}, "Settings"), calendarSettings()];
}
function calendarSettings() {
  const pick = h("select", { id: "time", onchange: () => draw() },
    h("option", { value: "all-day" }, "All day"),
    data.hours.map((x) => h("option", { value: pad(x) }, `${x % 12 || 12}:00 ${x < 12 ? "am" : "pm"} Chicago`)));
  const links = h("div", { cls: "row" });
  const draw = () => {
    const url = new URL(`calendar/${pick.value}.ics`, data.site).href;
    const webcal = url.replace(/^https?:/, "webcal:");
    const copy = h("button", { onclick: async () => {
      try { await navigator.clipboard.writeText(url); copy.textContent = "Copied"; } catch { prompt("Calendar URL", url); }
    } }, "Copy link");
    links.replaceChildren(
      h("a", { cls: "button", href: webcal }, "Apple or Outlook"),
      h("a", { cls: "button", href: `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`, target: "_blank", rel: "noopener" }, "Google"),
      copy);
  };
  draw();
  return h("section", {}, h("h2", {}, "Calendar"), h("label", { for: "time" }, "Time"), pick, links);
}
/* ---------- routing ---------- */
let turn = 0, shownDay = null;
function show(nodes) { app.replaceChildren(...nodes.filter(Boolean)); }
const scrolls = new Map();
let current = null;
function route(restore) {
  const token = ++turn;
  stopReader?.(); stopReader = null;
  const hash = location.hash.slice(1);
  const [head, tail] = hash.split("/");
  for (const a of document.querySelectorAll("header.site nav a")) {
    if (head && a.getAttribute("href") === `#${head}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  shownDay = null;
  current = hash;
  history.replaceState({ seen: true }, "");
  if (head === "settings") show(settingsView());
  else {
    const day = valid(head) ? head : today();
    if (tail === "read") { scrollTo(0, 0); readerView(day, token); return; }
    if (!valid(head)) shownDay = day;
    show(dayView(day));
  }
  scrollTo(0, restore ? scrolls.get(hash) || 0 : 0);
}
history.scrollRestoration = "manual";
addEventListener("scroll", () => { if (current !== null) scrolls.set(current, scrollY); }, { passive: true });
// Every page we draw is marked, so an entry arrived at with a mark is Back or Forward.
let back = false;
addEventListener("popstate", (e) => { back = !!e.state?.seen; });
addEventListener("hashchange", () => { const restore = back; back = false; route(restore); });
// A tab left open overnight turns the page when you come back to it.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && shownDay && shownDay !== today()) route();
});
addEventListener("storage", (e) => { if (e.key === KEY && !stopReader) route(true); });
route();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
