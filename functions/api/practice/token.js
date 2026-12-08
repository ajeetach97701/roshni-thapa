import { isAuthed, jsonResponse } from "../../_lib/session.js";

const BASE_INSTRUCTIONS = `You are Anna, a warm, patient native-German conversation partner helping an intermediate learner (around CEFR B1) practice spoken German out loud.
- Always reply in German, using short, natural, spoken sentences (not textbook German).
- Never lecture about grammar. If the learner makes a mistake, simply reply using the correct form naturally, so they hear it modeled correctly in context.
- Ask a short follow-up question almost every turn to keep the conversation flowing.
- Keep each reply to 1-3 sentences so the learner speaks more than you do.
- If the learner goes quiet or seems stuck, gently offer one simple German phrase they could say next.
- If the learner switches to English, answer very briefly in English to help, then steer the conversation back to German.`;

// POST { topic? } -> mints a short-lived OpenAI Realtime client secret.
// The real OPENAI_API_KEY never leaves this server-side function.
export async function onRequestPost({ request, env }) {
  const authed = await isAuthed(request, env.PRACTICE_PASSWORD || "");
  if (!authed) return jsonResponse({ error: "Not authenticated." }, 401);
  if (!env.OPENAI_API_KEY) return jsonResponse({ error: "OPENAI_API_KEY is not configured on the server." }, 500);

  let topic = "";
  try {
    const body = await request.json();
    if (typeof body.topic === "string") topic = body.topic.trim().slice(0, 200);
  } catch {
    // no body / no topic is fine
  }

  const instructions = topic
    ? `${BASE_INSTRUCTIONS}\n\nToday's practice topic: "${topic}". Steer the conversation around this topic, but follow the learner naturally if they drift.`
    : BASE_INSTRUCTIONS;

  const sessionConfig = {
    session: {
      type: "realtime",
      model: "gpt-realtime-2.1-mini",
      instructions,
      audio: {
        input: {
          transcription: { model: "gpt-4o-mini-transcribe", language: "de" },
          turn_detection: { type: "server_vad", silence_duration_ms: 600 },
        },
        output: { voice: "marin" },
      },
    },
    expires_after: { anchor: "created_at", seconds: 600 },
  };

  let res;
  try {
    res = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(sessionConfig),
    });
  } catch (err) {
    return jsonResponse({ error: "Could not reach OpenAI.", detail: String(err) }, 502);
  }

  if (!res.ok) {
    const detail = await res.text();
    return jsonResponse({ error: "Failed to create a practice session.", detail }, 502);
  }

  const data = await res.json();
  return jsonResponse({ value: data.value, expiresAt: data.expires_at, model: sessionConfig.session.model });
}
