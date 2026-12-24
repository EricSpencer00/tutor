import { answerText, buildMessages, LIMITS, paragraphs } from "./tutor.js";

const data = JSON.parse(document.getElementById("data").textContent);
const app = document.getElementById("app");
const KEY = "tutor:v1";
const STEPS = [2, 7, 21, 60, 180];
const LOCAL_URL = "http://localhost:11434";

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
const blank = () => ({ entries: {}, pos: {}, tutor: { mode: "off", url: LOCAL_URL, model: "" } });
let memory = null; // used only when the browser refuses storage
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null");
    return { ...blank(), ...(saved || memory || {}) };
  } catch {
    return memory || blank();
  }
}
// Re-reads before writing, so a second tab never overwrites this one's notes.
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
  const isToday = day === today();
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
    noteSection(day, piece),
    isToday && recallSection(),
    pastSection(day),
    footer(piece, day),
  ];
}

function noteSection(day, piece) {
  const box = h("section", { "aria-label": "Your note" });
  const draw = (editing) => {
    const entry = load().entries[day];
    if (entry?.saved && !editing) {
      box.replaceChildren(
        h("h2", {}, "Your note"),
        h("p", { cls: "note" }, entry.note),
        tutorBox(day, piece),
        h("div", { cls: "row" }, h("button", { cls: "quiet", onclick: () => { draw(true); box.querySelector("textarea").focus(); } }, "Edit note")),
        day === today() ? h("p", { cls: "small" }, `Tomorrow: ${pieceOn(plus(day, 1)).title} · ${pieceOn(plus(day, 1)).minutes} min`) : null,
      );
      return;
    }
    const status = h("span", { cls: "small", role: "status" }, memory ? "This browser is not keeping notes." : "");
    const area = h("textarea", {
      id: "note", maxlength: LIMITS.note, value: entry?.note || "",
      oninput: () => {
        save.disabled = !area.value.trim();
        if (entry?.saved) return; // a saved note changes only on Save
        change((s) => {
          if (area.value) s.entries[day] = { id: piece.id, note: area.value };
          else delete s.entries[day];
        });
        if (memory) status.textContent = "This browser is not keeping notes.";
      },
      onkeydown: (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) done(); },
    });
    const done = () => {
      const note = area.value.trim();
      if (!note) return;
      change((s) => {
        const old = s.entries[day] || {};
        s.entries[day] = old.saved
          ? { ...old, note }
          : { ...old, id: piece.id, note, saved: today(), step: 0, due: plus(today(), STEPS[0]) };
        delete s.pos[piece.id];
      });
      navigator.storage?.persist?.().catch(() => {});
      draw();
      box.querySelector("button")?.focus({ preventScroll: true });
    };
    const save = h("button", { onclick: done, disabled: !area.value.trim() }, "Save");
    box.replaceChildren(
      h("label", { for: "note" }, "From memory, what did it say?"), area,
      h("div", { cls: "row" }, save, entry?.saved && h("button", { cls: "quiet", onclick: () => draw() }, "Cancel"), status),
    );
  };
  draw();
  return box;
}

/* ---------- recall ---------- */
function dueNotes() {
  const now = today();
  return Object.entries(load().entries)
    .filter(([day, e]) => e.saved && e.due && e.due <= now && day !== now && pieceById(e.id))
    .sort((a, b) => (a[1].due < b[1].due ? -1 : 1))
    .slice(0, 3);
}
function recallSection() {
  const box = h("section", { "aria-label": "Recall" });
  const draw = () => {
    const due = dueNotes();
    if (!due.length) { box.hidden = true; return; }
    const [day, entry] = due[0];
    const piece = pieceById(entry.id);
    const ago = between(day, today());
    const grade = (kept) => () => {
      change((s) => {
        const e = s.entries[day];
        e.step = kept ? e.step + 1 : 0;
        e.due = e.step < STEPS.length ? plus(today(), STEPS[e.step]) : null;
      });
      draw();
    };
    const reveal = h("button", { onclick: () => {
      answer.replaceChildren(
        h("p", { cls: "note" }, entry.note),
        h("div", { cls: "row" },
          h("button", { onclick: grade(true) }, "Remembered"),
          h("button", { onclick: grade(false) }, "Forgot"),
          h("a", { cls: "small", href: `#${day}` }, "Open")),
      );
      answer.querySelector("button").focus({ preventScroll: true });
    } }, "Show my note");
    const answer = h("div", {}, reveal);
    box.replaceChildren(
      h("h2", {}, due.length > 1 ? `Recall · ${due.length}` : "Recall"),
      h("p", { cls: "meta" }, `${ago} ${ago === 1 ? "day" : "days"} ago`),
      h("p", { cls: "note" }, `${piece.title} — ${piece.author}`),
      answer,
    );
  };
  draw();
  return box;
}

function pastSection(shown) {
  const { entries } = load();
  const days = Array.from({ length: 14 }, (_, i) => plus(today(), -i)).filter((d) => d !== shown && d >= data.start);
  return h("section", {}, h("h2", {}, "Last two weeks"),
    h("ul", { cls: "list" }, days.map((d) => {
      const p = pieceOn(d), e = entries[d];
      return h("li", {}, h("a", { href: `#${d}` },
        h("span", { cls: "when" }, nice(d, { weekday: "short", day: "numeric" })),
        h("span", { cls: "what" }, p.title),
        h("span", { cls: "done" }, e ? (e.saved ? "Noted" : "Draft") : `${p.minutes} min`)));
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
    body), noteSection(day, piece), day === today() && recallSection()]);

  const blocks = [...body.children];
  const at = load().pos[piece.id];
  if (at && blocks[at.i]) blocks[at.i].scrollIntoView();
  let timer;
  const note = () => {
    if (load().entries[day]?.saved) return;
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

/* ---------- tutor ---------- */
const safari = /^((?!chrome|chromium|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent);
const localUrl = (s) => {
  try {
    const u = new URL(s);
    return u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname) ? u.origin : null;
  } catch { return null; }
};
async function request(url, body, seconds) {
  const r = await fetch(url, {
    method: body ? "POST" : "GET", headers: body ? { "content-type": "application/json" } : {},
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(seconds * 1000), credentials: "omit",
  });
  if (!r.ok) throw Object.assign(new Error(), { status: r.status });
  return r.json();
}
async function ask(piece, note, chat) {
  const { mode, url, model } = load().tutor;
  if (mode === "local") {
    const paras = piece.text ? paragraphs(await textOf(piece.id)) : [];
    const out = await request(`${localUrl(url)}/v1/chat/completions`,
      { model, messages: buildMessages(piece, paras, note, chat), stream: false, temperature: 0.4 }, 180);
    return answerText(out);
  }
  return (await request(data.ai, { id: piece.id, note, chat }, 45)).question;
}
const ready = () => {
  const t = load().tutor;
  return (t.mode === "cloudflare" && !!data.ai) || (t.mode === "local" && !!localUrl(t.url) && !!t.model);
};
function tutorBox(day, piece) {
  const box = h("div");
  let busy = false, problem = "";
  const next = async (reply) => {
    if (!ready()) { location.hash = "settings"; return; }
    if (reply) change((s) => { (s.entries[day].chat ||= []).push({ role: "user", text: reply }); });
    busy = true; problem = ""; draw();
    try {
      const { note, chat = [] } = load().entries[day];
      const text = await ask(piece, note, chat);
      if (!text) throw new Error();
      change((s) => { (s.entries[day].chat ||= []).push({ role: "assistant", text }); });
    } catch (e) {
      problem = e.status === 429 ? "Too many questions. Try again in a minute."
        : load().tutor.mode === "local" ? "No answer from the model on this computer." : "No answer from Cloudflare.";
    }
    busy = false; draw();
    box.querySelector("textarea, button")?.focus({ preventScroll: true });
  };
  const draw = () => {
    const chat = load().entries[day]?.chat || [];
    const asked = chat.filter((t) => t.role === "assistant").length;
    const open = chat.at(-1)?.role === "assistant";
    const parts = chat.map((t) => h("p", { cls: t.role === "user" ? "turn you" : "turn" }, t.text));
    if (busy) parts.push(h("p", { cls: "small", role: "status" }, "Thinking…"));
    else if (open) {
      const area = h("textarea", { "aria-label": "Your answer", maxlength: LIMITS.reply,
        onkeydown: (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) go.click(); } });
      const go = h("button", { onclick: () => {
        const reply = area.value.trim();
        if (!reply) return;
        if (asked < LIMITS.turns) next(reply);
        else { change((s) => { s.entries[day].chat.push({ role: "user", text: reply }); }); draw(); }
      } }, "Answer");
      parts.push(h("div", { cls: "turn" }, area, h("div", { cls: "row" }, go)));
    } else if (asked < LIMITS.turns) {
      parts.push(h("div", { cls: "row" },
        h("button", { onclick: () => next() }, problem ? "Try again" : "Ask me a question"),
        problem && h("span", { cls: "small", role: "alert" }, problem),
        problem && h("a", { cls: "small", href: "#settings" }, "Settings")));
    }
    box.replaceChildren(...parts);
  };
  draw();
  return box;
}

/* ---------- notes ---------- */
function notesView() {
  document.title = "Notes · Daily Tutor";
  const saved = Object.entries(load().entries).filter(([, e]) => e.saved && pieceById(e.id)).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const list = h("div");
  const draw = (q = "") => {
    const hit = saved.filter(([, e]) => {
      const p = pieceById(e.id);
      return `${p.title} ${p.author} ${p.topic} ${e.note}`.toLowerCase().includes(q.toLowerCase());
    });
    list.replaceChildren(...hit.map(([day, e]) => h("article", { cls: "past" },
      h("p", { cls: "meta" }, nice(day, { day: "numeric", month: "short", year: "numeric" })),
      h("h2", {}, h("a", { href: `#${day}` }, pieceById(e.id).title)),
      h("p", { cls: "note" }, e.note))));
    if (!hit.length) list.append(h("p", { cls: "small" }, saved.length ? "No match." : "No notes yet."));
  };
  draw();
  return [h("h1", {}, "Notes"),
    saved.length > 5 && h("p", {}, h("input", { type: "search", "aria-label": "Search notes", placeholder: "Search", oninput: (e) => draw(e.target.value) })),
    list];
}

/* ---------- settings ---------- */
function settingsView() {
  document.title = "Settings · Daily Tutor";
  return [h("h1", {}, "Settings"), calendarSettings(), tutorSettings(), backupSettings()];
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
function tutorSettings() {
  const box = h("section");
  const set = (patch) => change((s) => { s.tutor = { ...s.tutor, ...patch }; });
  const draw = () => {
    const t = load().tutor;
    const radio = (mode, text) => h("label", { cls: "radio" },
      h("input", { type: "radio", name: "tutor", value: mode, checked: t.mode === mode, onchange: () => { set({ mode }); draw(); box.querySelector(":checked").focus(); } }), text);
    box.replaceChildren(h("h2", {}, "Questions about your notes"), ...[
      radio("off", "Off"),
      data.ai && radio("cloudflare", "Cloudflare Workers AI"),
      data.ai && t.mode === "cloudflare" && h("p", { cls: "small" }, "Sends your note and answers to Cloudflare. They are not stored or used for training."),
      radio("local", "A model on this computer"),
      t.mode === "local" && localSettings(t, set),
    ].filter(Boolean));
  };
  draw();
  return box;
}
function localSettings(t, set) {
  const status = h("p", { cls: "small", role: "status" });
  const model = h("select", { id: "model", onchange: () => set({ model: model.value }) });
  const wrap = h("div", { cls: "field", hidden: true }, h("label", { for: "model" }, "Model"), model);
  const url = h("input", { id: "url", type: "url", value: t.url, autocapitalize: "none", spellcheck: "false",
    onchange: () => { set({ url: url.value.trim() }); check(); } });
  let latest = 0;
  const check = async () => {
    const run = ++latest;
    const base = localUrl(url.value.trim());
    wrap.hidden = true;
    if (!base) { status.textContent = "Use an http://localhost address."; return; }
    status.textContent = "Connecting…";
    try {
      const names = (await request(`${base}/v1/models`, null, 15)).data?.map((m) => m.id) || [];
      if (run !== latest) return;
      if (!names.length) { status.textContent = "Connected, but it has no models. Try: ollama pull gemma3"; return; }
      const chosen = names.includes(load().tutor.model) ? load().tutor.model : names[0];
      model.replaceChildren(...names.map((n) => h("option", { value: n }, n)));
      model.value = chosen;
      set({ model: chosen });
      wrap.hidden = false;
      status.textContent = "Connected. Notes and answers stay on this computer.";
    } catch {
      if (run !== latest) return;
      if (safari) { status.textContent = "Safari blocks models on this computer. Use Chrome or Firefox."; return; }
      status.replaceChildren("Not reachable. For Ollama, quit it and run: ",
        h("code", {}, `OLLAMA_ORIGINS=${location.origin} ollama serve`));
    }
  };
  check();
  return h("div", {}, h("div", { cls: "field" }, h("label", { for: "url" }, "Address (Ollama or LM Studio)"), url), status, wrap);
}
function backupSettings() {
  const status = h("p", { cls: "small", role: "status" }, "Notes are kept in this browser only.");
  const file = h("input", { type: "file", accept: "application/json,.json", hidden: true, "aria-label": "Backup file", onchange: async () => {
    try {
      const { entries } = JSON.parse(await file.files[0].text());
      const good = Object.entries(entries).filter(([d, e]) =>
        /^\d{4}-\d\d-\d\d$/.test(d) && e && typeof e.note === "string" && pieceById(e.id));
      let added = 0;
      change((s) => {
        for (const [d, e] of good) {
          if (s.entries[d]?.saved) continue; // never overwrite a note already here
          s.entries[d] = {
            id: e.id, note: e.note.slice(0, LIMITS.note),
            ...(e.saved && { saved: String(e.saved), step: Number(e.step) || 0, due: e.due ? String(e.due) : null }),
            ...(Array.isArray(e.chat) && { chat: e.chat.filter((t) => typeof t?.text === "string" && ["user", "assistant"].includes(t.role)) }),
          };
          added++;
        }
      });
      status.textContent = `${added} ${added === 1 ? "note" : "notes"} added.`;
    } catch { status.textContent = "That is not a backup file."; }
    file.value = "";
  } });
  return h("section", {}, h("h2", {}, "Backup"), status, h("div", { cls: "row" },
    h("button", { onclick: () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify({ entries: load().entries }, null, 1)], { type: "application/json" }));
      h("a", { href: url, download: `tutor-notes-${today()}.json` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } }, "Export"),
    h("button", { onclick: () => file.click() }, "Import"), file));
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
  if (head === "notes") show(notesView());
  else if (head === "settings") show(settingsView());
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
  const typing = document.activeElement?.tagName === "TEXTAREA" && document.activeElement.value;
  if (document.visibilityState === "visible" && shownDay && shownDay !== today() && !typing) route();
});
addEventListener("storage", (e) => { if (e.key === KEY && document.activeElement?.tagName !== "TEXTAREA" && !stopReader) route(true); });
route();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
