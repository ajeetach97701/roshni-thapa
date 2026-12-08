import { isAuthed, jsonResponse } from "../../_lib/session.js";

// POST -> store a finished practice session's transcript in D1.
export async function onRequestPost({ request, env }) {
  const authed = await isAuthed(request, env.PRACTICE_PASSWORD || "");
  if (!authed) return jsonResponse({ error: "Not authenticated." }, 401);
  if (!env.DB) return jsonResponse({ error: "Database is not configured on the server." }, 500);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid request." }, 400);
  }

  const now = new Date().toISOString();
  const startedAt = typeof body.startedAt === "string" ? body.startedAt : now;
  const endedAt = typeof body.endedAt === "string" ? body.endedAt : now;
  const durationSeconds = Number.isFinite(body.durationSeconds) ? Math.max(0, Math.round(body.durationSeconds)) : 0;
  const topic = typeof body.topic === "string" ? body.topic.slice(0, 200) : "";
  const transcript = Array.isArray(body.transcript) ? body.transcript.slice(0, 500) : [];

  if (transcript.length === 0 && durationSeconds < 3) {
    // Nothing worth logging (e.g. the call never really connected).
    return jsonResponse({ ok: true, skipped: true });
  }

  await env.DB.prepare(
    `INSERT INTO sessions (started_at, ended_at, duration_seconds, topic, transcript) VALUES (?, ?, ?, ?, ?)`
  )
    .bind(startedAt, endedAt, durationSeconds, topic, JSON.stringify(transcript))
    .run();

  return jsonResponse({ ok: true });
}

// GET -> list recent practice sessions (newest first), for review from any device.
export async function onRequestGet({ request, env }) {
  const authed = await isAuthed(request, env.PRACTICE_PASSWORD || "");
  if (!authed) return jsonResponse({ error: "Not authenticated." }, 401);
  if (!env.DB) return jsonResponse({ error: "Database is not configured on the server." }, 500);

  const { results } = await env.DB.prepare(
    `SELECT id, started_at, ended_at, duration_seconds, topic, transcript FROM sessions ORDER BY id DESC LIMIT 50`
  ).all();

  const sessions = (results || []).map((row) => ({
    id: row.id,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    durationSeconds: row.duration_seconds,
    topic: row.topic,
    transcript: safeParse(row.transcript),
  }));

  return jsonResponse({ sessions });
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return [];
  }
}
