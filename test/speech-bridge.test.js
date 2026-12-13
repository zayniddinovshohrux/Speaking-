import { describe, it, expect, afterAll } from 'vitest';
import { EventEmitter } from 'node:events';

// The bridge reads SPEECH_PROVIDER/DEEPGRAM_API_KEY through config/env.js at
// import time; set them before the dynamic import and restore afterwards.
const ORIGINAL_ENV = {
  SPEECH_PROVIDER: process.env.SPEECH_PROVIDER,
  DEEPGRAM_API_KEY: process.env.DEEPGRAM_API_KEY,
  DEEPGRAM_MODEL: process.env.DEEPGRAM_MODEL,
  DEEPGRAM_LANGUAGE: process.env.DEEPGRAM_LANGUAGE,
};
process.env.SPEECH_PROVIDER = 'deepgram';
process.env.DEEPGRAM_API_KEY = 'test-key-never-sent-to-a-real-socket';
delete process.env.DEEPGRAM_MODEL;
delete process.env.DEEPGRAM_LANGUAGE;

const { bridgeDeepgram, deepgramParams } = await import('../server/src/services/speech.js');

afterAll(() => {
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

class FakeUpstream {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSED = 3;
  static instances = [];
  constructor(url, options) {
    this.url = url;
    this.options = options;
    this.readyState = 0;
    this.sent = [];
    this.listeners = {};
    FakeUpstream.instances.push(this);
  }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  send(data) { this.sent.push(data); }
  close() { this.readyState = 3; this.emit('close', {}); }
  open() { this.readyState = 1; this.emit('open', {}); }
  message(payload) { this.emit('message', { data: JSON.stringify(payload) }); }
  fail(err) { this.emit('error', err); }
  emit(type, event) { (this.listeners[type] || []).forEach((fn) => fn(event)); }
}

class FakeClient extends EventEmitter {
  constructor() {
    super();
    this.readyState = 1;
    this.sent = [];
    this.closedWith = null;
  }
  send(data, cb) {
    this.sent.push(typeof data === 'string' ? JSON.parse(data) : data);
    if (typeof cb === 'function') cb();
  }
  close(code) {
    this.closedWith = code ?? 1000;
    this.readyState = 3;
  }
}

function connect(options = {}) {
  FakeUpstream.instances = [];
  const client = new FakeClient();
  const cleanup = bridgeDeepgram(client, options, { WebSocketImpl: FakeUpstream, endpoint: 'wss://fake-deepgram.test/v1/listen' });
  return { client, cleanup, upstream: FakeUpstream.instances[0] };
}

describe('deepgramParams', () => {
  it('pins raw PCM only for the pcm16 format', () => {
    const pcm = deepgramParams({ format: 'pcm16' });
    expect(pcm.get('encoding')).toBe('linear16');
    expect(pcm.get('sample_rate')).toBe('16000');
    expect(pcm.get('model')).toBe('nova-3');
    expect(pcm.get('interim_results')).toBe('true');

    const container = deepgramParams({});
    expect(container.has('encoding')).toBe(false);
    expect(container.has('sample_rate')).toBe(false);
  });

  it('validates language and keeps spoken fillers', () => {
    expect(deepgramParams({ language: 'en-GB' }).get('language')).toBe('en-GB');
    expect(deepgramParams({ language: '../../etc' }).get('language')).toBe('en-US');
    expect(deepgramParams({}).get('filler_words')).toBe('true');
  });
});

describe('bridgeDeepgram', () => {
  it('buffers audio arriving before the upstream opens and flushes in order', () => {
    const { client, upstream, cleanup } = connect({ format: 'pcm16' });
    expect(upstream.url).toContain('encoding=linear16');
    // Key stays server-side: it is only in the upstream handshake header.
    expect(upstream.options.headers.Authorization).toBe('Token test-key-never-sent-to-a-real-socket');

    client.emit('message', Buffer.from('chunk-1'), true);
    client.emit('message', Buffer.from('chunk-2'), true);
    client.emit('message', Buffer.from(JSON.stringify({ type: 'finalize' })), false);
    expect(upstream.sent).toEqual([]);

    upstream.open();
    expect(upstream.sent.map((d) => (typeof d === 'string' ? d : d.toString()))).toEqual([
      'chunk-1',
      'chunk-2',
      JSON.stringify({ type: 'Finalize' }),
    ]);
    expect(client.sent).toContainEqual({ type: 'ready', provider: 'deepgram' });
    cleanup();
  });

  it('forwards Deepgram results wrapped for the browser', () => {
    const { client, upstream, cleanup } = connect({});
    upstream.open();
    const payload = { type: 'Results', is_final: false, channel: { alternatives: [{ transcript: 'hello' }] } };
    upstream.message(payload);
    expect(client.sent).toContainEqual({ type: 'deepgram', payload });
    cleanup();
  });

  it('notifies and closes the browser socket when the upstream drops', () => {
    const { client, upstream, cleanup } = connect({});
    upstream.open();
    upstream.close();
    expect(client.sent).toContainEqual({ type: 'upstream_closed' });
    expect(client.closedWith).toBe(1011);
    cleanup();
  });

  it('reports a provider error instead of hanging when the handshake fails', () => {
    const { client, upstream, cleanup } = connect({});
    upstream.close(); // never opened
    const messages = client.sent.map((m) => m.type);
    expect(messages).toContain('error');
    expect(client.closedWith).toBe(1011);
    cleanup();
  });

  it('caps pre-open buffering instead of growing without bound', () => {
    const { client, upstream, cleanup } = connect({});
    for (let i = 0; i < 650; i += 1) client.emit('message', Buffer.from([i % 256]), true);
    upstream.open();
    expect(upstream.sent.length).toBe(600);
    cleanup();
  });

  it('notifies the browser exactly once when upstream errors then closes', () => {
    FakeUpstream.instances = [];
    // Client whose send callback is deferred (like a real socket): without
    // the notify-once guard, error+close would queue two error messages.
    class SlowHandshakeClient extends FakeClient {
      send(data, cb) {
        this.sent.push(typeof data === 'string' ? JSON.parse(data) : data);
        this.pendingCallback = cb;
      }
    }
    const client = new SlowHandshakeClient();
    const cleanup = bridgeDeepgram(client, {}, { WebSocketImpl: FakeUpstream, endpoint: 'wss://fake-deepgram.test/v1/listen' });
    const upstream = FakeUpstream.instances[0];
    upstream.open();
    client.sent.length = 0;
    upstream.fail(new Error('boom'));
    upstream.close();
    const errors = client.sent.filter((m) => m.type === 'error');
    expect(errors).toHaveLength(1);
    cleanup();
  });

  it('cleanup sends CloseStream exactly once', () => {
    const { upstream, cleanup } = connect({});
    upstream.open();
    cleanup();
    cleanup();
    const closeStreams = upstream.sent.filter((d) => d === JSON.stringify({ type: 'CloseStream' }));
    expect(closeStreams.length).toBe(1);
  });
});
