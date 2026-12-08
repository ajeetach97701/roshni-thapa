(() => {
  const gateForm = document.getElementById("practice-gate");
  const gateError = document.getElementById("practice-error");
  const appEl = document.getElementById("practice-app");
  const topicInput = document.getElementById("practice-topic");
  const startBtn = document.getElementById("practice-start");
  const stopBtn = document.getElementById("practice-stop");
  const statusDot = document.getElementById("practice-status-dot");
  const statusText = document.getElementById("practice-status-text");
  const timerEl = document.getElementById("practice-timer");
  const transcriptEl = document.getElementById("practice-transcript");
  const historyList = document.getElementById("practice-history-list");
  const refreshBtn = document.getElementById("practice-refresh");

  if (!gateForm || !appEl) return;

  const MAX_SESSION_MS = 20 * 60 * 1000; // auto-stop safety cap

  /** @type {null | {
   *   pc: RTCPeerConnection, dc: RTCDataChannel, mic: MediaStream, audioEl: HTMLAudioElement,
   *   startedAt: Date, topic: string, transcript: Array<{role:string,text:string,ts:string}>,
   *   pendingAssistant: string, timerHandle: number, autoStopHandle: number
   * }} */
  let session = null;

  // ---------- gate ----------

  async function checkAuth() {
    try {
      const res = await fetch("/api/practice/auth");
      const data = await res.json();
      if (data.authenticated) showApp();
    } catch {
      // ignore — show gate by default
    }
  }

  function showApp() {
    gateForm.hidden = true;
    appEl.hidden = false;
    loadHistory();
  }

  gateForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    gateError.hidden = true;
    const password = document.getElementById("practice-password").value;
    try {
      const res = await fetch("/api/practice/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Incorrect password.");
      showApp();
    } catch (err) {
      gateError.textContent = err.message || "Something went wrong.";
      gateError.hidden = false;
    }
  });

  // ---------- status / timer ----------

  function setStatus(kind, label) {
    statusDot.className = "practice-status-dot" + (kind ? ` is-${kind}` : "");
    statusText.textContent = label;
  }

  function startTimer() {
    const tick = () => {
      if (!session) return;
      const elapsed = Date.now() - session.startedAt.getTime();
      const mins = String(Math.floor(elapsed / 60000)).padStart(2, "0");
      const secs = String(Math.floor((elapsed % 60000) / 1000)).padStart(2, "0");
      timerEl.textContent = `${mins}:${secs}`;
    };
    tick();
    return window.setInterval(tick, 1000);
  }

  // ---------- transcript UI ----------

  function addLine(role, text) {
    const div = document.createElement("div");
    div.className = `practice-line practice-line-${role}`;
    const label = document.createElement("b");
    label.textContent = role === "user" ? "You" : "Anna";
    div.appendChild(label);
    div.appendChild(document.createTextNode(text));
    transcriptEl.appendChild(div);
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
    return div;
  }

  function clearTranscriptUI() {
    transcriptEl.textContent = "";
  }

  // ---------- realtime session ----------

  async function startSession() {
    startBtn.disabled = true;
    setStatus("connecting", "Connecting…");
    clearTranscriptUI();

    let ephemeralKey;
    try {
      const topic = topicInput.value.trim();
      const tokenRes = await fetch("/api/practice/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic }),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok) throw new Error(tokenData.error || "Could not start a practice session.");
      ephemeralKey = tokenData.value;
    } catch (err) {
      setStatus("error", err.message || "Could not start a practice session.");
      startBtn.disabled = false;
      return;
    }

    let mic;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setStatus("error", "Microphone access was blocked. Allow it and try again.");
      startBtn.disabled = false;
      return;
    }

    const pc = new RTCPeerConnection();
    const audioEl = document.createElement("audio");
    audioEl.autoplay = true;
    pc.ontrack = (e) => {
      audioEl.srcObject = e.streams[0];
    };
    mic.getTracks().forEach((track) => pc.addTrack(track, mic));

    const dc = pc.createDataChannel("oai-events");

    session = {
      pc,
      dc,
      mic,
      audioEl,
      startedAt: new Date(),
      topic: topicInput.value.trim(),
      transcript: [],
      pendingAssistant: "",
      timerHandle: 0,
      autoStopHandle: 0,
    };

    dc.addEventListener("open", () => setStatus("listening", "Listening…"));
    dc.addEventListener("message", (e) => handleRealtimeEvent(e));

    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const sdpRes = await fetch("https://api.openai.com/v1/realtime/calls", {
        method: "POST",
        body: offer.sdp,
        headers: {
          Authorization: `Bearer ${ephemeralKey}`,
          "Content-Type": "application/sdp",
        },
      });
      if (!sdpRes.ok) throw new Error("Could not connect to the voice model.");
      const answerSdp = await sdpRes.text();
      await pc.setRemoteDescription({ type: "answer", sdp: answerSdp });
    } catch (err) {
      setStatus("error", err.message || "Connection failed.");
      teardownSession();
      startBtn.disabled = false;
      return;
    }

    session.timerHandle = startTimer();
    session.autoStopHandle = window.setTimeout(() => {
      setStatus("listening", "Time limit reached — ending session…");
      stopSession();
    }, MAX_SESSION_MS);

    startBtn.hidden = true;
    stopBtn.hidden = false;
    topicInput.disabled = true;
  }

  function handleRealtimeEvent(e) {
    if (!session) return;
    let evt;
    try {
      evt = JSON.parse(e.data);
    } catch {
      return;
    }

    switch (evt.type) {
      case "input_audio_buffer.speech_started":
        setStatus("listening", "Listening…");
        break;
      case "response.output_audio_transcript.delta":
        setStatus("speaking", "Anna is speaking…");
        break;
      case "response.output_audio_transcript.done":
        if (evt.transcript) {
          addLine("assistant", evt.transcript);
          session.transcript.push({ role: "assistant", text: evt.transcript, ts: new Date().toISOString() });
        }
        setStatus("listening", "Listening…");
        break;
      case "conversation.item.input_audio_transcription.completed":
        if (evt.transcript) {
          addLine("user", evt.transcript);
          session.transcript.push({ role: "user", text: evt.transcript, ts: new Date().toISOString() });
        }
        break;
      default:
        break;
    }
  }

  async function stopSession() {
    if (!session) return;
    const finished = session;
    session = null;

    stopBtn.disabled = true;
    window.clearInterval(finished.timerHandle);
    window.clearTimeout(finished.autoStopHandle);

    teardown(finished);

    const durationSeconds = Math.round((Date.now() - finished.startedAt.getTime()) / 1000);
    setStatus(null, "Ended");

    try {
      await fetch("/api/practice/logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startedAt: finished.startedAt.toISOString(),
          endedAt: new Date().toISOString(),
          durationSeconds,
          topic: finished.topic,
          transcript: finished.transcript,
        }),
      });
    } catch {
      // best effort — don't block the UI on logging failures
    }

    startBtn.hidden = false;
    startBtn.disabled = false;
    stopBtn.hidden = true;
    stopBtn.disabled = false;
    topicInput.disabled = false;
    loadHistory();
  }

  function teardownSession() {
    if (!session) return;
    teardown(session);
    session = null;
  }

  function teardown(s) {
    try {
      s.mic.getTracks().forEach((t) => t.stop());
    } catch {}
    try {
      s.dc.close();
    } catch {}
    try {
      s.pc.close();
    } catch {}
    s.audioEl.srcObject = null;
  }

  startBtn?.addEventListener("click", startSession);
  stopBtn?.addEventListener("click", stopSession);

  window.addEventListener("beforeunload", () => {
    if (session) {
      const durationSeconds = Math.round((Date.now() - session.startedAt.getTime()) / 1000);
      const payload = JSON.stringify({
        startedAt: session.startedAt.toISOString(),
        endedAt: new Date().toISOString(),
        durationSeconds,
        topic: session.topic,
        transcript: session.transcript,
      });
      navigator.sendBeacon?.("/api/practice/logs", new Blob([payload], { type: "application/json" }));
    }
  });

  // ---------- history ----------

  function formatDuration(totalSeconds) {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}m ${String(secs).padStart(2, "0")}s`;
  }

  function formatDate(iso) {
    try {
      return new Date(iso).toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
    } catch {
      return iso;
    }
  }

  async function loadHistory() {
    try {
      const res = await fetch("/api/practice/logs");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not load history.");
      renderHistory(data.sessions || []);
    } catch (err) {
      historyList.innerHTML = `<p class="practice-empty">${escapeHtml(err.message || "Could not load history.")}</p>`;
    }
  }

  function renderHistory(sessions) {
    if (sessions.length === 0) {
      historyList.innerHTML = '<p class="practice-empty">No sessions logged yet.</p>';
      return;
    }
    historyList.innerHTML = "";
    sessions.forEach((s) => {
      const details = document.createElement("details");
      details.className = "practice-session";
      const summary = document.createElement("summary");
      summary.innerHTML = `${escapeHtml(s.topic) || "Free conversation"}<p class="practice-session-meta">${formatDate(
        s.startedAt
      )} · ${formatDuration(s.durationSeconds)} · ${s.transcript.length} turns</p>`;
      details.appendChild(summary);

      const body = document.createElement("div");
      body.className = "practice-session-transcript";
      s.transcript.forEach((turn) => {
        const p = document.createElement("p");
        p.innerHTML = `<b>${turn.role === "user" ? "You" : "Anna"}:</b> ${escapeHtml(turn.text)}`;
        body.appendChild(p);
      });
      details.appendChild(body);
      historyList.appendChild(details);
    });
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str || "";
    return div.innerHTML;
  }

  refreshBtn?.addEventListener("click", loadHistory);

  checkAuth();
})();
