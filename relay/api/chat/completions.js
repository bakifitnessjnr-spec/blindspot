// Relay for the Blindspot agent, run by Vercel. It holds the Groq key as an environment
// variable (GROQ_API_KEY), so visitors need no key and the key never reaches the web page.
const SITE = "https://bakifitnessjnr-spec.github.io";
const MODEL = "openai/gpt-oss-120b";
const PASS = ["messages", "tools", "tool_choice", "temperature", "stream", "response_format", "stop"];
const MAX_BODY = 100_000;   // characters
const PER_MINUTE = 20;      // requests per visitor, per server instance
const seen = new Map();

const cors = {
  "Access-Control-Allow-Origin": SITE,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  Vary: "Origin",
};
const refuse = (status, text) =>
  new Response(text, { status, headers: { ...cors, "Content-Type": "text/plain" } });

export const config = { runtime: "edge" };

export default async function handler(request) {
    if (request.headers.get("Origin") !== SITE) return refuse(403, "This relay serves the Blindspot page only.");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/chat/completions")) {
      return refuse(404, "Not found.");
    }
    const who = (request.headers.get("x-forwarded-for") || "?").split(",")[0];
    const now = Date.now();
    const recent = (seen.get(who) || []).filter((t) => now - t < 60_000);
    if (recent.length >= PER_MINUTE) return refuse(429, "Too many requests. Wait a minute and try again.");
    if (seen.size > 5000) seen.clear();
    seen.set(who, [...recent, now]);

    const raw = await request.text();
    if (raw.length > MAX_BODY) return refuse(413, "That message is too long. Start a new chat.");
    let input;
    try { input = JSON.parse(raw); } catch { return refuse(400, "Bad request."); }
    if (!Array.isArray(input?.messages)) return refuse(400, "Bad request.");

    const body = { model: MODEL, max_completion_tokens: 2048 };
    for (const key of PASS) if (input[key] !== undefined) body[key] = input[key];

    const reply = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
      body: JSON.stringify(body),
    });
    if (reply.status === 429) return refuse(429, "The free demo allowance is used up for now. Try again later.");
    if (!reply.ok) return refuse(502, "The AI provider could not answer. Try again shortly.");
    return new Response(reply.body, {
      status: 200,
      headers: { ...cors, "Content-Type": reply.headers.get("Content-Type") || "application/json" },
    });
}
