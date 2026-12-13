const SAMPLE_RATE = 16_000;

let worker;
let requestId = 0;
const pending = new Map();

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./speech-whisper-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => {
    if (data.type === 'progress') {
      pending.forEach((request) => request.onProgress?.(data.progress));
      return;
    }
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if (data.type === 'error') request.reject(new Error(data.error));
    else request.resolve(data);
  };
  worker.onerror = (event) => {
    pending.forEach((request) => request.reject(new Error(event.message || 'Speech worker failed.')));
    pending.clear();
    worker = null;
  };
  return worker;
}

function send(type, payload = {}, onProgress) {
  const id = ++requestId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    try {
      const transfer = payload.audio ? [payload.audio.buffer] : [];
      getWorker().postMessage({ id, type, ...payload }, transfer);
    } catch (error) {
      pending.delete(id);
      reject(error);
    }
  });
}

async function decodeToMono16k(blob) {
  const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextCtor) throw new Error('Audio decoding is not supported in this browser.');

  const context = new AudioContextCtor();
  let decoded;
  try {
    decoded = await context.decodeAudioData(await blob.arrayBuffer());
  } finally {
    await context.close().catch(() => {});
  }

  const output = new Float32Array(decoded.length);
  for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
    const input = decoded.getChannelData(channel);
    for (let frame = 0; frame < input.length; frame += 1) output[frame] += input[frame] / decoded.numberOfChannels;
  }

  return resampleMono(output, decoded.sampleRate, decoded.duration);
}

async function resampleMono(samples, inputRate, duration = samples.length / inputRate) {
  if (inputRate === SAMPLE_RATE) return samples.slice();
  const OfflineContextCtor = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OfflineContextCtor) throw new Error('Audio resampling is not supported in this browser.');
  const frameCount = Math.ceil(duration * SAMPLE_RATE);
  const offline = new OfflineContextCtor(1, frameCount, SAMPLE_RATE);
  const input = offline.createBuffer(1, samples.length, inputRate);
  input.copyToChannel(samples, 0);
  const source = offline.createBufferSource();
  source.buffer = input;
  source.connect(offline.destination);
  source.start();
  const resampled = await offline.startRendering();
  return resampled.getChannelData(0).slice();
}

export async function prepareWhisper(onProgress, model = 'accurate') {
  await send('prepare', {}, onProgress);
}

export async function transcribeAudioBlob(blob, onProgress) {
  if (!blob?.size) return '';
  const audio = await decodeToMono16k(blob);
  const result = await send('transcribe', { audio, sampleRate: SAMPLE_RATE }, onProgress);
  return String(result.text || '').trim();
}

export async function createWhisperLiveSession(audioContext, stream, { onText, onError } = {}) {
  if (!audioContext || !stream) throw new Error('Live Whisper needs an audio context and microphone stream.');
  const ready = prepareWhisper();

  const sampleRate = audioContext.sampleRate;
  const windowFrames = sampleRate * 2;
  const stepFrames = sampleRate * 1.5;
  const retained = [];
  const pendingAudio = [];
  let totalFrames = 0;
  let nextStart = 0;
  let nextEnd = windowFrames;
  let accepting = true;
  let processing = false;
  let disposed = false;

  const source = audioContext.createMediaStreamSource(stream);
  const processor = audioContext.createScriptProcessor(4096, 1, 1);
  const mute = audioContext.createGain();
  mute.gain.value = 0;

  function trimRetained() {
    while (retained.length && retained[0].start + retained[0].samples.length <= nextStart) retained.shift();
  }

  function queueRange(start, end) {
    const audio = new Float32Array(end - start);
    for (const part of retained) {
      const partEnd = part.start + part.samples.length;
      const from = Math.max(start, part.start);
      const to = Math.min(end, partEnd);
      if (from < to) audio.set(part.samples.subarray(from - part.start, to - part.start), from - start);
    }
    pendingAudio.push(audio);
    if (pendingAudio.length > 4) pendingAudio.shift();
    nextStart = start + stepFrames;
    nextEnd = start + windowFrames + stepFrames;
    trimRetained();
  }

  async function drain() {
    if (processing) return;
    processing = true;
    try {
      while (pendingAudio.length && !disposed) {
        const samples = pendingAudio.shift();
        try {
          const audioPromise = resampleMono(samples, sampleRate);
          await ready;
          const audio = await audioPromise;
          const result = await send('transcribe', { audio, sampleRate: SAMPLE_RATE });
          const text = String(result.text || '').trim();
          if (text && !disposed) onText?.(text);
        } catch (error) {
          if (!disposed) onError?.(error);
        }
      }
    } finally {
      processing = false;
      if (pendingAudio.length) drain();
    }
  }

  processor.onaudioprocess = (event) => {
    if (!accepting) return;
    const samples = event.inputBuffer.getChannelData(0).slice();
    retained.push({ start: totalFrames, samples });
    totalFrames += samples.length;
    while (totalFrames >= nextEnd) queueRange(nextStart, nextEnd);
    drain();
  };

  source.connect(processor);
  processor.connect(mute);
  mute.connect(audioContext.destination);

  function disconnect() {
    accepting = false;
    processor.onaudioprocess = null;
    source.disconnect();
    processor.disconnect();
    mute.disconnect();
  }

  async function finish() {
    if (accepting) {
      disconnect();
      if (totalFrames - nextStart >= sampleRate / 2) queueRange(nextStart, totalFrames);
    }
    while (processing || pendingAudio.length) await new Promise((resolve) => setTimeout(resolve, 20));
  }

  function dispose() {
    disposed = true;
    disconnect();
    pendingAudio.length = 0;
    retained.length = 0;
  }

  return { finish, dispose, ready };
}

export function disposeWhisper() {
  worker?.terminate();
  worker = null;
  pending.forEach((request) => request.reject(new Error('Speech worker was closed.')));
  pending.clear();
}