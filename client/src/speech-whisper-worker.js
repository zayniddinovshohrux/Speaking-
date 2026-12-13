import { pipeline } from '@huggingface/transformers';

let transcriberPromise;

function getTranscriber() {
  if (!transcriberPromise) {
    transcriberPromise = pipeline('automatic-speech-recognition', 'Xenova/whisper-base.en', {
      dtype: 'q8',
      progress_callback: (progress) => self.postMessage({ type: 'progress', progress }),
    }).catch((error) => {
      transcriberPromise = null;
      throw error;
    });
  }
  return transcriberPromise;
}

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'prepare') {
      await getTranscriber();
      self.postMessage({ id: data.id, type: 'ready' });
      return;
    }
    if (data.type === 'transcribe') {
      const transcriber = await getTranscriber();
      const result = await transcriber(new Float32Array(data.audio), {
        sampling_rate: data.sampleRate,
        chunk_length_s: 30,
        stride_length_s: 5,
      });
      self.postMessage({ id: data.id, type: 'result', text: result.text || '' });
    }
  } catch (error) {
    self.postMessage({ id: data.id, type: 'error', error: error.message || 'Whisper could not transcribe this audio.' });
  }
};