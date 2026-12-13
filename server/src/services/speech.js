import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

// Undici/ws error events do not always carry .message (401 handshakes arrive
// as a bare ErrorEvent and stringify to "[object ErrorEvent]"). Extract the
// most specific text available so provider failures stay diagnosable.
function errText(err) {
  return String(err?.message || err?.reason?.message || err?.error?.message || err?.code || err?.type || err);
}

export function speechStatus() {
  if (env.deepgramEnabled) {
    return {
      provider: 'deepgram',
      configured: true,
      streaming: true,
      model: env.DEEPGRAM_MODEL,
      language: env.DEEPGRAM_LANGUAGE,
      message: 'Live streaming transcription is available.',
    };
  }
  return {
    provider: 'browser',
    configured: true,
    streaming: false,
    fallback: 'browser',
    message:
      'Live transcription is not configured on this learning centre. Audio is still recorded; type your words or ask your centre to enable Deepgram streaming.',
    deepgramConfigured: false,
  };
}

// Audio arriving before the Deepgram socket finishes its handshake must not
// be dropped: with container formats the first bytes are the header the
// decoder needs, and with PCM the opening phonemes would simply be lost.
// Buffer in-order (bounded) and flush on open instead.
const MAX_BUFFERED_FRAMES = 600;
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;
const LANGUAGE_RE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const MODEL_RE = /^[\w.-]{1,64}$/;

/**
 * Query params for the Deepgram live endpoint. Exported for tests.
 * `format: 'pcm16'` means the browser streams raw linear16 PCM at 16 kHz
 * mono (the reliable path). Without it we send no encoding pins and let
 * Deepgram detect the MediaRecorder container from its header bytes.
 */
export function deepgramParams({ language, model, format } = {}) {
  const lang = LANGUAGE_RE.test(language || '') ? language : env.DEEPGRAM_LANGUAGE;
  const mdl = MODEL_RE.test(model || '') ? model : env.DEEPGRAM_MODEL;
  const params = new URLSearchParams({
    model: mdl,
    language: lang,
    punctuate: 'true',
    smart_format: 'true',
    interim_results: 'true',
    // 300 ms of silence before speech_final: the 10 ms default finalizes on
    // every micro-pause. Interims/finals still stream continuously.
    endpointing: '300',
    utterance_end_ms: '1200',
    vad_events: 'true',
    // Keep fillers ("um", "uh") and repetitions: the transcript must be the
    // words actually spoken, never a cleaned-up rewrite.
    filler_words: 'true',
  });
  if (format === 'pcm16') {
    params.set('encoding', 'linear16');
    params.set('sample_rate', '16000');
    params.set('channels', '1');
  }
  return params;
}

/**
 * Bridge a browser WebSocket to Deepgram Nova-3 streaming. The permanent API
 * key never leaves the server — the browser holds only this app's own
 * authenticated socket, so there is no credential in frontend code at all
 * (stronger than handing the browser a temporary Deepgram token).
 * Returns a cleanup function.
 *
 * `deps.WebSocketImpl` / `deps.endpoint` exist so tests can substitute a
 * fake upstream; production uses the global WebSocket.
 */
export function bridgeDeepgram(clientWs, { language, model, format } = {}, deps = {}) {
  const WebSocketImpl = deps.WebSocketImpl || WebSocket;
  const endpoint = deps.endpoint || 'wss://api.deepgram.com/v1/listen';

  if (!deps.WebSocketImpl && !env.deepgramEnabled) {
    clientWs.send(JSON.stringify({ type: 'error', code: 'speech_not_configured', message: 'Server speech provider is not configured.' }));
    try { clientWs.close(); } catch (err) { logger.warn({ err: errText(err) }, 'speech_bridge_cleanup'); }
    return () => {};
  }

  const params = deepgramParams({ language, model, format });
  let upstream;
  try {
    upstream = new WebSocketImpl(`${endpoint}?${params}`, {
      headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}` },
    });
  } catch (err) {
    logger.warn({ err: errText(err) }, 'deepgram_socket_error');
    clientWs.send(JSON.stringify({ type: 'error', code: 'speech_provider_error', message: 'Live transcription could not start. Your audio is still being recorded.' }));
    try { clientWs.close(1011); } catch (err) { logger.warn({ err: errText(err) }, 'speech_bridge_cleanup'); }
    return () => {};
  }

  let cleanedUp = false;
  let upstreamReady = false;
  const buffered = []; // { data, isBinary } in arrival order, pre-open only
  let bufferedBytes = 0;
  // Lifecycle counters for diagnostics. Counts/lengths only — never audio
  // content, transcript text, or credentials.
  const stats = { sessionId: crypto.randomUUID(), audioFrames: 0, audioBytes: 0, results: 0, interims: 0, finals: 0 };
  logger.info({ sessionId: stats.sessionId, format: format || 'container', model: params.get('model'), language: params.get('language') }, 'deepgram_connection_started');

  const sendUpstream = (data, isBinary) => {
    if (upstreamReady && upstream.readyState === WebSocketImpl.OPEN) {
      upstream.send(data);
      return true;
    }
    if (isBinary) {
      bufferedBytes += data.length ?? data.byteLength ?? 0;
      if (buffered.length >= MAX_BUFFERED_FRAMES || bufferedBytes > MAX_BUFFERED_BYTES) {
        logger.warn({ frames: buffered.length, bytes: bufferedBytes }, 'deepgram_buffer_overflow');
        return false;
      }
    }
    buffered.push({ data, isBinary });
    return true;
  };

  let clientNotified = false;
  const notifyAndCloseClient = (message) => {
    // Upstream 'error' is usually followed by 'close'; notify exactly once
    // so the browser never receives duplicate provider errors.
    if (clientNotified || clientWs.readyState !== 1) return;
    clientNotified = true;
    try {
      clientWs.send(JSON.stringify(message), () => {
        try { clientWs.close(1011); } catch (err) { logger.warn({ err: errText(err) }, 'speech_bridge_cleanup'); }
      });
    } catch (err) {
      logger.warn({ err: errText(err) }, 'speech_bridge_notify_failed');
      try { clientWs.close(1011); } catch (e) { logger.warn({ err: String(e?.message || e) }, 'speech_bridge_cleanup'); }
    }
  };

  upstream.addEventListener('open', () => {
    upstreamReady = true;
    const preOpenFrames = buffered.length;
    for (const item of buffered.splice(0)) {
      if (item.isBinary) bufferedBytes -= item.data.length ?? item.data.byteLength ?? 0;
      try { upstream.send(item.data); } catch (err) { logger.warn({ err: errText(err) }, 'deepgram_buffer_flush_failed'); }
    }
    bufferedBytes = 0;
    logger.info({ format: format || 'container', model: params.get('model'), language: params.get('language'), preOpenFrames }, 'deepgram_connected');
    if (clientWs.readyState === 1) {
      clientWs.send(JSON.stringify({ type: 'ready', provider: 'deepgram' }));
    }
  });

  upstream.addEventListener('message', (event) => {
    if (clientWs.readyState !== 1) return;
    try {
      const data = JSON.parse(event.data);
      stats.results += 1;
      if (data.type === 'Results') {
        if (data.is_final) stats.finals += 1; else stats.interims += 1;
        if (stats.results === 1 || (data.is_final && stats.finals === 1)) {
          logger.info({ ...stats }, 'deepgram_first_result');
        }
      }
      clientWs.send(JSON.stringify({ type: 'deepgram', payload: data }));
    } catch (err) {
      // Deepgram keepalives are not JSON; anything else malformed is logged.
      logger.debug({ err: errText(err) }, 'deepgram_non_json_message_ignored');
    }
  });

  upstream.addEventListener('error', (err) => {
    logger.warn({ sessionId: stats.sessionId, err: errText(err), code: err?.code ?? null }, 'deepgram_socket_error');
    notifyAndCloseClient({ type: 'error', code: 'speech_provider_error', message: 'Live transcription stopped unexpectedly. Your audio is still being recorded.' });
  });

  upstream.addEventListener('close', () => {
    const wasReady = upstreamReady;
    upstreamReady = false;
    // Tell the browser (then close its socket) so it can reconnect instead
    // of streaming into a dead upstream forever.
    if (!cleanedUp && wasReady) {
      notifyAndCloseClient({ type: 'upstream_closed' });
    } else if (!cleanedUp && clientWs.readyState === 1) {
      notifyAndCloseClient({ type: 'error', code: 'speech_provider_error', message: 'Live transcription could not connect. Your audio is still being recorded.' });
    }
  });

  clientWs.on('message', (raw, isBinary) => {
    if (isBinary) {
      stats.audioFrames += 1;
      stats.audioBytes += raw.length ?? raw.byteLength ?? 0;
      sendUpstream(raw, true);
      return;
    }
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'finalize') {
        logger.info({ ...stats }, 'deepgram_finalize_forwarded');
        sendUpstream(JSON.stringify({ type: 'Finalize' }), false);
      } else if (msg.type === 'keepalive') sendUpstream(JSON.stringify({ type: 'KeepAlive' }), false);
      else if (msg.type === 'close') sendUpstream(JSON.stringify({ type: 'CloseStream' }), false);
    } catch (err) {
      logger.warn({ err: errText(err) }, 'speech_client_bad_message');
    }
  });

  // Deepgram closes sockets that go quiet; a periodic KeepAlive covers
  // silent stretches while the recorder is live.
  const keepAlive = setInterval(() => {
    if (upstreamReady && upstream.readyState === WebSocketImpl.OPEN) {
      try { upstream.send(JSON.stringify({ type: 'KeepAlive' })); } catch (err) { logger.warn({ err: errText(err) }, 'speech_bridge_cleanup'); }
    }
  }, 8000);
  keepAlive.unref?.();

  return () => {
    if (cleanedUp) return;
    cleanedUp = true;
    upstreamReady = false;
    clearInterval(keepAlive);
    buffered.length = 0;
    bufferedBytes = 0;
    logger.info({ ...stats }, 'deepgram_bridge_closed');
    try {
      if (upstream.readyState === WebSocketImpl.OPEN) upstream.send(JSON.stringify({ type: 'CloseStream' }));
    } catch (err) {
      logger.warn({ err: errText(err) }, 'deepgram_close_stream_failed');
    }
    try { upstream.close(); } catch (err) { logger.warn({ err: errText(err) }, 'deepgram_upstream_close_failed'); }
  };
}
