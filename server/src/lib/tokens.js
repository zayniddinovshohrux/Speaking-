import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { RefreshToken } from '../models/Review.js';

export const ACCESS_COOKIE = 'sp_at';
export const REFRESH_COOKIE = 'sp_rt';

const cookieBase = {
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
};

// `secure` follows the actual request, not NODE_ENV: the same build has to work
// over http://localhost for local demos and over https:// on a hosted demo. The
// proxy is trusted in app.js, so res.req.secure is accurate behind TLS.
function secureFor(res) {
  const req = res.req;
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
  return Boolean(req?.secure || proto === 'https' || env.APP_ORIGIN?.startsWith('https://'));
}

export function signAccessToken(user, epoch) {
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      tenantId: user.tenantId ? String(user.tenantId) : null,
      epoch: epoch ?? user.sessionEpoch ?? 0,
      jti: crypto.randomUUID(),
    },
    env.ACCESS_TOKEN_SECRET,
    { expiresIn: `${env.ACCESS_TOKEN_TTL_MIN}m` },
  );
}

export function verifyAccessToken(token) {
  return jwt.verify(token, env.ACCESS_TOKEN_SECRET, { algorithms: ['HS256'] });
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function issueRefreshToken(user, { familyId, userAgent = '' } = {}) {
  const token = crypto.randomBytes(48).toString('base64url');
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 864e5);
  await RefreshToken.create({
    userId: user._id,
    tokenHash: hashToken(token),
    familyId: familyId || crypto.randomUUID(),
    expiresAt,
    userAgent: userAgent.slice(0, 200),
  });
  return { token, expiresAt };
}

export function setAuthCookies(res, { accessToken, refreshToken, refreshExpiresAt }) {
  const base = { ...cookieBase, secure: secureFor(res) };
  res.cookie(ACCESS_COOKIE, accessToken, { ...base, maxAge: env.ACCESS_TOKEN_TTL_MIN * 60_000 });
  if (refreshToken) {
    res.cookie(REFRESH_COOKIE, refreshToken, { ...base, maxAge: refreshExpiresAt.getTime() - Date.now() });
  }
}

export function clearAuthCookies(res) {
  const base = { ...cookieBase, secure: secureFor(res) };
  res.clearCookie(ACCESS_COOKIE, base);
  res.clearCookie(REFRESH_COOKIE, base);
}
