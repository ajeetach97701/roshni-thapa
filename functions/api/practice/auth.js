import { createSessionCookie, clearSessionCookie, isAuthed, timingSafeEqual, jsonResponse } from "../../_lib/session.js";

// POST { password } -> sets an HttpOnly session cookie on success.
export async function onRequestPost({ request, env }) {
  if (!env.PRACTICE_PASSWORD) {
    return jsonResponse({ error: "Practice password is not configured on the server." }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Invalid request." }, 400);
  }

  const password = typeof body.password === "string" ? body.password : "";
  if (!password || !timingSafeEqual(password, env.PRACTICE_PASSWORD)) {
    return jsonResponse({ error: "Incorrect password." }, 401);
  }

  const cookie = await createSessionCookie(env.PRACTICE_PASSWORD);
  return jsonResponse({ ok: true }, 200, { "Set-Cookie": cookie });
}

// GET -> tells the frontend whether the current visitor already has a valid session.
export async function onRequestGet({ request, env }) {
  const authed = await isAuthed(request, env.PRACTICE_PASSWORD || "");
  return jsonResponse({ authenticated: authed });
}

// DELETE -> logs out.
export async function onRequestDelete() {
  return jsonResponse({ ok: true }, 200, { "Set-Cookie": clearSessionCookie() });
}
