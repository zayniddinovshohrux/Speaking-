import mongoose from 'mongoose';

const { Schema } = mongoose;

export const ROLES = ['student', 'teacher', 'center_admin', 'super_admin'];
export const ACCOUNT_STATUS = ['active', 'suspended', 'pending'];

const userSchema = new Schema(
  {
    // super_admin accounts have no tenant. Everyone else is strictly tenant-bound.
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', index: true, default: null },
    firstName: { type: String, required: true, trim: true, maxlength: 60 },
    // Demo learners are labelled "Oquvchi1"…"Oquvchi7" and have no surname, so
    // lastName is optional. Real accounts always supply one (validated at the API).
    lastName: { type: String, trim: true, maxlength: 60, default: '' },
    // Optional label shown instead of "first last". Used by demo accounts whose
    // whole public name is a single word.
    displayName: { type: String, trim: true, maxlength: 60, default: '' },
    username: { type: String, required: true, trim: true, minlength: 3, maxlength: 32 },
    usernameLower: { type: String, required: true, unique: true, index: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, required: true, index: true },
    // A centre admin who also teaches. Keeps one role (and its admin powers)
    // while granting teacher access: review queue, grading, tasks and chat.
    teaches: { type: Boolean, default: false },
    accountStatus: { type: String, enum: ACCOUNT_STATUS, default: 'active', index: true },
    mustChangePassword: { type: Boolean, default: false },
    appearance: { type: String, enum: ['light', 'dark', 'system'], default: 'light' },
    // Desktop sidebar: 'default' = always expanded, 'minimal' = icon rail
    // that expands on hover/focus.
    sidebarMode: { type: String, enum: ['default', 'minimal'], default: 'minimal' },
    preferences: {
      grammarDetection: { type: Boolean, default: true },
      motivationalQuotes: { type: Boolean, default: true },
      notifyNewMessages: { type: Boolean, default: true },
      notifyGrades: { type: Boolean, default: true },
      // Master mute: when true no new notifications are created or pushed.
      // Existing notification documents are left untouched.
      notificationsMuted: { type: Boolean, default: false },
    },
    studentProfile: {
      level: { type: String, default: 'A2' },
      primaryTeacherId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
      joinedAt: { type: Date, default: Date.now },
    },
    teacherProfile: {
      headline: { type: String, default: '', maxlength: 140 },
      bio: { type: String, default: '', maxlength: 1000 },
      availability: { type: String, default: '' },
    },
    isDemo: { type: Boolean, default: false, index: true },
    // Incremented on logout / password change to invalidate issued access tokens.
    sessionEpoch: { type: Number, default: 0, select: false },
    lastLoginAt: { type: Date, default: null },
    failedLoginCount: { type: Number, default: 0, select: false },
    lockedUntil: { type: Date, default: null, select: false },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

userSchema.index({ tenantId: 1, role: 1, accountStatus: 1 });
userSchema.index({ tenantId: 1, lastName: 1, firstName: 1 });
userSchema.index({ tenantId: 1, 'studentProfile.primaryTeacherId': 1 });

userSchema.virtual('fullName').get(function fullName() {
  return this.displayName || `${this.firstName} ${this.lastName}`.trim();
});

export function publicUser(user) {
  if (!user) return null;
  const u = user.toObject ? user.toObject({ virtuals: true }) : user;
  return {
    id: u._id,
    tenantId: u.tenantId,
    firstName: u.firstName,
    lastName: u.lastName,
    fullName: u.displayName || `${u.firstName} ${u.lastName}`.trim(),
    username: u.username,
    role: u.role,
    teaches: u.role === 'teacher' || (u.role === 'center_admin' && u.teaches === true),
    accountStatus: u.accountStatus,
    mustChangePassword: u.mustChangePassword,
    appearance: u.appearance,
    sidebarMode: u.sidebarMode || 'minimal',
    preferences: u.preferences,
    studentProfile: u.studentProfile,
    teacherProfile: u.teacherProfile,
    isDemo: u.isDemo,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
  };
}

export const User = mongoose.model('User', userSchema);
