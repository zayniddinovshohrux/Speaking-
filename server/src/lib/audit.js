import { AuditLog } from '../models/Review.js';

export async function audit(req, action, { targetType = '', targetId = '', metadata = {} } = {}) {
  try {
    const user = req.user || {};
    await AuditLog.create({
      tenantId: user.tenantId || null,
      actorId: user._id || null,
      actorRole: user.role || '',
      action,
      targetType,
      targetId: String(targetId || ''),
      metadata,
      ip: req.ip || '',
      requestId: req.id || '',
    });
  } catch (err) {
    req.log?.warn?.({ err }, 'audit_write_failed');
  }
}
