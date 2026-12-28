// Drives the built site through a fortnight of use in Chromium.
//   python3 site/generate.py && node site/e2e.mjs [screenshot-dir]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { extname, join } from "node:path";
const { chromium } = createRequire(import.meta.url)("playwright");

const DIST = new URL("./dist/", import.meta.url).pathname;
const SHOTS = process.argv[2];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ics": "text/calendar", ".webmanifest": "application/manifest+json" };
const listen = (fn) => new Promise((ok) => { const s = createServer(fn).listen(0, "127.0.0.1", () => ok([s, s.address().port])); });

const [siteServer, sitePort] = await listen((req, res) => {
  let path = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/tutor\//, "") || "index.html";
  const file = join(DIST, path);
  if (path.startsWith("/") || !existsSync(file)) { res.writeHead(404); return res.end(); }
  const body = readFileSync(file);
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
    await at(page, "2027-01-01T00:05:00-06:00");
    await page.goto("about:blank"); await page.goto(site);
    assert.notEqual(await h1(page), thu);
    await page.goto(`${site}#2026-12-30`);
    assert.equal(await h1(page), wed);
  }),
  check("read, leave, return to the same place", {}, async ({ page, shot }) => {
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
  }),
  check("the page talks to its own host and nowhere else", {}, async ({ page, hosts }) => {
    await page.goto(`${site}#settings`);
    await page.goto(site);
    assert.equal(await page.locator("textarea, input").count(), 0);
    assert.deepEqual([...hosts], [new URL(site).host]);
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
  check("bad links, dark, desktop", { viewport: { width: 1280, height: 800 }, colorScheme: "dark" }, async ({ page, shot }) => {
    await at(page, "2026-12-26T07:00:00-06:00");
    for (const bad of ["#2026-02-31", "#1999-01-01", "#nope/read", "#2099-01-01"]) {
      await page.goto("about:blank"); await page.goto(site + bad);
      await page.locator("h1").waitFor();
    }
    await page.goto("about:blank"); await page.goto(site);
    await shot("desktop-dark");
  }),
]);
console.log(done.join("\n"));
await browser.close();
siteServer.closeAllConnections();
siteServer.close();
