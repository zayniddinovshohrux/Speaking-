import mongoose from 'mongoose';

const { Schema } = mongoose;

export const SUBMISSION_STATUS = ['draft', 'submitted', 'in_review', 'graded', 'returned', 'archived'];
export const GRAMMAR_STATE = ['pending', 'done', 'failed', 'skipped'];

const segmentSchema = new Schema(
  {
    text: { type: String, required: true },
    isFinal: { type: Boolean, default: true },
    startMs: { type: Number, default: 0 },
    endMs: { type: Number, default: 0 },
    confidence: { type: Number, default: null },
    edited: { type: Boolean, default: false },
  },
  { _id: false },
);

const submissionSchema = new Schema(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    assignedTeacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    reviewerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    taskId: { type: Schema.Types.ObjectId, ref: 'SpeakingTask', default: null, index: true },
    title: { type: String, default: '', maxlength: 140 },
    prompt: { type: String, default: '', maxlength: 2000 },
    clientRef: { type: String, required: true, index: true },
    transcriptSegments: { type: [segmentSchema], default: [] },
    originalTranscript: { type: String, default: '', maxlength: 20000 },
    editedTranscript: { type: String, default: null, maxlength: 20000 },
    transcriptSource: { type: String, enum: ['deepgram', 'browser', 'manual'], default: 'browser' },
    transcriptEditedByStudent: { type: Boolean, default: false },
    recognitionConfidence: { type: Number, default: null },
    speechProvider: { type: String, default: 'browser' },
    language: { type: String, default: 'en-US' },
    audio: {
      key: { type: String, default: null },
      mimeType: { type: String, default: null },
      sizeBytes: { type: Number, default: 0 },
      durationMs: { type: Number, default: 0 },
      retentionUntil: { type: Date, default: null },
      deletedAt: { type: Date, default: null },
    },
    grammarState: { type: String, enum: GRAMMAR_STATE, default: 'pending', index: true },
    grammarError: { type: String, default: null },
    grammarProvider: { type: String, default: null },
    grammarRunAt: { type: Date, default: null },
    automatedFindingCount: { type: Number, default: 0 },
    teacherFindingCount: { type: Number, default: 0 },
    status: { type: String, enum: SUBMISSION_STATUS, default: 'draft', index: true },
    submittedAt: { type: Date, default: null, index: true },
    reviewedAt: { type: Date, default: null },
    gradedAt: { type: Date, default: null },
    returnedAt: { type: Date, default: null },
    returnReason: { type: String, default: null },
    isDemo: { type: Boolean, default: false, index: true },
  },
  { timestamps: true },
);

// Idempotency: one draft per student per client reference. Prevents double submits.
submissionSchema.index({ tenantId: 1, studentId: 1, clientRef: 1 }, { unique: true });
submissionSchema.index({ tenantId: 1, assignedTeacherId: 1, status: 1, submittedAt: -1 });
submissionSchema.index({ tenantId: 1, studentId: 1, submittedAt: -1 });

export const SpeakingSubmission = mongoose.model('SpeakingSubmission', submissionSchema);
