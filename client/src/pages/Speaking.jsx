import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Mic, Square, Pause, Play, RotateCcw, Send, Sparkles } from 'lucide-react';
import { api, fmtDuration, useSession } from '../api.jsx';
import { Alert, InlineError, Transcript, useToast, Modal } from '../components.jsx';
import { useT } from '../i18n.jsx';
import {
  createTranscriptState, applyDeepgramPayload, transcriptText, settleTranscript, resetTranscriptStream,
  startPcmCapture,
} from '../speech-stream.js';


const newRef = () => `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

// STT diagnostics: lifecycle events and lengths/counts only — never spoken
// content, credentials, or tokens. Failures must be visible, not swallowed.
// The session id correlates every line of one page load in the console.
const STT_SESSION = Math.random().toString(36).slice(2, 10);
function sttLog(event, detail) { console.info(`[speaking-stt] (${STT_SESSION}) ${event}`, detail ?? ''); }
function sttWarn(event, detail) { console.warn(`[speaking-stt] (${STT_SESSION}) ${event}`, detail ?? ''); }

export default function Speaking() {
  const { session } = useSession();
  const toast = useToast();
  const t = useT();
  const navigate = useNavigate();
  const [config, setConfig] = useState(null);
  const [err, setErr] = useState(null);
  const [perm, setPerm] = useState('idle');
  const [state, setState] = useState('idle');
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState(Array(22).fill(4));
  const [transcript, setTranscript] = useState('');
  // Mirrors transcriptStateRef.interim so the UI can render provisional
  // (muted/italic) interim words distinctly from finalized text.
  const [interim, setInterim] = useState('');
  const [editing, setEditing] = useState(false);
  const [findings, setFindings] = useState([]);
  const [grammar, setGrammar] = useState({ state: 'idle', message: '' });
  const [draftId, setDraftId] = useState(null);
  const [taskId, setTaskId] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [speech, setSpeech] = useState({ state: 'idle', message: '' });

  const mediaRef = useRef(null);
  const chunksRef = useRef([]);
  // The last finished take plus its upload state, so Send can guarantee
  // the audio reaches the server before the transcript is submitted.
  const pendingAudioRef = useRef(null);
  const recRef = useRef(null);
  const timerRef = useRef(null);
  const audioContextRef = useRef(null);
  const analyserRef = useRef(null);
  const rafRef = useRef(null);
  // speechRef owns the live Deepgram streaming session so restarts and React
  // re-renders cannot lose text or fight each other. `wantSocket` is the
  // single source of truth for "we still intend to be connected" — pause,
  // stop, finalize and unmount all clear it so the reconnect logic in
  // onclose never resurrects a socket the user meant to end.
  const speechRef = useRef({
    ws: null,
    active: false,
    wantSocket: false,
    fatal: false,
    format: undefined,
    reconnectAttempts: 0,
    reconnectTimer: null,
  });
  // Finalized + interim transcript segments (see speech-stream.js for the
  // Deepgram interim/final rules). Refs, not state, so socket callbacks
  // never read stale closures.
  const transcriptStateRef = useRef(createTranscriptState());
  const pcmRef = useRef(null);
  const stoppingRef = useRef(false);
  const clientRef = useRef(newRef());
  const speechAudioQueue = useRef([]);
  const queuedBytesRef = useRef(0);

  useEffect(() => {
    api('/speaking/config').then(setConfig).catch(setErr);
    return () => {
      stopEverything(true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (config?.tasks?.length && !taskId) { setTaskId(String(config.tasks[0].id)); }
  }, [config]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let mounted = true;
    setSpeech({ state: 'idle', message: '' });
    return () => { mounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function stopEverything(silent) {
    clearInterval(timerRef.current);
    cancelAnimationFrame(rafRef.current);
    try { recRef.current?.state !== 'inactive' && recRef.current?.stop(); } catch (e) { sttWarn('handled error', e?.message || e); }
    mediaRef.current?.getTracks().forEach((t) => t.stop());
    audioContextRef.current?.close().catch(() => {});
    audioContextRef.current = null;
    speechRef.current.active = false;
    speechRef.current.wantSocket = false;
    clearTimeout(speechRef.current.reconnectTimer);
    try { pcmRef.current?.stop(); } catch (e) { sttWarn('handled error', e?.message || e); }
    pcmRef.current = null;
    try { speechRef.current.ws?.close(); } catch (e) { sttWarn('handled error', e?.message || e); }
    speechRef.current.ws = null;
    speechAudioQueue.current = [];
    queuedBytesRef.current = 0;
    if (!silent) setLevels(Array(22).fill(4));
  }

  async function ensureMic() {
    if (mediaRef.current) return mediaRef.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      setPerm('unsupported');
      throw new Error(t('speaking.micUnsupported'));
    }
    setPerm('requesting');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      sttWarn('microphone request failed', { name: e.name, secureContext: window.isSecureContext });
      setPerm(e.name === 'NotAllowedError' ? 'denied' : e.name === 'NotFoundError' ? 'missing' : 'error');
      throw new Error(e.name === 'NotAllowedError' ? t('speaking.micDenied') : t('speaking.micMissing'));
    }
    mediaRef.current = stream;
    setPerm('granted');
    sttLog('microphone granted', { secureContext: window.isSecureContext, sampleTracks: stream.getAudioTracks?.().length ?? 0 });
    try {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioContextCtor) {
        const ctx = new AudioContextCtor();
        audioContextRef.current = ctx;
        ctx.resume().catch(() => {});
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        src.connect(analyser);
        analyserRef.current = analyser;
      }
    } catch {
      analyserRef.current = null;
    }
    return stream;
  }

  function drawLevels() {
    const analyser = analyserRef.current;
    if (!analyser) return;
    const data = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteFrequencyData(data);
    setLevels((prev) => prev.map((_, i) => 4 + (data[i % data.length] / 255) * 40));
    rafRef.current = requestAnimationFrame(drawLevels);
  }









  // Audio is sent immediately when the socket is open and queued (bounded)
  // while connecting/reconnecting, so no opening speech is lost to the
  // handshake. The server buffers again until Deepgram itself is ready.
  function queueSpeechAudio(data) {
    const ws = speechRef.current.ws;
    if (ws?.readyState === WebSocket.OPEN) {
      try { ws.send(data); return; } catch { /* fall through to queue */ }
    }
    const size = data.byteLength ?? data.size ?? 0;
    speechAudioQueue.current.push(data);
    queuedBytesRef.current += size;
    while (speechAudioQueue.current.length > 600 || queuedBytesRef.current > 4 * 1024 * 1024) {
      const dropped = speechAudioQueue.current.shift();
      queuedBytesRef.current -= dropped.byteLength ?? dropped.size ?? 0;
    }
  }

  function flushSpeechQueue(ws) {
    while (speechAudioQueue.current.length && ws.readyState === WebSocket.OPEN) {
      const data = speechAudioQueue.current.shift();
      queuedBytesRef.current -= data.byteLength ?? data.size ?? 0;
      try { ws.send(data); } catch { speechAudioQueue.current.unshift(data); break; }
    }
  }

  function startSpeechSocket() {
    if (!config?.speech?.streaming || speechRef.current.fatal) return;
    clearTimeout(speechRef.current.reconnectTimer);
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const params = new URLSearchParams({ language: config.speech.language || 'en-US' });
    if (speechRef.current.format === 'pcm16') params.set('format', 'pcm16');
    const ws = new WebSocket(`${proto}://${location.host}/ws/speech?${params}`);
    // New Deepgram stream epoch: timestamps restart at 0, so stale dedupe
    // keys from a previous socket must not suppress new segments.
    resetTranscriptStream(transcriptStateRef.current);
    speechRef.current.ws = ws;
    speechRef.current.active = true;
    speechRef.current.wantSocket = true;
    ws.binaryType = 'arraybuffer';
    setSpeech({ state: 'connecting', message: t('speaking.connecting') });

    ws.onopen = () => {
      if (speechRef.current.ws !== ws) return;
      speechRef.current.reconnectAttempts = 0;
      flushSpeechQueue(ws);
      // Browser↔server socket is up, but Deepgram readiness is only proven
      // by the server's 'ready' message — stay in 'connecting' until then
      // so the UI never claims live transcription prematurely.
      sttLog('speech socket open (awaiting provider ready)', { format: speechRef.current.format || 'container', queued: speechAudioQueue.current.length });
    };
    ws.onerror = () => {
      // onclose drives the reconnect; just make sure the socket dies.
      try { ws.close(); } catch (e) { sttWarn('handled error', e?.message || e); }
    };
    ws.onclose = () => {
      if (speechRef.current.ws !== ws) return;
      speechRef.current.ws = null;
      if (!speechRef.current.wantSocket) {
        speechRef.current.active = false;
        return;
      }
      // Unexpected drop while recording: reconnect with backoff. Audio
      // captured meanwhile stays queued and is flushed on reconnect;
      // already-finalized transcript segments are kept untouched.
      speechRef.current.reconnectAttempts += 1;
      const attempts = speechRef.current.reconnectAttempts;
      sttWarn('speech socket closed unexpectedly; will reconnect', { attempt: attempts });
      if (attempts > 5) {
        speechRef.current.active = false;
        speechRef.current.wantSocket = false;
        setSpeech({ state: 'error', message: t('speaking.connectionError') });
        return;
      }
      setSpeech({ state: 'connecting', message: t('speaking.connecting') });
      const delay = Math.min(1000 * 2 ** (attempts - 1), 8000);
      speechRef.current.reconnectTimer = setTimeout(() => {
        if (speechRef.current.wantSocket) startSpeechSocket();
      }, delay);
    };
    ws.onmessage = (ev) => {
      if (speechRef.current.ws !== ws) return;
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'ready') {
          speechRef.current.reconnectAttempts = 0;
          setSpeech({ state: 'listening', message: t('speaking.liveOn') });
          sttLog('deepgram upstream ready');
          return;
        }
        if (msg.type === 'deepgram') {
          if (applyDeepgramPayload(transcriptStateRef.current, msg.payload)) {
            syncTranscriptDisplay();
            const p = msg.payload;
            sttLog(p.is_final ? 'final segment received' : 'interim received', {
              chars: p.channel?.alternatives?.[0]?.transcript?.length ?? 0,
              speechFinal: !!p.speech_final,
            });
          }
          return;
        }
        if (msg.type === 'upstream_closed') {
          // Server lost its Deepgram upstream; close so onclose reconnects.
          try { ws.close(); } catch (e) { sttWarn('handled error', e?.message || e); }
          return;
        }
        if (msg.type === 'error') {
          if (msg.code === 'speech_not_configured') {
            speechRef.current.fatal = true;
            speechRef.current.wantSocket = false;
            speechRef.current.active = false;
            setSpeech({ state: 'error', message: msg.message || t('speaking.connectionError') });
            try { ws.close(); } catch (e) { sttWarn('handled error', e?.message || e); }
          }
          // Provider errors: the server closes the socket right after this
          // message, and onclose handles reconnection. No toast spam.
        }
      } catch (e) { sttWarn('handled error', e?.message || e); }
    };
  }

  async function startPcm() {
    if (!mediaRef.current) return false;
    try {
      const handle = await startPcmCapture(mediaRef.current, { onSamples: (buffer) => queueSpeechAudio(buffer) });
      if (!handle) return false;
      pcmRef.current = handle;
      return true;
    } catch {
      return false;
    }
  }

  function stopPcm() {
    const handle = pcmRef.current;
    pcmRef.current = null;
    try { handle?.flush(); } catch (e) { sttWarn('handled error', e?.message || e); }
    try { handle?.stop(); } catch (e) { sttWarn('handled error', e?.message || e); }
  }

  // If PCM capture could not start after the socket was opened as pcm16,
  // reopen it in container mode before any PCM bytes were sent.
  async function startPcmOrFallback() {
    if (!config?.speech?.streaming) return;
    const ok = await startPcm();
    if (ok) { sttLog('audio_capture_started', { sampleRate: pcmRef.current?.sampleRate }); return; }
    sttWarn('pcm capture unavailable; using container fallback', { format: speechRef.current.format || 'container' });
    if (speechRef.current.format !== 'pcm16') return;
    speechRef.current.format = undefined;
    const old = speechRef.current.ws;
    speechRef.current.ws = null;
    try { old?.close(); } catch (e) { sttWarn('handled error', e?.message || e); }
    startSpeechSocket();
  }

  async function finalizeSpeechSocket() {
    const ws = speechRef.current.ws;
    speechRef.current.wantSocket = false;
    clearTimeout(speechRef.current.reconnectTimer);
    if (!ws) return;
    await new Promise((resolve) => {
      let settled = false;
      let sent = false;
      let quietTimer = null;
      let hardTimer = null;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(quietTimer);
        clearTimeout(hardTimer);
        try { ws.removeEventListener('open', onOpen); } catch (e) { sttWarn('handled error', e?.message || e); }
        try { ws.removeEventListener('message', onMessage); } catch (e) { sttWarn('handled error', e?.message || e); }
        try { ws.removeEventListener('error', done); } catch (e) { sttWarn('handled error', e?.message || e); }
        try { ws.removeEventListener('close', done); } catch (e) { sttWarn('handled error', e?.message || e); }
        resolve();
      };
      // After Finalize, Deepgram flushes every pending segment. Closing on
      // the first final would drop the rest, so finish on its explicit
      // completion signal, or after a short quiet gap following the last
      // segment (bounded by the hard timeout).
      const armQuiet = (ms) => {
        clearTimeout(quietTimer);
        quietTimer = setTimeout(done, ms);
      };
      const onMessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type !== 'deepgram') return;
          const payload = message.payload;
          if (payload?.from_finalize) done();
          else if (payload?.speech_final) armQuiet(250);
          else if (payload?.is_final) armQuiet(700);
        } catch (e) { sttWarn('handled error', e?.message || e); }
      };
      const onOpen = () => sendFinalize();
      const sendFinalize = () => {
        if (sent || settled) return;
        sent = true;
        flushSpeechQueue(ws);
        sttLog('finalize sent to provider; awaiting outstanding results');
        armQuiet(1200);
        try { ws.send(JSON.stringify({ type: 'finalize' })); } catch { done(); }
      };
      hardTimer = setTimeout(done, 3000);
      ws.addEventListener('open', onOpen);
      ws.addEventListener('message', onMessage);
      ws.addEventListener('error', done);
      ws.addEventListener('close', done);
      if (ws.readyState === WebSocket.OPEN) sendFinalize();
      else if (ws.readyState !== WebSocket.CONNECTING) done();
    });
    speechRef.current.active = false;
    if (speechRef.current.ws === ws) speechRef.current.ws = null;
    try { ws.close(); } catch (e) { sttWarn('handled error', e?.message || e); }
  }

  async function start() {
    setErr(null);
    setState('preparing');
    setSpeech({ state: 'loading', message: t('speaking.preparing') });
    try {
      const stream = await ensureMic();
      if (typeof MediaRecorder === 'undefined') {
        setPerm('unsupported');
        throw new Error(t('speaking.micUnsupported'));
      }
      if (!draftId) {
        const draft = await api('/speaking/drafts', { method: 'POST', body: { clientRef: clientRef.current, taskId: taskId || undefined } });
        setDraftId(draft.id);
      }
      // Seed the segment state with whatever is already displayed (e.g.
      // recording again after a stop) so new speech appends instead of
      // replacing it. Interim is promoted to final by settleTranscript()
      // at stop/pause boundaries, so this never duplicates segments.
      sttLog('session_created', { clientRef: clientRef.current, streaming: !!config?.speech?.streaming, provider: config?.speech?.provider || 'unknown' });
      transcriptStateRef.current = createTranscriptState(transcript.trim() ? transcript : currentTranscript());
      stoppingRef.current = false;
      speechRef.current.fatal = false;
      speechRef.current.reconnectAttempts = 0;
      speechRef.current.format = (window.AudioContext || window.webkitAudioContext) ? 'pcm16' : undefined;
      chunksRef.current = [];
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']
        .find((type) => MediaRecorder.isTypeSupported?.(type));
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      rec.ondataavailable = (e) => {
        if (!e.data?.size) return;
        // MediaRecorder owns the saved recording file. When PCM capture is
        // running it also owns the Deepgram stream; otherwise (no WebAudio)
        // its chunks are streamed as the container-format fallback.
        chunksRef.current.push(e.data);
        if (!pcmRef.current && config?.speech?.streaming) queueSpeechAudio(e.data);
      };
      // Open the socket and start PCM capture BEFORE the recorder starts,
      // so the first words are never missed behind a handshake.
      if (config?.speech?.streaming) {
        startSpeechSocket();
        await startPcmOrFallback();
      }
      rec.start(1000);
      recRef.current = rec;
      setState('recording');
      setSeconds(0);
      timerRef.current = setInterval(() => setSeconds((s) => {
        if (s + 1 >= (config?.limits?.maxRecordingSeconds || 600)) { stop(); return s; }
        return s + 1;
      }), 1000);
      drawLevels();
      if (!config?.speech?.streaming) {
        // Honest state: audio records, but there is no live transcription
        // provider — say so instead of implying text is on its way.
        setSpeech({ state: 'idle', message: config?.speech?.message || '' });
      }
    } catch (e) {
      // The thrown message is friendlier than a raw DOMException.
      if (!perm || perm === 'idle') setPerm('error');
      setState('idle');
      setSpeech({ state: 'idle', message: '' });
      speechRef.current.wantSocket = false;
      stopPcm();
      try { speechRef.current.ws?.close(); } catch (e) { sttWarn('handled error', e?.message || e); }
      speechRef.current.ws = null;
      mediaRef.current?.getTracks().forEach((track) => track.stop());
      mediaRef.current = null;
      audioContextRef.current?.close().catch(() => {});
      audioContextRef.current = null;
      setErr(e);
    }
  }

  async function pause() {
    if (recRef.current?.state === 'recording') {
      // Pause the recorder first so saved audio and transcribed audio cover
      // exactly the same span, then flush PCM and finalize the socket so
      // the pending interim becomes a final segment before we disconnect.
      recRef.current.pause();
      setState('paused');
      clearInterval(timerRef.current);
      cancelAnimationFrame(rafRef.current);
      stopPcm();
      if (config?.speech?.streaming) await finalizeSpeechSocket();
      // Promote any still-pending interim (finalize timed out) so the
      // paused transcript is exactly what a later resume builds on.
      settleTranscript(transcriptStateRef.current);
      syncTranscriptDisplay();
      sttLog('paused; transcript finalized at pause', { chars: transcriptStateRef.current.final.length });
      speechRef.current.active = false;
      setSpeech({ state: 'paused', message: t('speaking.paused') });
      toast(t('speaking.pausedKept'));
    } else if (recRef.current?.state === 'paused') {
      recRef.current.resume();
      setState('recording');
      timerRef.current = setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= (config?.limits?.maxRecordingSeconds || 600)) { stop(); return s; }
          return s + 1;
        });
      }, 1000);
      drawLevels();
      if (config?.speech?.streaming) {
        startSpeechSocket();
        await startPcmOrFallback();
      }
    }
  }

  function currentTranscript() {
    return transcriptText(transcriptStateRef.current);
  }

  function syncTranscriptDisplay() {
    setTranscript(transcriptText(transcriptStateRef.current));
    setInterim(transcriptStateRef.current.interim);
  }

  async function stop() {
    if (stoppingRef.current) return;
    stoppingRef.current = true;
    clearInterval(timerRef.current);
    cancelAnimationFrame(rafRef.current);
    // Flush the last PCM batch into the socket before finalizing; in
    // container-fallback mode the recorder's last chunk (dataavailable,
    // fired before onstop) is routed by the same queue.
    stopPcm();
    const rec = recRef.current;
    if (rec && rec.state !== 'inactive') {
      await new Promise((res) => { rec.onstop = res; try { rec.stop(); } catch { res(); } });
    }
    await finalizeSpeechSocket();
    speechRef.current.active = false;
    setLevels(Array(22).fill(4));
    const audioBlob = chunksRef.current.length
      ? new Blob(chunksRef.current, { type: chunksRef.current[0]?.type || 'audio/webm' })
      : null;
    setState('transcribing');
    setSpeech({ state: 'transcribing', message: t('speaking.processing') });
    mediaRef.current?.getTracks().forEach((t) => t.stop());
    mediaRef.current = null;
    audioContextRef.current?.close().catch(() => {});
    audioContextRef.current = null;
    analyserRef.current = null;

    // The saved transcript is exactly the displayed one: every finalized
    // segment plus any interim still pending when finalize timed out.
    const text = settleTranscript(transcriptStateRef.current);
    const pending = { blob: audioBlob, ext: mimeExt(rec?.mimeType), uploaded: false, promise: null };
    pendingAudioRef.current = pending;
    const uploadPromise = uploadAudio(audioBlob, pending.ext).then((ok) => { if (ok) pending.uploaded = true; return ok; });
    pending.promise = uploadPromise;
    syncTranscriptDisplay();
    sttLog('recording stopped; final transcript settled', { chars: text.length, audioBytes: audioBlob?.size ?? 0 });
    await Promise.all([saveDraft(text), uploadPromise]);
    setState('stopped');

    stoppingRef.current = false;
    if (text) {
      await analyze();
    } else {
      setGrammar({ state: 'idle', message: '' });
      setEditing(true);
      setSpeech({
        state: 'empty',
        message: t('speaking.emptyWarning'),
      });
    }
  }

  const mimeExt = (m) => (!m ? 'webm' : m.includes('mp4') ? 'm4a' : m.includes('ogg') ? 'ogg' : 'webm');

  async function saveDraft(text = transcript) {
    if (!draftId) return;
    try {
      const clean = String(text || '').trim();
      await api(`/speaking/drafts/${draftId}`, { method: 'PATCH', body: { transcript: clean, segments: clean ? [{ text: clean, isFinal: true }] : [], durationMs: seconds * 1000 } });
      sttLog('transcript persisted to draft', { chars: clean.length });
    } catch (e) { sttWarn('transcript autosave failed', e?.message || e); setErr(e); }
  }

  async function uploadAudio(blob, ext) {
    if (!draftId || !blob?.size) return false;
    try {
      const fd = new FormData();
      fd.append('audio', blob, `speaking.${ext}`);
      await api(`/speaking/drafts/${draftId}/audio`, { method: 'POST', body: fd });
      return true;
    } catch (e) { setErr(e); return false; }
  }

  async function analyze() {
    if (!draftId) return;
    if (!currentTranscript()) {
      setGrammar({ state: 'idle', message: 'Add your words first, then check grammar.' });
      return;
    }
    setGrammar({ state: 'running', message: 'Checking your words…' });
    try {
      const res = await api(`/speaking/drafts/${draftId}/analyze`, { method: 'POST', body: {} });
      setFindings(res.findings || []);
      setGrammar({ state: res.grammarState || 'done', message: res.findings?.length ? t('speaking.grammarIssues', { count: res.findings.length }) : t('speaking.noIssues') });
    } catch (e) {
      setGrammar({ state: 'failed', message: e.message });
    }
  }

  async function submit() {
    if (!draftId) { setErr(new Error(t('speaking.recordFirst'))); return; }
    // Transcript and audio must travel together: if a recording was made,
    // its upload has to land (or be retried successfully) before sending.
    const pending = pendingAudioRef.current;
    if (pending?.blob && !pending.uploaded) {
      const ok = (await pending.promise?.catch(() => false)) || (await uploadAudio(pending.blob, pending.ext));
      if (!ok) { setErr(new Error(t('speaking.audioUploadFailed'))); return; }
      pending.uploaded = true;
    }
    setBusy(true);
    try {
      const res = await api(`/speaking/drafts/${draftId}/submit`, { method: 'POST', body: { transcript } });
      toast(t('speaking.sent'));
      navigate(`/history/${res.id}`);
    } catch (e) { setErr(e); } finally { setBusy(false); }
  }

  async function reset() {
    stopEverything();
    try { if (draftId) await api(`/speaking/drafts/${draftId}`, { method: 'DELETE' }); } catch (e) { sttWarn('handled error', e?.message || e); }
    clientRef.current = newRef();
    pendingAudioRef.current = null;
    transcriptStateRef.current = createTranscriptState();
    stoppingRef.current = false;
    setDraftId(null); setTranscript(''); setInterim(''); setFindings([]); setGrammar({ state: 'idle', message: '' }); setState('idle'); setSeconds(0); setConfirmDiscard(false);
  }

  const recording = state === 'recording';
  const task = config?.tasks?.find((t) => String(t.id) === String(taskId));

  return (
    <div className="stack">
      <div>
        <h1>{t('speaking.title')}</h1>
        <p className="muted small">{t('speaking.subtitle')}</p>
      </div>
      <InlineError error={err} />

      {!window.isSecureContext && (
        <Alert kind="warn">{t('speaking.insecure')}</Alert>
      )}
      {perm === 'denied' && <Alert kind="warn">{t('speaking.micDenied')}</Alert>}
      {perm === 'missing' && <Alert kind="warn">{t('speaking.micMissing')}</Alert>}
      {config && (
        <Alert kind={speech.state === 'error' ? 'warn' : 'info'}>
          {['loading', 'connecting', 'error'].includes(speech.state)
            ? speech.message
            : config.speech.streaming
              ? t('speaking.liveAvailable')
              : config.speech.message}
        </Alert>
      )}

      <div className="card pad">
        <div className="row between" style={{ marginBottom: 14 }}>
          <div className="grid" style={{ gap: 4 }}>
            <span className="eyebrow">{t('speaking.sessionStatus')}</span>
            <strong>{state === 'preparing' ? t('speaking.preparing') : state === 'idle' ? t('speaking.ready') : recording ? t('speaking.recordingState') : state === 'paused' ? t('speaking.paused') : t('speaking.readyToSend')}</strong>
            <span className="tiny muted">{t('speaking.audioKept', { days: config?.limits?.audioRetentionDays ?? 90 })} · {config?.teacher ? t('speaking.teacherLabel', { name: config.teacher.fullName }) : t('speaking.noTeacher')}</span>
          </div>
          <div className="timer" aria-live="polite">{fmtDuration(seconds * 1000)}</div>
        </div>

        {config?.tasks?.length > 0 && (
          <label className="field" style={{ marginBottom: 14 }}>
                    <strong>{state === 'preparing' ? t('speaking.preparing') : state === 'transcribing' ? t('speaking.processing') : state === 'idle' ? t('speaking.ready') : recording ? t('speaking.recordingState') : state === 'paused' ? t('speaking.paused') : t('speaking.readyToSend')}</strong>
            <select value={taskId} onChange={(e) => setTaskId(e.target.value)} disabled={state !== 'idle'}>
              <option value="">{t('speaking.freeSpeaking')}</option>
              {config.tasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </select>
          </label>
        )}
        {task && <div className="alert alert-info" style={{ marginBottom: 14 }}><div><strong>{task.title}</strong><br />{task.prompt}</div></div>}

        <div className="rec-row">
          <div className="rec-wrap">
            <button
              className={`rec-orb ${recording ? 'recording' : ''}`}
              onClick={recording || state === 'paused' ? pause : start}
              disabled={busy || state === 'preparing'}
              aria-label={recording ? t('speaking.pause') : state === 'paused' ? t('speaking.resume') : state === 'preparing' ? t('speaking.preparing') : t('speaking.start')}
            >
              {recording ? <Pause size={32} /> : state === 'paused' ? <Play size={32} /> : <Mic size={34} />}
            </button>
            <span className="rec-caption">
              {recording ? t('speaking.speakTapPause') : state === 'paused' ? t('speaking.paused') : state === 'preparing' ? t('speaking.preparing') : state === 'idle' ? t('speaking.tapToStart') : t('speaking.finished')}
            </span>
          </div>

          <div className="rec-main">
            <div className="levels" aria-hidden="true">{levels.map((h, i) => <span key={i} style={{ height: h }} />)}</div>

            <div className="row" style={{ gap: 8 }}>
              {(recording || state === 'paused') && (
                <button className="btn btn-primary" onClick={stop}><Square size={15} /> {t('speaking.stop')}</button>
              )}
              {state === 'stopped' && (
                <button className="btn btn-ghost" onClick={start}><RotateCcw size={15} /> {t('speaking.recordAgain')}</button>
              )}
              <button className="btn btn-ghost" onClick={() => setEditing(true)} disabled={recording || state === 'preparing' || state === 'transcribing'}>
                {transcript ? t('speaking.editWords') : t('speaking.typeInstead')}
              </button>
            </div>

            {recording && (
              <p className="live-line">
                <span className="live-dot" aria-hidden="true" />
                {speech.state === 'listening' ? t('speaking.liveOn') : speech.message || t('speaking.liveStarting')}
                {transcript && <span className="muted"> · {transcript.trim().split(/\s+/).filter(Boolean).length} {t('common.words')}</span>}
              </p>
            )}
            {state === 'preparing' && <p className="live-line"><span className="live-dot" aria-hidden="true" />{speech.message}</p>}
            {state === 'transcribing' && <p className="live-line"><span className="live-dot" aria-hidden="true" />{speech.message}</p>}
            {!recording && state !== 'paused' && state !== 'preparing' && state !== 'transcribing' && (
              <p className="tiny muted">
                {state === 'stopped' ? t('speaking.stoppedHint') : t('speaking.idleHint')}
              </p>
            )}
            {speech.message && state !== 'idle' && state !== 'preparing' && state !== 'transcribing' && (
              <p className={`tiny ${['listening', 'recording', 'connecting', 'loading'].includes(speech.state) ? 'muted' : 'warn-text'}`}>{speech.message}</p>
            )}
          </div>
        </div>

        {state === 'stopped' && draftId && (
          <div className="audio-review">
            <span className="eyebrow">{t('speaking.listenBack')}</span>
            <audio controls preload="metadata" src={`/api/v1/speaking/drafts/${draftId}/audio`} style={{ width: '100%' }} />
            <span className="tiny muted">{t('speaking.privateAudio')}</span>
          </div>
        )}
      </div>

      <div className="card pad">
        <div className="row between" style={{ marginBottom: 10 }}>
          <div className="row" style={{ gap: 10 }}>
            <h2>{t('speaking.yourWords')}</h2>
            {transcript.trim() && <span className="tiny muted">{transcript.trim().split(/\s+/).filter(Boolean).length} {t('common.words')}</span>}
          </div>
          <span className={`pill ${grammar.state === 'failed' ? 'pill-warn' : grammar.state === 'done' ? 'pill-ok' : ''}`}>
            {grammar.state === 'running' ? t('speaking.grammarChecking') : grammar.state === 'failed' ? t('speaking.grammarUnavailable') : grammar.state === 'skipped' ? t('speaking.grammarOff') : grammar.state === 'done' ? t('speaking.grammarIssues', { count: findings.length }) : t('speaking.grammarNotChecked')}
          </span>
        </div>
        {editing ? (
          <div className="stack" style={{ gap: 8 }}>
            <textarea className="input" style={{ minHeight: 170 }} value={transcript} onChange={(e) => setTranscript(e.target.value)} aria-label={t('speaking.editAria')} />
            <div className="row" style={{ gap: 8 }}>
              <button className="btn btn-primary btn-sm" onClick={async () => { setEditing(false); if (draftId) await saveDraft(); else {
                const d = await api('/speaking/drafts', { method: 'POST', body: { clientRef: clientRef.current, taskId: taskId || undefined } });
                setDraftId(d.id); await api(`/speaking/drafts/${d.id}`, { method: 'PATCH', body: { transcript, segments: transcript ? [{ text: transcript, isFinal: true }] : [], durationMs: seconds * 1000 } });
              } }}>{t('speaking.saveWords')}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>{t('common.cancel')}</button>
            </div>
            <p className="tiny muted">{t('speaking.originalKept')}</p>
          </div>
        ) : (
          <Transcript
            text={transcript}
            findings={findings}
            interimText={editing ? '' : interim}
            emptyText={t('speaking.noWordsYet')}
          />
        )}
        {grammar.message && <p className="small muted" style={{ marginTop: 10 }}>{grammar.message}</p>}
        {findings.length > 0 && <p className="tiny muted" style={{ marginTop: 6 }}>{t('speaking.tapPhrase')}</p>}

        <div className="row between" style={{ marginTop: 16 }}>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-ghost" onClick={() => setConfirmDiscard(true)} disabled={!draftId || busy}>{t('speaking.discard')}</button>
            <button className="btn btn-ghost" onClick={analyze} disabled={!draftId || !transcript.trim() || grammar.state === 'running'}><Sparkles size={15} /> {t('speaking.checkGrammar')}</button>
          </div>
          <button className="btn btn-primary" onClick={submit} disabled={!transcript.trim() || busy || recording || state === 'transcribing' || state === 'preparing'}>
            <Send size={15} /> {busy ? t('common.sending') : t('speaking.toTeacher')}
          </button>
        </div>
      </div>

      {confirmDiscard && (
        <Modal title={t('speaking.discardTitle')} onClose={() => setConfirmDiscard(false)} footer={<><button className="btn btn-ghost" onClick={() => setConfirmDiscard(false)}>{t('speaking.keepIt')}</button><button className="btn btn-danger" onClick={reset}>{t('speaking.discard')}</button></>}>
          <p>{t('speaking.discardBody')}</p>
        </Modal>
      )}
    </div>
  );
}
