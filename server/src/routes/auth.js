import { z } from 'zod';
import { Router } from 'express';
import { User, publicUser } from '../models/User.js';
import { Tenant } from '../models/Tenant.js';
import { RefreshToken, AuditLog } from '../models/Review.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import {
  signAccessToken,
  issueRefreshToken,
  setAuthCookies,
  clearAuthCookies,
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  hashToken,
  verifyAccessToken,
} from '../lib/tokens.js';
import { loginSchema, signupSchema, passwordChangeSchema } from '../validators/schemas.js';
import { authenticate } from '../middleware/auth.js';
import { asyncHandler, badRequest, unauthorized, conflict, notFound } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { rateLimit } from '../middleware/rateLimit.js';

const router = Router();

const loginLimiter = rateLimit({ windowMs: 10 * 60_000, max: 20, keyPrefix: 'login', skipSuccessfulRequests: true, message: 'Too many sign-in attempts. Try again in a few minutes.' });
const signupLimiter = rateLimit({ windowMs: 60 * 60_000, max: 20, keyPrefix: 'signup', skipSuccessfulRequests: true, message: 'Too many sign-up attempts. Try again later.' });

async function sessionPayload(user, tenant) {
  return {
    user: publicUser(user),
    tenant: tenant ? tenant.publicProfile() : null,
    features: {
      grammarDetection: tenant ? tenant.features.grammarDetection : true,
      quotes: tenant ? tenant.features.quotes : true,
      groups: tenant ? tenant.features.groups : false,
      analytics: tenant ? tenant.features.analytics : true,
      teacherCorrections: tenant ? tenant.features.teacherCorrections : true,
    },
    limits: {
      // IELTS band scale is fixed at 0–9 regardless of legacy tenant data.
      gradingScaleMin: 0,
      gradingScaleMax: 9,
      allowDecimalGrades: tenant?.settings.allowDecimalGrades ?? true,
      maxRecordingSeconds: tenant?.settings.maxRecordingSeconds ?? 600,
      minRecordingSeconds: tenant?.settings.minRecordingSeconds ?? 5,
      audioRetentionDays: tenant?.settings.audioRetentionDays ?? 90,
      rubricEnabled: tenant?.settings.rubricEnabled ?? false,
      rubricCriteria: tenant?.settings.rubricCriteria ?? [],
    },
  };
}

router.post(
  '/signup',
  signupLimiter,
  asyncHandler(async (req, res) => {
    const input = signupSchema.parse(req.body);
    // Codes are issued uppercase, but match case-insensitively (anchored,
    // escaped) so a code stored or typed in any case still matches.
    const code = input.enrollmentCode.trim().toUpperCase();
    const escapedCode = code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const tenant = await Tenant.findOne({ 'settings.studentEnrollmentCode': new RegExp(`^${escapedCode}$`, 'i'), status: 'active' });
    if (!tenant) throw badRequest('That enrollment code is not valid for an active learning center.', { enrollmentCode: 'Check the code with your learning center.' });

    const usernameLower = input.username.toLowerCase();
    const exists = await User.exists({ usernameLower });
    if (exists) throw conflict('That username is already taken.', 'username_taken');

    const user = await User.create({
      tenantId: tenant._id,
      firstName: input.firstName,
      lastName: input.lastName,
      username: input.username,
      usernameLower,
      passwordHash: await hashPassword(input.password),
      role: 'student',
      appearance: input.appearance,
      preferences: { grammarDetection: tenant.features.grammarDetection, motivationalQuotes: tenant.features.quotes },
      accountStatus: tenant.settings.requireTeacherApprovalForStudentSignup ? 'pending' : 'active',
    });
    await audit({ user, ip: req.ip, id: req.id }, 'auth.signup', { targetType: 'User', targetId: user._id });

    if (user.accountStatus !== 'active') {
      return res.status(201).json({ pending: true, message: 'Your account was created and is waiting for your learning center to activate it.' });
    }

    const accessToken = signAccessToken(user, user.sessionEpoch || 0);
    const refresh = await issueRefreshToken(user, { userAgent: req.get('user-agent') });
    setAuthCookies(res, { accessToken, refreshToken: refresh.token, refreshExpiresAt: refresh.expiresAt });
    res.status(201).json(await sessionPayload(user, tenant));
  }),
);

router.post(
  '/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    const input = loginSchema.parse(req.body);
    const user = await User.findOne({ usernameLower: input.username.toLowerCase() }).select('+passwordHash +failedLoginCount +lockedUntil +sessionEpoch');
    // Generic message: never reveal whether the username exists.
    const reject = () => {
      const err = unauthorized('Incorrect username or password.');
      err.code = 'invalid_credentials';
      throw err;
    };
    if (!user) {
      await hashPassword('timing-equalizer');
      reject();
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw unauthorized('Too many failed attempts. This account is locked for 15 minutes.');
    }
    const ok = await verifyPassword(user.passwordHash, input.password);
    if (!ok) {
      const failed = (user.failedLoginCount || 0) + 1;
      await User.updateOne(
        { _id: user._id },
        { $set: { failedLoginCount: failed, lockedUntil: failed >= 8 ? new Date(Date.now() + 15 * 60_000) : null } },
      );
      reject();
    }
    if (user.accountStatus !== 'active') throw unauthorized('This account is not active yet. Contact your learning center.');
    const tenant = user.tenantId ? await Tenant.findById(user.tenantId) : null;
    if (user.tenantId && !tenant) throw unauthorized('Your learning center is unavailable.');
    if (tenant && tenant.status !== 'active') throw unauthorized('Your learning center is currently suspended.');

    await User.updateOne({ _id: user._id }, { $set: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
    user.failedLoginCount = 0;
    user.lockedUntil = null;

    const accessToken = signAccessToken(user, user.sessionEpoch || 0);
    const refresh = await issueRefreshToken(user, { userAgent: req.get('user-agent') });
    setAuthCookies(res, { accessToken, refreshToken: refresh.token, refreshExpiresAt: refresh.expiresAt });
    await audit({ user, ip: req.ip, id: req.id }, 'auth.login', { targetType: 'User', targetId: user._id });
    res.json(await sessionPayload(user, tenant));
  }),
);

/** Cheap session probe used by the client on load. Never throws for anonymous. */
router.get(
  '/session',
  asyncHandler(async (req, res) => {
    let claims = null;
    const token = req.cookies?.[ACCESS_COOKIE];
    if (token) {
      try {
        claims = verifyAccessToken(token);
      } catch {
        claims = null;
      }
    }
    if (!claims) {
      // Try silent refresh so a 15-minute access token does not log people out.
      const rt = req.cookies?.[REFRESH_COOKIE];
      if (!rt) return res.json({ authenticated: false });
      const stored = await RefreshToken.findOne({ tokenHash: hashToken(rt), revokedAt: null, expiresAt: { $gt: new Date() } });
      if (!stored) {
        clearAuthCookies(res);
        return res.json({ authenticated: false });
      }
      const user = await User.findById(stored.userId).select('+sessionEpoch');
      if (!user || user.accountStatus !== 'active') return res.json({ authenticated: false });
      const accessToken = signAccessToken(user, user.sessionEpoch || 0);
      setAuthCookies(res, { accessToken });
      claims = verifyAccessToken(accessToken);
    }
    const user = await User.findById(claims.sub);
    if (!user) return res.json({ authenticated: false });
    const tenant = user.tenantId ? await Tenant.findById(user.tenantId) : null;
    res.json({ authenticated: true, ...(await sessionPayload(user, tenant)) });
  }),
);

router.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    const rt = req.cookies?.[REFRESH_COOKIE];
    if (!rt) throw unauthorized();
    const stored = await RefreshToken.findOne({ tokenHash: hashToken(rt) });
    if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
      if (stored) await RefreshToken.updateMany({ familyId: stored.familyId }, { $set: { revokedAt: new Date() } });
      clearAuthCookies(res);
      throw unauthorized('Please sign in again.');
    }
    const user = await User.findById(stored.userId).select('+sessionEpoch');
    if (!user || user.accountStatus !== 'active') throw unauthorized();
    // Rotate: revoke the presented token, issue a new one in the same family.
    const next = await issueRefreshToken(user, { familyId: stored.familyId, userAgent: req.get('user-agent') });
    await RefreshToken.updateOne({ _id: stored._id }, { $set: { revokedAt: new Date(), replacedBy: next.token.slice(0, 12) } });
    setAuthCookies(res, { accessToken: signAccessToken(user, user.sessionEpoch || 0), refreshToken: next.token, refreshExpiresAt: next.expiresAt });
    const tenant = user.tenantId ? await Tenant.findById(user.tenantId) : null;
    res.json(await sessionPayload(user, tenant));
  }),
);

router.post(
  '/logout',
  asyncHandler(async (req, res) => {
    const rt = req.cookies?.[REFRESH_COOKIE];
    let userId = null;
    if (rt) {
      const stored = await RefreshToken.findOne({ tokenHash: hashToken(rt) });
      if (stored) {
        userId = stored.userId;
        await RefreshToken.updateMany({ familyId: stored.familyId }, { $set: { revokedAt: new Date() } });
      }
    }
    // Also invalidate any still-valid access token from this session.
    if (!userId) {
      const at = req.cookies?.[ACCESS_COOKIE];
      if (at) { try { userId = verifyAccessToken(at).sub; } catch { /* expired */ } }
    }
    if (userId) await User.updateOne({ _id: userId }, { $inc: { sessionEpoch: 1 } });
    clearAuthCookies(res);
    res.json({ ok: true });
  }),
);

router.post(
  '/password',
  authenticate,
  asyncHandler(async (req, res) => {
    const input = passwordChangeSchema.parse(req.body);
    const user = await User.findById(req.user._id).select('+passwordHash');
    const ok = await verifyPassword(user.passwordHash, input.currentPassword);
    if (!ok) throw badRequest('Your current password is incorrect.', { currentPassword: 'Incorrect password.' });
    user.passwordHash = await hashPassword(input.newPassword);
    user.mustChangePassword = false;
    await user.save();
    // Sign out other devices on password change, including their access tokens.
    await RefreshToken.updateMany({ userId: user._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
    await User.updateOne({ _id: user._id }, { $inc: { sessionEpoch: 1 } });
    const epoch = (user.sessionEpoch || 0) + 1;
    const refresh = await issueRefreshToken(user, { userAgent: req.get('user-agent') });
    setAuthCookies(res, { accessToken: signAccessToken(user, epoch), refreshToken: refresh.token, refreshExpiresAt: refresh.expiresAt });
    await audit(req, 'auth.password_changed', { targetType: 'User', targetId: user._id });
    res.json({ ok: true });
  }),
);

/** Public tenant directory for the login/signup screen (name + branding only). */
router.get(
  '/tenants',
  asyncHandler(async (req, res) => {
    const tenants = await Tenant.find({ status: 'active' }).sort({ name: 1 });
    res.json({ items: tenants.map((t) => t.publicProfile()) });
  }),
);

router.get(
  '/tenants/:slug',
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findOne({ slug: req.params.slug, status: 'active' });
    if (!tenant) throw notFound('Learning center not found.');
    res.json(tenant.publicProfile());
  }),
);

export default router;
