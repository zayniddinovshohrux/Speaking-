import { describe, it, expect } from 'vitest';
import {
  createTranscriptState, applyDeepgramPayload, transcriptText, settleTranscript, resetTranscriptStream,
  floatToInt16, resampleFloat, createPcmBatcher,
} from '../client/src/speech-stream.js';

// Mirrors the Deepgram live payload shape for one channel/alternative.
const result = ({ transcript, is_final = false, speech_final = false, start = 0, duration = 1, ...rest }) => ({
  type: 'Results', is_final, speech_final, start, duration,
  channel: { alternatives: [{ transcript, confidence: 0.97 }] },
  ...rest,
});

describe('live transcript segments', () => {
  it('shows interim text while speaking and replaces it as it evolves', () => {
    const state = createTranscriptState();
    applyDeepgramPayload(state, result({ transcript: 'I go' }));
    expect(transcriptText(state)).toBe('I go');
    applyDeepgramPayload(state, result({ transcript: 'I go to school' }));
    expect(transcriptText(state)).toBe('I go to school');
  });

  it('replaces interim with its final and preserves earlier finals', () => {
    const state = createTranscriptState();
    applyDeepgramPayload(state, result({ transcript: 'hello' }));
    applyDeepgramPayload(state, result({ transcript: 'Hello.', is_final: true, start: 0, duration: 0.8 }));
    expect(transcriptText(state)).toBe('Hello.');

    applyDeepgramPayload(state, result({ transcript: 'I go', start: 0.8 }));
    expect(transcriptText(state)).toBe('Hello. I go');
    applyDeepgramPayload(state, result({ transcript: 'I go to school daily.', is_final: true, speech_final: true, start: 0.8, duration: 2.1 }));
    // speech_final rides on the same message: appended once, interim cleared.
    expect(transcriptText(state)).toBe('Hello. I go to school daily.');
  });

  it('never duplicates a retransmitted final segment', () => {
    const state = createTranscriptState();
    const final = result({ transcript: 'same words', is_final: true, start: 1.5, duration: 1.2 });
    applyDeepgramPayload(state, final);
    applyDeepgramPayload(state, final);
    applyDeepgramPayload(state, { ...final });
    expect(transcriptText(state)).toBe('same words');
  });

  it('resets dedupe keys on a new stream epoch without losing finalized text', () => {
    const state = createTranscriptState();
    const seg = result({ transcript: 'hello world.', is_final: true, start: 0, duration: 1.2 });
    applyDeepgramPayload(state, seg);
    // Same stream: retransmission suppressed.
    applyDeepgramPayload(state, seg);
    expect(transcriptText(state)).toBe('hello world.');
    // Pause/resume opens a new Deepgram stream whose timestamps restart at
    // 0: the same phrase spoken again must append, not be deduped away.
    resetTranscriptStream(state);
    applyDeepgramPayload(state, seg);
    expect(transcriptText(state)).toBe('hello world. hello world.');
  });

  it('keeps genuine repetitions spoken at different times', () => {
    const state = createTranscriptState();
    applyDeepgramPayload(state, result({ transcript: 'I', is_final: true, start: 0, duration: 0.3 }));
    applyDeepgramPayload(state, result({ transcript: 'I go', is_final: true, start: 0.3, duration: 0.9 }));
    applyDeepgramPayload(state, result({ transcript: 'I go', is_final: true, start: 2.0, duration: 0.9 }));
    expect(transcriptText(state)).toBe('I I go I go');
  });

  it('finalizes a pending interim on pause (Finalize flush) without losing it', () => {
    const state = createTranscriptState();
    applyDeepgramPayload(state, result({ transcript: 'first sentence.', is_final: true, start: 0, duration: 1 }));
    applyDeepgramPayload(state, result({ transcript: 'second sent', start: 1, duration: 1 }));
    expect(transcriptText(state)).toBe('first sentence. second sent');
    // Deepgram answers Finalize with the pending segment as a final.
    applyDeepgramPayload(state, result({ transcript: 'second sentence.', is_final: true, start: 1, duration: 1.4, from_finalize: true }));
    expect(transcriptText(state)).toBe('first sentence. second sentence.');
    settleTranscript(state);
    expect(state.interim).toBe('');
    // Resume on a fresh socket appends after the settled text.
    applyDeepgramPayload(state, result({ transcript: 'third part', start: 0, duration: 1 }));
    expect(transcriptText(state)).toBe('first sentence. second sentence. third part');
  });

  it('clears interim on UtteranceEnd and ignores empty interims', () => {
    const state = createTranscriptState('kept words.');
    applyDeepgramPayload(state, result({ transcript: 'maybe this' }));
    expect(transcriptText(state)).toBe('kept words. maybe this');
    applyDeepgramPayload(state, { type: 'UtteranceEnd', last_word_end: 2.5 });
    expect(transcriptText(state)).toBe('kept words.');
    applyDeepgramPayload(state, result({ transcript: '' }));
    expect(transcriptText(state)).toBe('kept words.');
  });

  it('preserves the exact spoken words, including fillers and repeats', () => {
    const state = createTranscriptState();
    applyDeepgramPayload(state, result({ transcript: 'I I really um want to go', is_final: true, start: 0, duration: 2 }));
    expect(transcriptText(state)).toBe('I I really um want to go');
  });
});

describe('PCM conversion', () => {
  it('converts float samples to clamped Int16', () => {
    const out = floatToInt16(Float32Array.from([0, 0.5, -0.5, 1, -1, 2, -2]));
    expect([...out]).toEqual([0, Math.trunc(0.5 * 0x7fff), -0x4000, 0x7fff, -0x8000, 0x7fff, -0x8000]);
  });

  it('resamples 48 kHz to 16 kHz and is identity at equal rates', () => {
    const input = Float32Array.from({ length: 4800 }, (_, i) => i / 4800);
    const out = resampleFloat(input, 48000, 16000);
    expect(out.length).toBe(1600);
    expect(out[0]).toBeCloseTo(0);
    expect(out[out.length - 1]).toBeCloseTo(input[4797], 3);
    expect(resampleFloat(input, 16000, 16000)).toBe(input);
  });

  it('batches samples into 100 ms chunks and flushes partial tails', () => {
    const chunks = [];
    const batcher = createPcmBatcher((buf) => chunks.push(buf));
    batcher.push(new Int16Array(1000).fill(7));
    expect(chunks.length).toBe(0);
    batcher.push(new Int16Array(1000).fill(9));
    expect(chunks.length).toBe(1);
    expect(chunks[0].byteLength).toBe(3200);
    expect(new Int16Array(chunks[0])[0]).toBe(7);
    expect(new Int16Array(chunks[0])[1599]).toBe(9);
    // 400 samples remain from the second push; +10 makes a 410-sample tail.
    batcher.push(new Int16Array(10).fill(3));
    batcher.flush();
    expect(chunks.length).toBe(2);
    expect(chunks[1].byteLength).toBe(820);
    expect(new Int16Array(chunks[1])[409]).toBe(3);
  });
});
