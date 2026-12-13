import { User } from '../models/User.js';
import { Tenant } from '../models/Tenant.js';
import { verifyAccessToken, ACCESS_COOKIE } from '../lib/tokens.js';
import { unauthorized, forbidden } from '../lib/http.js';
import { asyncHandler } from '../lib/http.js';

/**
 * Authenticate from the HttpOnly access cookie (or Bearer for API clients).
 * Always reloads the user and tenant from the database: a stale token can never
 * carry a revoked role, a suspended account, or a suspended tenant.
 */
export const authenticate = asyncHandler(async (req, _res, next) => {
  const bearer = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7)
    : null;
  const token = req.cookies?.[ACCESS_COOKIE] || bearer;
  if (!token) throw unauthorized();

  let claims;
  try {
    claims = verifyAccessToken(token);
  } catch {
    throw unauthorized('Your session has expired. Please sign in again.');
  }

  const user = await User.findById(claims.sub).select('+sessionEpoch');
  if (!user || user.accountStatus !== 'active') throw unauthorized('This account is not active.');

  // A signed-out session must not keep working: logout bumps sessionEpoch, which
  // invalidates every access token issued before it.
  if (claims.epoch !== undefined && claims.epoch !== (user.sessionEpoch || 0)) {
    throw unauthorized('You have been signed out. Please sign in again.');
  }

  // Token/DB mismatch means the role or tenant changed after the token was issued.
  if (String(user.role) !== String(claims.role)) throw unauthorized('Please sign in again.');
  if (String(user.tenantId || '') !== String(claims.tenantId || '')) throw unauthorized('Please sign in again.');

  let tenant = null;
  if (user.tenantId) {
    tenant = await Tenant.findById(user.tenantId);
    if (!tenant) throw forbidden('Your learning center is no longer available.');
    if (tenant.status !== 'active') throw forbidden('Your learning center is currently suspended.');
  }

  req.user = user;
  req.tenant = tenant;
  req.tenantId = user.tenantId || null;
  next();
});

export const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (!roles.includes(req.user.role)) return next(forbidden());
  return next();
};

export const requireTenant = (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (!req.user.tenantId || !req.tenant) return next(forbidden('A learning center is required for this action.'));
  return next();
};

/**
 * Wrap a tenant-scoped query filter. Extra conditions are nested under $and so a
 * caller-supplied object can never overwrite or smuggle the tenantId constraint.
 */
export function tenantFilter(req, extra = {}) {
  if (!req.tenantId) throw forbidden('Tenant context required');
  const keys = Object.keys(extra);
  if (keys.length === 0) return { tenantId: req.tenantId };
  return { $and: [{ tenantId: req.tenantId }, extra] };
}
