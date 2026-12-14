import { User } from '../models/User.js';
import { hashPassword } from '../lib/password.js';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { audit } from '../lib/audit.js';
import { username as usernameSchema, password as passwordSchema } from '../validators/schemas.js';

/**
 * Production-safe creation of the FIRST super admin from environment
 * variables. This is deliberately not the dev seed: it never deletes or
 * overwrites anything, never resets an existing password, and is a no-op
 * once any super admin exists. Safe to run any number of times.
 *
 * Returns a status string instead of throwing for expected conditions:
 *   'created'         — account created
 *   'exists'          — a super admin already exists; nothing changed
 *   'not_configured'  — SUPER_ADMIN_USERNAME/PASSWORD not set
 *   'invalid_config'  — env credentials fail the normal username/password policy
 *   'username_taken'  — username belongs to a non-super-admin account; untouched
 *
 * The password is only ever passed to hashPassword; it is never logged.
 * `overrides` exists for tests; production callers pass nothing and the
 * values come from env.
 */
export async function bootstrapSuperAdmin(overrides = {}) {
  const usernameRaw = 'username' in overrides ? overrides.username : env.SUPER_ADMIN_USERNAME;
  const password = 'password' in overrides ? overrides.password : env.SUPER_ADMIN_PASSWORD;

  if (await User.exists({ role: 'super_admin' })) {
    logger.info('super_admin_bootstrap_skipped: a super admin already exists');
    return { status: 'exists' };
  }

  if (!usernameRaw || !password) {
    logger.warn('super_admin_bootstrap_skipped: SUPER_ADMIN_USERNAME/SUPER_ADMIN_PASSWORD are not set');
    return { status: 'not_configured' };
  }

  const parsedUsername = usernameSchema.safeParse(String(usernameRaw).trim());
  if (!parsedUsername.success) {
    logger.error({ issues: parsedUsername.error.flatten().fieldErrors }, 'super_admin_bootstrap_invalid_username');
    return { status: 'invalid_config' };
  }
  const parsedPassword = passwordSchema.safeParse(password);
  if (!parsedPassword.success) {
    logger.error({ issues: parsedPassword.error.flatten().fieldErrors }, 'super_admin_bootstrap_invalid_password');
    return { status: 'invalid_config' };
  }

  const username = parsedUsername.data;
  const usernameLower = username.toLowerCase();
  if (await User.exists({ usernameLower })) {
    // Somebody else's account (student/teacher/admin). Never overwrite it:
    // silently taking it over would be a privilege-escalation path.
    logger.error({ username }, 'super_admin_bootstrap_username_taken_by_another_account');
    return { status: 'username_taken' };
  }

  try {
    const user = await User.create({
      tenantId: null,
      firstName: ('firstName' in overrides ? overrides.firstName : env.SUPER_ADMIN_FIRST_NAME) || 'Platform',
      lastName: ('lastName' in overrides ? overrides.lastName : env.SUPER_ADMIN_LAST_NAME) || 'Administrator',
      username,
      usernameLower,
      passwordHash: await hashPassword(password),
      role: 'super_admin',
      accountStatus: 'active',
      isDemo: false,
    });
    await audit({ user, ip: '', id: '' }, 'auth.super_admin_bootstrapped', { targetType: 'User', targetId: user._id });
    logger.info({ username }, 'super_admin_bootstrapped');
    return { status: 'created', userId: String(user._id) };
  } catch (err) {
    // Lost a race with a concurrent boot: the unique usernameLower index
    // rejected the second insert. Treat as "already exists", not a crash.
    if (err?.code === 11000) {
      logger.info('super_admin_bootstrap_skipped: concurrent bootstrap created the account first');
      return { status: 'exists' };
    }
    throw err;
  }
}
