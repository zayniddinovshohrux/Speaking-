import { WebSocketServer } from 'ws';
import { verifyAccessToken, ACCESS_COOKIE } from '../lib/tokens.js';
import { User } from '../models/User.js';
import { Tenant } from '../models/Tenant.js';
import { bridgeDeepgram } from '../services/speech.js';
import { logger } from '../lib/logger.js';

function parseCookies(header = '') {
  return Object.fromEntries(
    header
      .split(';')
      .map((p) => p.trim().split('='))
      .filter(([k, v]) => k && v !== undefined)
      .map(([k, v]) => [k, decodeURIComponent(v)]),
  );
}

/**
 * /ws/speech — authenticated live transcription bridge.
 * The browser streams audio chunks; the server relays them to the configured
 * provider. Without a provider it answers with a clear "not configured" event
 * so the client can fall back to local browser recognition.
 */
export function attachSpeechSocket(server) {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/ws/speech') return;
    try {
      const cookies = parseCookies(req.headers.cookie || '');
      const claims = verifyAccessToken(cookies[ACCESS_COOKIE]);
      const user = await User.findById(claims.sub).select('+sessionEpoch');
      if (!user || user.accountStatus !== 'active' || user.role !== 'student') throw new Error('unauthorized');
      // Mirror the HTTP authenticate middleware: a signed-out session
      // (sessionEpoch bumped) must not keep a live speech socket either.
      if (claims.epoch !== undefined && claims.epoch !== (user.sessionEpoch || 0)) throw new Error('unauthorized');
      if (String(claims.role) !== String(user.role)) throw new Error('unauthorized');
      if (String(claims.tenantId || '') !== String(user.tenantId || '')) throw new Error('unauthorized');
      if (user.tenantId) {
        const tenant = await Tenant.findById(user.tenantId);
        if (!tenant || tenant.status !== 'active') throw new Error('tenant_inactive');
        if (!tenant.features.grammarDetection && false) throw new Error('disabled');
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.user = { id: String(user._id), tenantId: String(user.tenantId) };
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const language = url.searchParams.get('language') || undefined;
    // Only the exact PCM marker is honoured; anything else means the client
    // is sending MediaRecorder container chunks (fallback path).
    const format = url.searchParams.get('format') === 'pcm16' ? 'pcm16' : undefined;
    logger.info({ userId: ws.user.id }, 'speech_socket_open');
    const cleanup = bridgeDeepgram(ws, { language, format });
    ws.on('close', () => {
      cleanup();
      logger.info({ userId: ws.user.id }, 'speech_socket_closed');
    });
    ws.on('error', () => cleanup());
  });

  return wss;
}
