import mongoose from 'mongoose';

const { Schema } = mongoose;

export const FINDING_SOURCE = ['ai', 'teacher'];
export const SEVERITIES = ['low', 'medium', 'high'];

const findingSchema = new Schema(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    submissionId: { type: Schema.Types.ObjectId, ref: 'SpeakingSubmission', required: true, index: true },
    source: { type: String, enum: FINDING_SOURCE, required: true, default: 'ai' },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    category: { type: String, required: true, default: 'grammar' },
    ruleId: { type: String, default: '' },
    original: { type: String, required: true, maxlength: 500 },
    start: { type: Number, required: true, min: 0 },
    end: { type: Number, required: true, min: 0 },
    suggestion: { type: String, default: '', maxlength: 500 },
    explanation: { type: String, default: '', maxlength: 1500 },
    severity: { type: String, enum: SEVERITIES, default: 'medium' },
    confidence: { type: Number, default: 0.7, min: 0, max: 1 },
    dismissedByStudent: { type: Boolean, default: false },
    resolvedByTeacher: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
  },
  { timestamps: false },
);

findingSchema.index({ tenantId: 1, submissionId: 1, start: 1 });
findingSchema.index({ tenantId: 1, source: 1, category: 1 });

const gradeSchema = new Schema(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    submissionId: { type: Schema.Types.ObjectId, ref: 'SpeakingSubmission', required: true, unique: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    teacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    score: { type: Number, required: true },
    scoreScaleMin: { type: Number, required: true },
    scoreScaleMax: { type: Number, required: true },
    feedback: { type: String, default: '', maxlength: 4000 },
    rubric: {
      type: [
        {
          criterion: { type: String },
          score: { type: Number },
          comment: { type: String, maxlength: 500 },
          _id: false,
        },
      ],
      default: [],
    },
    gradedAt: { type: Date, default: Date.now, index: true },
    isDemo: { type: Boolean, default: false },
  },
  { timestamps: true },
);

gradeSchema.index({ tenantId: 1, studentId: 1, gradedAt: -1 });
gradeSchema.index({ tenantId: 1, teacherId: 1, gradedAt: -1 });

const conversationSchema = new Schema(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    teacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lastMessageAt: { type: Date, default: null, index: true },
    lastMessagePreview: { type: String, default: '', maxlength: 160 },
    unreadForStudent: { type: Number, default: 0 },
    unreadForTeacher: { type: Number, default: 0 },
    // submission ids referenced in this conversation, for quick context chips
    submissionRefs: [{ type: Schema.Types.ObjectId, ref: 'SpeakingSubmission' }],
  },
  { timestamps: true },
);

conversationSchema.index({ tenantId: 1, studentId: 1, teacherId: 1 }, { unique: true });

const MESSAGE_TYPES = ['text', 'audio', 'system_grade', 'system_submission'];

const messageSchema = new Schema(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    conversationId: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },
    senderId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    senderRole: { type: String, default: 'system' },
    type: { type: String, enum: MESSAGE_TYPES, default: 'text' },
    // Audio messages carry no text body; `content` stays a caption-sized
    // field (empty for voice notes) so existing readers keep working.
    content: { type: String, default: '', maxlength: 4000 },
    // Voice-note payload. `audioKey` is a storage key only — never exposed
    // to clients; playback goes through the authenticated chat audio route.
    audioKey: { type: String, default: null },
    audioMimeType: { type: String, default: '' },
    audioDurationMs: { type: Number, default: 0 },
    audioSizeBytes: { type: Number, default: 0 },
    audioRetentionUntil: { type: Date, default: null, index: true },
    submissionId: { type: Schema.Types.ObjectId, ref: 'SpeakingSubmission', default: null },
    readAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: false },
);

messageSchema.index({ conversationId: 1, createdAt: -1 });
messageSchema.index({ tenantId: 1, conversationId: 1, _id: -1 });

const notificationSchema = new Schema(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, required: true },
    title: { type: String, required: true },
    body: { type: String, default: '' },
    link: { type: String, default: '' },
    readAt: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: false },
);

notificationSchema.index({ userId: 1, readAt: 1, createdAt: -1 });

const quoteSchema = new Schema(
  {
    text: { type: String, required: true },
    author: { type: String, required: true },
    source: { type: String, required: true },
    verified: { type: Boolean, default: true },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

const auditSchema = new Schema(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', default: null, index: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    actorRole: { type: String, default: '' },
    action: { type: String, required: true, index: true },
    targetType: { type: String, default: '' },
    targetId: { type: String, default: '' },
    metadata: { type: Schema.Types.Mixed, default: {} },
    ip: { type: String, default: '' },
    requestId: { type: String, default: '' },
    createdAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: false },
);

const refreshTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    familyId: { type: String, required: true, index: true },
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    revokedAt: { type: Date, default: null },
    replacedBy: { type: String, default: null },
    userAgent: { type: String, default: '' },
  },
  { timestamps: true },
);

export const GrammarFinding = mongoose.model('GrammarFinding', findingSchema);
export const Grade = mongoose.model('Grade', gradeSchema);
export const Conversation = mongoose.model('Conversation', conversationSchema);
export const ChatMessage = mongoose.model('ChatMessage', messageSchema);
export const UserNotification = mongoose.model('UserNotification', notificationSchema);
export const Quote = mongoose.model('Quote', quoteSchema);
export const AuditLog = mongoose.model('AuditLog', auditSchema);
export const RefreshToken = mongoose.model('RefreshToken', refreshTokenSchema);
