// Drives the built site through a fortnight of use in Chromium.
//   python3 site/generate.py && node site/e2e.mjs [screenshot-dir]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";
import worker from "../worker/index.js";
const { chromium } = createRequire(import.meta.url)("playwright");

const DIST = new URL("./dist/", import.meta.url).pathname;
const SHOTS = process.argv[2];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ics": "text/calendar", ".webmanifest": "application/manifest+json" };
const listen = (fn) => new Promise((ok) => { const s = createServer(fn).listen(0, "127.0.0.1", () => ok([s, s.address().port])); });
const readBody = async (req) => { let b = ""; for await (const c of req) b += c; return b; };

// Cloudflare side: the real Worker code, with the model stubbed.
const cloud = [];
const [cloudServer, cloudPort] = await listen(async (req, res) => {
  const body = await readBody(req);
  const r = await worker.fetch(new Request("http://w/", { method: req.method, headers: req.headers, body: req.method === "POST" ? body : undefined }), {
    SITE_URL: site, ALLOWED_ORIGINS: new URL(site).origin, MODEL: "m", LIMIT: { limit: async () => ({ success: true }) },
    AI: { run: async (_, input) => { cloud.push(input); return { choices: [{ message: { content: "What did you leave out?" } }] }; } },
  });
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(await r.text());
});
// This computer: the Ollama API, stubbed.
const local = [];
let localUp = true;
const [localServer, localPort] = await listen(async (req, res) => {
  const cors = { "access-control-allow-origin": req.headers.origin || "*", "access-control-allow-headers": "content-type" };
  if (!localUp) { res.writeHead(500, cors); return res.end(); }
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  res.writeHead(200, { ...cors, "content-type": "application/json" });
  if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "gemma3:4b" }, { id: "qwen3:8b" }] }));
  local.push(JSON.parse(await readBody(req)));
  res.end(JSON.stringify({ choices: [{ message: { content: `<think>…</think>Question ${local.length}?` } }] }));
});
const [siteServer, sitePort] = await listen((req, res) => {
  let path = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/tutor\//, "") || "index.html";
  const file = join(DIST, path);
  if (path.startsWith("/") || !existsSync(file)) { res.writeHead(404); return res.end(); }
  let body = readFileSync(file);
  if (path === "index.html") {
    body = body.toString().replace('"ai":""', `"ai":"http://127.0.0.1:${cloudPort}"`);
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" }); res.end(body);
});
const site = `http://127.0.0.1:${sitePort}/tutor/`;

const browser = await chromium.launch();
const done = [];
async function check(name, options, fn) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US", timezoneId: "America/Chicago", serviceWorkers: "block", ...options });
  const page = await context.newPage();
  const errors = [], hosts = new Set();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  page.on("request", (r) => { if (r.url().startsWith("http")) hosts.add(new URL(r.url()).host); });
  const shot = (n, o = {}) => SHOTS && page.screenshot({ path: join(SHOTS, `${n}.png`), fullPage: true, ...o });
  try { await fn({ page, context, shot, hosts }); assert.deepEqual(errors, []); done.push(`ok   ${name}`); }
  catch (e) { done.push(`FAIL ${name}\n${e.stack}`); process.exitCode = 1; }
  await context.close();
}
const at = (page, when) => page.clock.setFixedTime(new Date(when));
const noOverflow = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "page scrolls sideways");
const h1 = (page) => page.locator("h1").textContent();

await Promise.all([
  check("the reader's own clock picks the day, whatever day the build ran", {}, async ({ page, shot }) => {
    await at(page, "2026-12-30T06:05:00-06:00");
    await page.goto(site);
    const wed = await h1(page);
    await noOverflow(page);
    await shot("today");
    await at(page, "2026-12-31T06:05:00-06:00");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); // tab left open overnight
    const thu = await h1(page);
    assert.notEqual(thu, wed);
    await page.getByLabel("From memory").fill("Half a thou"); // still writing at midnight
    await at(page, "2027-01-01T00:05:00-06:00");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    assert.equal(await h1(page), thu);
    await page.goto("about:blank"); await page.goto(site);
    assert.notEqual(await h1(page), thu);
    await page.locator(".list li", { hasText: thu }).getByText("Draft").waitFor();
    await page.goto(`${site}#2026-12-30`);
    assert.equal(await h1(page), wed);
  }),
  check("read, leave, return to the same place, note, recall for months", {}, async ({ page, shot }) => {
    await at(page, "2026-12-29T07:00:00-06:00"); // On a Piece of Chalk, full text
    await page.goto(site);
    await page.getByRole("link", { name: "Read", exact: true }).click();
    await page.locator(".reader-text p").nth(30).waitFor();
    await shot("reader", { fullPage: false });
    await noOverflow(page);
    await page.locator(".reader-text p").nth(30).evaluate((p) => p.scrollIntoView());
    await page.waitForTimeout(400);
    await page.goto(site); // comes back later
    await page.getByRole("link", { name: /Continue · \d+%/ }).click();
    await page.waitForFunction(() => Math.abs(document.querySelectorAll(".reader-text p")[30]?.getBoundingClientRect().top) < 60);
    await page.getByLabel("From memory").fill("Chalk is the mud of an ancient sea.");
    await page.reload(); // draft survives
    await page.waitForFunction(() => document.querySelector("textarea")?.value.startsWith("Chalk is"));
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByText("Tomorrow:").waitFor();
    await page.getByRole("button", { name: "Edit note" }).click(); // an abandoned edit costs nothing
    await page.getByLabel("From memory").fill("");
    await page.reload();
    await page.locator(".note", { hasText: "ancient sea" }).waitFor();
    assert.equal(await page.getByRole("region", { name: "Recall" }).isVisible(), false);
    for (const [when, press] of [["2026-12-31", "Remembered"], ["2027-01-07", "Forgot"], ["2027-01-09", "Remembered"]]) {
      await at(page, `${when}T07:00:00-06:00`);
      await page.goto("about:blank"); await page.goto(site);
      const box = page.getByRole("region", { name: "Recall" });
      assert.match(await box.textContent(), /On a Piece of Chalk/);
      assert.doesNotMatch(await box.textContent(), /ancient sea/); // think first
      await box.getByRole("button", { name: "Show my note" }).click();
      if (when === "2026-12-31") await shot("recall");
      await box.getByRole("button", { name: press }).click();
      assert.equal(await box.isVisible(), false);
    }
    await at(page, "2027-01-15T07:00:00-06:00");
    await page.goto("about:blank"); await page.goto(site);
    assert.equal(await page.getByRole("region", { name: "Recall" }).isVisible(), false);
  }),
  check("private mode: questions go to this computer and nowhere else", {}, async ({ page, shot, hosts }) => {
    await at(page, "2026-12-29T07:00:00-06:00");
    await page.goto(`${site}#settings`);
    await page.getByLabel("A model on this computer").check();
    await page.getByLabel("Address").fill(`http://localhost:${localPort}`);
    await page.getByLabel("Address").press("Tab");
    await page.getByText("Connected. Notes and answers stay").waitFor();
    await page.getByLabel("Model", { exact: true }).selectOption("qwen3:8b");
    await shot("settings-local");
    await noOverflow(page);
    await page.getByRole("link", { name: "Daily Tutor" }).click();
    await page.getByLabel("From memory").fill("The chalk was laid down by Globigerina in deep water.");
    await page.keyboard.press("Control+Enter");
    await page.getByRole("button", { name: "Ask me a question" }).click();
    for (let i = 1; i <= 3; i++) {
      await page.getByText(`Question ${i}?`).waitFor();
      await page.getByLabel("Your answer").fill(`Answer ${i}`);
      if (i === 2) await shot("questions");
      await page.getByRole("button", { name: "Answer" }).click();
    }
    await page.getByText("Answer 3").waitFor();
    assert.equal(await page.getByRole("button", { name: "Ask me a question" }).count(), 0);
    assert.equal(local.length, 3);
    assert.equal(local[0].model, "qwen3:8b");
    assert.match(local[0].messages[0].content, /Globigerina/); // grounded in the text
    assert.equal(local[2].messages.length, 6);
    // 11434 is the default address, tried before the test changes it.
    const expected = [new URL(site).host, "localhost:11434", `localhost:${localPort}`];
    assert.deepEqual([...hosts].filter((x) => !expected.includes(x)), []);
    await page.goto(`${site}#settings`);
    await page.getByLabel("Address").fill("https://example.com");
    await page.getByLabel("Address").press("Tab");
    await page.getByText("Use an http://localhost address.").waitFor();
  }),
  check("Cloudflare mode, through the real Worker code", {}, async ({ page, shot }) => {
    await at(page, "2026-12-30T07:00:00-06:00"); // link-out piece
    await page.goto(site);
    await page.getByLabel("From memory").fill("Spraying was done without asking anyone.");
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByRole("button", { name: "Ask me a question" }).click(); // nothing chosen: goes to settings, sends nothing
    await page.getByLabel("Cloudflare Workers AI").check();
    assert.equal(cloud.length, 0);
    await page.goBack();
    await page.getByRole("button", { name: "Ask me a question" }).click();
    await page.getByText("What did you leave out?").waitFor();
    assert.match(cloud[0].messages[0].content, /You do not have the text/);
    await shot("cloud");
  }),
  check("notes export, import and search", { acceptDownloads: true }, async ({ page, context, shot }) => {
    await at(page, "2027-01-20T07:00:00-06:00");
    for (let d = 10; d < 17; d++) {
      await page.goto(`${site}#2027-01-${d}`);
      await page.waitForFunction((n) => location.hash.endsWith(n) && !document.querySelector("textarea").value, String(d));
      await page.getByLabel("From memory").fill(`Note number ${d}`);
      await page.getByRole("button", { name: "Save" }).click();
    }
    await page.goto(`${site}#notes`);
    await page.getByLabel("Search notes").fill("number 13");
    assert.equal(await page.locator(".past").count(), 1);
    await page.getByLabel("Search notes").fill("");
    await shot("notes");
    await page.goto(`${site}#settings`);
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
    const path = await file.path();
    await page.evaluate(() => localStorage.clear());
    await page.setInputFiles("input[type=file]", path);
    await page.getByText("7 notes added.").waitFor();
    await page.setInputFiles("input[type=file]", path);
    await page.getByText("0 notes added.").waitFor();
    await page.goto(`${site}#notes`);
    assert.equal(await page.locator(".past").count(), 7);
  }),
  check("calendar links point at feeds that exist", {}, async ({ page, shot }) => {
    await page.goto(`${site}#settings`);
    await page.getByLabel("Time").selectOption({ label: "7:00 am Chicago" });
    const href = await page.getByRole("link", { name: "Apple or Outlook" }).getAttribute("href");
    assert.match(href, /^webcal:\/\/ericspencer\.us\/tutor\/calendar\/07\.ics$/);
    assert.ok((await (await fetch(`${site}calendar/07.ics`)).text()).startsWith("BEGIN:VCALENDAR\r\n"));
    await shot("settings");
  }),
  check("offline: today's page and text still open", { serviceWorkers: "allow" }, async ({ page, context }) => {
    // Service workers use the machine's clock, so use the real day here.
    await page.goto(site);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.waitForFunction(() => caches.open("tutor-1").then((c) => c.keys()).then((k) => k.some((r) => r.url.includes("texts/"))));
    const title = await h1(page);
    await context.setOffline(true);
    await page.reload();
    assert.equal(await h1(page), title);
  }),
  check("bad links, private browsing, dark, desktop", { viewport: { width: 1280, height: 800 }, colorScheme: "dark" }, async ({ page, shot }) => {
    await at(page, "2026-12-26T07:00:00-06:00");
    for (const bad of ["#2026-02-31", "#1999-01-01", "#nope/read", "#2099-01-01"]) {
      await page.goto("about:blank"); await page.goto(site + bad);
      await page.locator("h1").waitFor();
    }
    await page.goto("about:blank"); await page.goto(site);
    await shot("desktop-dark");
    await page.evaluate(() => { Storage.prototype.setItem = () => { throw new Error("denied"); }; });
    await page.getByLabel("From memory").fill("kept in memory only");
    await page.getByText("This browser is not keeping notes.").waitFor();
    await page.getByRole("button", { name: "Save" }).click();
    await page.locator(".note", { hasText: "kept in memory only" }).waitFor();
  }),
]);
console.log(done.join("\n"));
await browser.close();
for (const s of [cloudServer, localServer, siteServer]) { s.closeAllConnections(); s.close(); }
