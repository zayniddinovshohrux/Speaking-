// Pure helpers for live Deepgram streaming: transcript segment handling and
// PCM capture/conversion. Kept free of React so the segment logic (interim
// replacement, final appending, duplicate suppression) is unit-testable.
//
// Deepgram streaming semantics (developers.deepgram.com/docs/interim-results):
// - interim results (`is_final: false`) are cumulative for the *current*
//   segment only — each new interim REPLACES the previous one;
// - final results (`is_final: true`) are definitive for their segment and are
//   appended exactly once (`speech_final: true` is the last final of an
//   utterance, sent in the same message — it is not an extra segment);
// - a Finalize request makes Deepgram flush finals for everything buffered.

export const PCM_SAMPLE_RATE = 16000;

export function normalizeSpaces(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

export function createTranscriptState(finalText = '') {
  return {
    final: normalizeSpaces(finalText),
    interim: '',
    // `${startSeconds}|${transcript}` for every final already appended, so a
    // retransmitted final (same audio span) can never duplicate text, while a
    // genuinely repeated phrase at a different time still appends.
    seenFinals: new Set(),
  };
}

export function transcriptText(state) {
  return normalizeSpaces(`${state.final} ${state.interim}`);
}

/**
 * Apply one Deepgram message payload to the transcript state.
 * Returns true when the displayed text changed.
 */
export function applyDeepgramPayload(state, payload) {
  if (!payload || typeof payload !== 'object') return false;

  if (payload.type === 'UtteranceEnd') {
    // End of an utterance with no new words: any pending interim is done.
    if (!state.interim) return false;
    state.interim = '';
    return true;
  }

  const transcript = normalizeSpaces(payload.channel?.alternatives?.[0]?.transcript);
  const isFinal = payload.is_final === true;

  if (!isFinal) {
    // Interim: replace wholesale (cumulative for the current segment).
    // An empty interim means Deepgram has nothing for this span right now.
    if (state.interim === transcript) return false;
    state.interim = transcript;
    return true;
  }

  // Final segment: append once. `speech_final` rides on the same message.
  state.interim = '';
  if (!transcript) return false;
  if (typeof payload.start === 'number') {
    const key = `${payload.start.toFixed(3)}|${payload.duration?.toFixed?.(3) ?? ''}|${transcript}`;
    if (state.seenFinals.has(key)) return false;
    state.seenFinals.add(key);
    if (state.seenFinals.size > 1000) {
      // Bound memory on very long sessions; oldest keys are dropped first
      // (Set preserves insertion order).
      const oldest = state.seenFinals.values().next().value;
      state.seenFinals.delete(oldest);
    }
  }
  state.final = normalizeSpaces(`${state.final} ${transcript}`);
  return true;
}

/**
 * Start a new Deepgram stream epoch (new socket after pause/resume/reconnect).
 * Deepgram timestamps restart at 0 on every connection, so dedupe keys from
 * the previous stream must not suppress identical-looking segments in the
 * new one. Finalized text and any pending interim are preserved.
 */
export function resetTranscriptStream(state) {
  state.seenFinals.clear();
  return state;
}

/** Promote whatever is displayed (final + interim) into the final text. */
export function settleTranscript(state) {
  state.final = transcriptText(state);
  state.interim = '';
  return state.final;
}

// ---------------------------------------------------------------- PCM utils

export function floatToInt16(samples) {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] || 0));
    out[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  return out;
}

/** Linear-interpolation resample; identity when the rates already match. */
export function resampleFloat(samples, fromRate, toRate) {
  if (!fromRate || !toRate || fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = samples[idx] || 0;
    const b = samples[idx + 1] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/**
 * Batches Int16 samples into fixed-size ArrayBuffers (default 100 ms at
 * 16 kHz). Deepgram transcribes far more reliably from a continuous raw PCM
 * stream than from MediaRecorder container chunks.
 */
export function createPcmBatcher(onChunk, samplesPerChunk = 1600) {
  let pending = new Int16Array(samplesPerChunk);
  let filled = 0;
  const flush = (force = false) => {
    if (!filled || (!force && filled < samplesPerChunk)) return;
    const slice = filled === samplesPerChunk ? pending : pending.slice(0, filled);
    onChunk(slice.buffer.slice(0));
    filled = 0;
  };
  return {
    push(samples) {
      let offset = 0;
      while (offset < samples.length) {
        const take = Math.min(samplesPerChunk - filled, samples.length - offset);
        pending.set(samples.subarray(offset, offset + take), filled);
        filled += take;
        offset += take;
        if (filled === samplesPerChunk) flush(true);
      }
    },
    flush: () => flush(true),
  };
}

// ---------------------------------------------------------- PCM capture
// Captures the mic as float samples via AudioWorklet (preferred) or the
// legacy ScriptProcessorNode (fallback, e.g. older Safari). Returns null
// when WebAudio capture is unavailable — callers then fall back to sending
// MediaRecorder chunks and let Deepgram detect the container format.

const WORKLET_CODE = `
let buffered = [];
let bufferedSamples = 0;
const TARGET = 2048;
class PcmForwarder extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) return true;
    buffered.push(channel.slice(0));
    bufferedSamples += channel.length;
    if (bufferedSamples >= TARGET) {
      const merged = new Float32Array(bufferedSamples);
      let offset = 0;
      for (const part of buffered) { merged.set(part, offset); offset += part.length; }
      buffered = [];
      bufferedSamples = 0;
      this.port.postMessage(merged, [merged.buffer]);
    }
    return true;
  }
}
registerProcessor('speaking-pcm-forwarder', PcmForwarder);
`;

function pcmWarn(event, err) {
  console.warn(`[speaking-stt] ${event}`, err?.message || err || '');
}

export async function startPcmCapture(stream, { onSamples } = {}) {
  const AudioContextCtor = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
  if (!AudioContextCtor || !stream || typeof onSamples !== 'function') return null;

  let ctx = null;
  try {
    ctx = new AudioContextCtor({ sampleRate: PCM_SAMPLE_RATE });
  } catch (e) {
    pcmWarn('16 kHz AudioContext rejected; retrying at default rate', e);
    try { ctx = new AudioContextCtor(); } catch (e2) { pcmWarn('AudioContext unavailable', e2); return null; }
  }
  const sourceRate = ctx.sampleRate || PCM_SAMPLE_RATE;
  const batcher = createPcmBatcher((buffer) => onSamples(buffer, sourceRate));
  const handleFloat = (samples) => {
    const mono = resampleFloat(samples, sourceRate, PCM_SAMPLE_RATE);
    batcher.push(floatToInt16(mono));
  };

  const nodes = [];
  let started = false;
  try {
    const source = ctx.createMediaStreamSource(stream);
    nodes.push(source);
    if (ctx.audioWorklet?.addModule) {
      const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      try {
        await ctx.audioWorklet.addModule(url);
        const node = new AudioWorkletNode(ctx, 'speaking-pcm-forwarder');
        node.port.onmessage = (event) => handleFloat(new Float32Array(event.data));
        source.connect(node);
        node.connect(ctx.destination);
        nodes.push(node);
        started = true;
      } catch (e) {
        pcmWarn('AudioWorklet failed; will try ScriptProcessor fallback', e);
        started = false;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (!started) {
      // Legacy fallback: deprecated but still present in every browser that
      // lacks AudioWorklet, and perfectly adequate for 16 kHz mono speech.
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (event) => handleFloat(event.inputBuffer.getChannelData(0).slice(0));
      source.connect(processor);
      processor.connect(ctx.destination);
      nodes.push(processor);
      started = true;
    }
    await ctx.resume().catch((e) => pcmWarn('AudioContext resume rejected', e));
  } catch (e) {
    pcmWarn('PCM capture setup failed', e);
    started = false;
  }
  if (!started) {
    try { await ctx.close(); } catch (e) { pcmWarn('closing failed AudioContext', e); }
    return null;
  }
  return {
    sampleRate: sourceRate,
    flush: () => batcher.flush(),
    stop() {
      for (const node of nodes) {
        try { node.disconnect(); } catch (e) { pcmWarn('node disconnect during stop', e); }
      }
      batcher.flush();
      try { ctx.close(); } catch (e) { pcmWarn('AudioContext close during stop', e); }
    },
  };
}
