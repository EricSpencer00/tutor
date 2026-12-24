// Asks a question about a reader's note, on Workers AI.
// Keeps nothing: no storage, no logs. The browser holds the conversation.
import library from "../site/library.json" with { type: "json" };
import { answerText, buildMessages, LIMITS, paragraphs } from "../site/src/tutor.js";

const MAX_BODY = 24_000;
const pieces = new Map(library.pieces.map((p) => [p.id, p]));

const text = (s, max) => typeof s === "string" && s.trim().length > 0 && s.length <= max;

function readable(body) {
  if (!pieces.has(body?.id) || !text(body.note, LIMITS.note)) return false;
  const chat = body.chat ?? [];
  // Question, answer, question, answer: at most the turns the page allows.
  return Array.isArray(chat) && chat.length <= 2 * LIMITS.turns && chat.length % 2 === 0 &&
    chat.every((t, i) => t?.role === (i % 2 ? "user" : "assistant") && text(t.text, LIMITS.reply));
}

async function passages(id, env) {
  const r = await fetch(new URL(`texts/${id}.html`, env.SITE_URL), { cf: { cacheTtl: 86400, cacheEverything: true } });
  return r.ok ? paragraphs(await r.text()) : [];
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("origin");
    const allowed = env.ALLOWED_ORIGINS.split(",").includes(origin);
    const headers = {
      "cache-control": "no-store", vary: "origin",
      ...(allowed && {
        "access-control-allow-origin": origin, "access-control-allow-methods": "POST",
        "access-control-allow-headers": "content-type", "access-control-max-age": "86400",
      }),
    };
    const fail = (status, error) => Response.json({ error }, { status, headers });

    if (!allowed) return fail(403, "origin");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "POST") return fail(405, "method");

    const { success } = await env.LIMIT.limit({ key: request.headers.get("cf-connecting-ip") || "unknown" });
    if (!success) return fail(429, "rate");

    let body;
    try {
      const raw = await request.text();
      if (raw.length > MAX_BODY) return fail(413, "size");
      body = JSON.parse(raw);
    } catch {
      return fail(400, "json");
    }
    if (!readable(body)) return fail(400, "input");

    try {
      const paras = await passages(body.id, env).catch(() => []);
      const messages = buildMessages(pieces.get(body.id), paras, body.note, body.chat ?? []);
      const question = answerText(await env.AI.run(env.MODEL, { messages, max_completion_tokens: 800, temperature: 0.4 }));
      return question ? Response.json({ question }, { headers }) : fail(502, "empty");
    } catch {
      return fail(502, "model");
    }
  },
};
