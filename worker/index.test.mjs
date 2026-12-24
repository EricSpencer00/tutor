import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import worker from "./index.js";
import { answerText, buildMessages, excerpts, paragraphs } from "../site/src/tutor.js";
import { readFileSync } from "node:fs";

const ORIGIN = "https://ericspencer.us";
const real = globalThis.fetch;
let calls, env;
beforeEach(() => {
  calls = [];
  globalThis.fetch = async (url) => new Response(
    /bacon-studies/.test(url) ? readFileSync(new URL("../site/texts/bacon-studies.html", import.meta.url)) : "", { status: /bacon-studies/.test(url) ? 200 : 404 });
  env = {
    SITE_URL: "https://ericspencer.us/tutor/", ALLOWED_ORIGINS: ORIGIN, MODEL: "m",
    LIMIT: { limit: async () => ({ success: true }) },
    AI: { run: async (model, input) => { calls.push({ model, input }); return { choices: [{ message: { content: "Which books are chewed?" } }] }; } },
  };
});
afterEach(() => { globalThis.fetch = real; });
const post = (body, headers = {}) => worker.fetch(new Request("https://w.test/", {
  method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body) }), env);

test("asks a question grounded in the text", async () => {
  const r = await post({ id: "bacon-studies", note: "Some books are to be chewed and digested" });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { question: "Which books are chewed?" });
  assert.equal(r.headers.get("access-control-allow-origin"), ORIGIN);
  assert.match(calls[0].input.messages[0].content, /STUDIES serve for delight/);
});
test("says it lacks the text when there is none", async () => {
  await post({ id: "sutton-bitter-lesson", note: "Compute wins." });
  assert.match(calls[0].input.messages[0].content, /You do not have the text/);
});
test("refuses other origins, before the model runs", async () => {
  const r = await post({ id: "bacon-studies", note: "x" }, { origin: "https://evil.test" });
  assert.equal(r.status, 403);
  assert.equal(r.headers.get("access-control-allow-origin"), null);
  assert.equal(calls.length, 0);
});
test("refuses bad input, before the model runs", async () => {
  const turn = (role, text = "a") => ({ role, text });
  for (const body of ["{", "null", { id: "nope", note: "x" }, { id: "bacon-studies", note: " " },
    { id: "bacon-studies", note: "x".repeat(4001) }, { id: "bacon-studies", note: "x", chat: "y" },
    { id: "bacon-studies", note: "x", chat: [turn("system"), turn("user")] },
    { id: "bacon-studies", note: "x", chat: [turn("assistant")] },
    { id: "bacon-studies", note: "x", chat: Array.from({ length: 8 }, (_, i) => turn(i % 2 ? "user" : "assistant")) }]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body).slice(0, 80));
  }
  assert.equal((await post("x".repeat(24_001))).status, 413);
  assert.equal(calls.length, 0);
});
test("limits rate and reports model failure", async () => {
  env.AI.run = async () => { throw new Error("quota"); };
  assert.equal((await post({ id: "bacon-studies", note: "x" })).status, 502);
  env.LIMIT.limit = async () => ({ success: false });
  assert.equal((await post({ id: "bacon-studies", note: "x" })).status, 429);
});
test("answers preflight", async () => {
  const r = await worker.fetch(new Request("https://w.test/", { method: "OPTIONS", headers: { origin: ORIGIN } }), env);
  assert.equal(r.status, 204);
});
test("reads every model shape and drops hidden reasoning", () => {
  assert.equal(answerText({ response: "<think>hm</think> Why?" }), "Why?");
  assert.equal(answerText({ choices: [{ message: { content: "“Why?”" } }] }), "Why?");
  assert.equal(answerText({ choices: [{ message: { content: null } }] }), "");
});
test("excerpts stay in budget and find the passage the note is about", () => {
  const paras = paragraphs(readFileSync(new URL("../site/texts/emerson-self-reliance.html", import.meta.url), "utf8"));
  const found = excerpts(paras, "A foolish consistency is the hobgoblin of little minds");
  assert.ok(found.join("").length <= 6000);
  assert.ok(found.some((p) => /foolish consistency/.test(p)));
  assert.equal(buildMessages({ title: "t", author: "a" }, paras, "n", [{ role: "assistant", text: "q" }]).length, 3);
});
