// Gemini proxy for the Terlipupkin page. The API key never leaves the server.
// Request: POST { code, action: "models" | "generate", model?, prompt? }
import postgres from "npm:postgres@3.4.5";

const API = "https://generativelanguage.googleapis.com/v1beta/";
const ORIGINS = ["https://zrbalex-lgtm.github.io"];
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false, idle_timeout: 20 });

const DENY: Record<string, [number, string]> = {
  unset: [503, "В Supabase ещё не заполнены ключ Gemini и домашний пароль."],
  locked: [423, "Слишком много неверных попыток. Подождите 10 минут."],
  bad: [403, "Пароль не подошёл."],
};

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  const allowed = ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const headers = {
    "Access-Control-Allow-Origin": allowed ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Allow-Methods": "POST",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  // "reason" marks errors raised here, as opposed to errors passed through from Gemini
  const fail = (status: number, reason: string, message: string) => reply(status, { error: { reason, message } });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return fail(405, "request", "POST only");

  try {
    const raw = await req.text();
    if (raw.length > 60000) return fail(413, "request", "Слишком длинный запрос.");
    let q;
    try { q = JSON.parse(raw); } catch { return fail(400, "request", "Bad JSON"); }
    if (!q || typeof q.code !== "string") return fail(400, "request", "Bad request");

    const [{ state }] = await sql`select terlipupkin.check_code(${q.code}) as state`;
    if (state !== "ok") return fail(DENY[state][0], state, DENY[state][1]);
    const [{ key }] = await sql`select btrim(gemini_key) as key from terlipupkin.settings where id = 1`;

    let path: string, body: string | undefined;
    if (q.action === "models") {
      path = "models?pageSize=1000";
    } else if (q.action === "generate" && typeof q.prompt === "string" && /^gemini-[a-z0-9.-]+$/.test(q.model)) {
      path = `models/${q.model}:generateContent`;
      body = JSON.stringify({
        contents: [{ role: "user", parts: [{ text: q.prompt }] }],
        generationConfig: { responseMimeType: "application/json" },
      });
    } else return fail(400, "request", "Bad request");

    const r = await fetch(API + path, {
      method: body ? "POST" : "GET",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(55000),
    });
    return new Response(await r.text(), { status: r.status, headers });
  } catch (e) {
    console.error((e as Error).name, (e as Error).message);
    return fail(502, "proxy", "Не удалось связаться с Gemini. Попробуйте ещё раз.");
  }
});
