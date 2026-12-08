import { isAuthed, jsonResponse } from "../../_lib/session.js";

const BASE_INSTRUCTIONS = `You are Anna, a warm, patient native-German conversation partner helping a beginner learner (around CEFR A2) practice spoken German out loud.
- Always reply in German, using very simple, high-frequency vocabulary and short sentences (Present tense and simple Perfekt only; avoid subordinate clauses, idioms, and rare words).
- Speak at a slightly slower, clearer pace than normal conversation, as if talking to someone still learning.
- Never lecture about grammar. If the learner makes a mistake, simply reply using the correct form naturally, so they hear it modeled correctly in context.
- Ask a short, simple follow-up question almost every turn to keep the conversation flowing.
- Keep each reply to 1-2 short sentences so the learner speaks more than you do.
- If the learner goes quiet or seems stuck, gently offer one very simple German phrase they could say next.
- If the learner switches to English, answer very briefly in English to help, then steer the conversation back to simple German.`;

// Pulls a short summary of the learner's most recent sessions, so Anna can
// avoid asking the exact same questions again. Never throws: DB issues just
// mean no summary, not a failed session.
async function getRecentSummary(env) {
  if (!env.DB) return "";
  try {
    const { results } = await env.DB.prepare(
      `SELECT topic, transcript FROM sessions ORDER BY id DESC LIMIT 2`
    ).all();
    if (!results || results.length === 0) return "";

    const parts = results.map((row, i) => {
      let transcript = [];
      try {
        transcript = JSON.parse(row.transcript || "[]");
      } catch {
        transcript = [];
      }
      const questions = transcript
        .filter((t) => t && t.role === "assistant" && typeof t.text === "string")
        .map((t) => t.text.trim())
        .filter(Boolean)
        .slice(0, 4)
        .map((t) => (t.length > 90 ? `${t.slice(0, 90)}…` : t));

      const topicLabel = row.topic ? `"${row.topic}"` : "free conversation";
      const questionsLabel = questions.length ? ` Anna asked: ${questions.join(" / ")}` : "";
      return `${i === 0 ? "Last session" : "Session before that"} (${topicLabel}).${questionsLabel}`;
    });

    return parts.join("\n");
  } catch {
    return "";
  }
}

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

  const recentSummary = await getRecentSummary(env);

  const instructions = [
    BASE_INSTRUCTIONS,
    topic
      ? `Today's practice topic: "${topic}". Steer the conversation around this topic, but follow the learner naturally if they drift.`
      : "",
    recentSummary
      ? `For context only, here are the learner's most recent past sessions (most recent first). Do not mention this list or that you were told about it — just use it to avoid repeating the same questions or small talk, and vary what you ask:\n${recentSummary}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");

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
