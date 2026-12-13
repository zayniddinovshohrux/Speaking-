import { describe, it, expect, afterAll, afterEach } from 'vitest';
import http from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';

// End-to-end pipeline test over real sockets: browser-client <-> real bridge
// (bridgeDeepgram) <-> fake Deepgram server speaking the Nova-3 protocol.
// This exercises framing, buffering, finalize, and drop propagation through
// the actual `ws` implementation — the parts unit fakes cannot prove.
// (A live Deepgram run needs a real API key + microphone, unavailable here.)

const ORIGINAL_ENV = {
  SPEECH_PROVIDER: process.env.SPEECH_PROVIDER,
  DEEPGRAM_API_KEY: process.env.DEEPGRAM_API_KEY,
};
process.env.SPEECH_PROVIDER = 'deepgram';
process.env.DEEPGRAM_API_KEY = 'pipeline-test-key';
const { bridgeDeepgram } = await import('../server/src/services/speech.js');

afterAll(() => {
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const servers = [];
const clients = [];

function listenHttp(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function listenWs(wss) {
  // A ws server created with a port binds itself; wait for its event.
  if (wss.address()?.port) return Promise.resolve(wss.address().port);
  return new Promise((resolve) => wss.once('listening', () => resolve(wss.address().port)));
}

/** Fake Deepgram: records handshake, replies per the Nova-3 message shapes. */
async function startFakeDeepgram(behavior = {}) {
  const received = { connections: [], binary: [], texts: [] };
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  servers.push(wss);
  wss.on('connection', (ws, req) => {
    received.connections.push({ url: req.url, authorization: req.headers.authorization });
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        received.binary.push(data.toString());
        behavior.onBinary?.(ws, data, isBinary);
      } else {
        received.texts.push(data.toString());
        behavior.onText?.(ws, data.toString());
      }
    });
  });
  const port = await listenWs(wss);
  return { port, received, wss };
}

/** Real bridge of this app, wired exactly like sockets/speech.js does. */
async function startBridge(endpoint) {
  const server = http.createServer();
  servers.push(server);
  const wss = new WebSocketServer({ noServer: true });
  servers.push(wss);
  server.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      const cleanup = bridgeDeepgram(ws, { format: 'pcm16', language: 'en-US' }, { WebSocketImpl: WebSocket, endpoint });
      ws.on('close', cleanup);
    });
  });
  const port = await listenHttp(server);
  return port;
}

function connectClient(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/speech?format=pcm16&language=en-US`);
    clients.push(ws);
    const messages = [];
    ws.on('message', (data) => messages.push(JSON.parse(data.toString())));
    ws.on('open', () => resolve({ ws, messages }));
    ws.on('error', reject);
  });
}

async function waitFor(predicate, label) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

afterEach(async () => {
  for (const c of clients.splice(0)) { try { c.terminate(); } catch { /* test teardown */ } }
  for (const s of servers.splice(0)) {
    try { s.close(); } catch { /* test teardown */ }
    if (typeof s.closeAllConnections === 'function') { try { s.closeAllConnections(); } catch { /* test teardown */ } }
  }
});

const dgResult = (over) => ({
  type: 'Results', start: 0, duration: 1.2, is_final: false, speech_final: false,
  channel: { alternatives: [{ transcript: 'hello wor', confidence: 0.9 }] },
  ...over,
});

describe('speech pipeline (real sockets, fake Deepgram)', () => {
  it('streams PCM to Deepgram and returns interim, final, and finalize completion', async () => {
    const dg = await startFakeDeepgram({
      onBinary(ws, _data, _isBinary) {
        if (dg.received.binary.length === 1) {
          ws.send(JSON.stringify(dgResult({})));
        }
      },
      onText(ws, text) {
        if (JSON.parse(text).type === 'Finalize') {
          ws.send(JSON.stringify(dgResult({
            is_final: true, speech_final: true,
            channel: { alternatives: [{ transcript: 'hello world.', confidence: 0.99 }] },
          })));
          ws.send(JSON.stringify({ from_finalize: true }));
        }
      },
    });
    const bridgePort = await startBridge(`ws://127.0.0.1:${dg.port}/v1/listen`);
    const { ws, messages } = await connectClient(bridgePort);

    ws.send(Buffer.from('pcm-frame-one'));
    ws.send(Buffer.from('pcm-frame-two'));

    await waitFor(() => messages.some((m) => m.type === 'ready'), 'ready');
    await waitFor(() => messages.some((m) => m.type === 'deepgram' && m.payload.is_final === false), 'interim');

    ws.send(JSON.stringify({ type: 'finalize' }));
    await waitFor(() => messages.some((m) => m.type === 'deepgram' && m.payload.speech_final === true), 'final');
    await waitFor(() => messages.some((m) => m.type === 'deepgram' && m.payload.from_finalize === true), 'from_finalize');

    // Provider-side assertions: key only in the server handshake header,
    // raw PCM frames arrived intact, params pin linear16/16kHz.
    expect(dg.received.connections).toHaveLength(1);
    expect(dg.received.connections[0].authorization).toBe('Token pipeline-test-key');
    const url = new URL(dg.received.connections[0].url, 'http://localhost');
    expect(url.searchParams.get('encoding')).toBe('linear16');
    expect(url.searchParams.get('sample_rate')).toBe('16000');
    expect(url.searchParams.get('model')).toBe('nova-3');
    expect(url.searchParams.get('interim_results')).toBe('true');
    expect(dg.received.binary).toEqual(['pcm-frame-one', 'pcm-frame-two']);
    expect(dg.received.texts).toContain(JSON.stringify({ type: 'Finalize' }));
  });

  it('propagates an upstream drop to the browser client instead of hanging', async () => {
    const dg = await startFakeDeepgram({
      onBinary(ws) { ws.terminate(); },
    });
    const bridgePort = await startBridge(`ws://127.0.0.1:${dg.port}/v1/listen`);
    const { ws, messages } = await connectClient(bridgePort);

    let closeCode = null;
    ws.on('close', (code) => { closeCode = code; });
    ws.send(Buffer.from('pcm-before-drop'));

    await waitFor(() => closeCode === 1011, 'client closed with 1011');
    expect(messages.some((m) => m.type === 'upstream_closed' || m.type === 'error')).toBe(true);
  });
});
