import { SpeakingSubmission } from '../models/SpeakingSubmission.js';
import { GrammarFinding, Grade, Conversation, ChatMessage } from '../models/Review.js';
import { User } from '../models/User.js';
import { canTeacherAccessStudent } from './access.js';
import { notFound, forbidden } from '../lib/http.js';

/**
 * Load a submission and decide access from the authenticated user, never from
 * request parameters. Super admins can only reach content through an explicit
 * audited support action, which this helper does not grant.
 */
export async function loadSubmissionForUser(user, id, { withStudent = true } = {}) {
  const submission = await SpeakingSubmission.findById(id);
  if (!submission || String(submission.tenantId) !== String(user.tenantId)) throw notFound('Submission not found.');

  let allowed = false;
  if (user.role === 'student') allowed = String(submission.studentId) === String(user._id);
  else if (user.role === 'teacher')
    allowed = String(submission.assignedTeacherId) === String(user._id) || (await canTeacherAccessStudent(user.tenantId, user._id, submission.studentId));
  else if (user.role === 'center_admin') allowed = true;
  if (!allowed) throw notFound('Submission not found.');

  if (withStudent) await submission.populate('studentId', 'firstName lastName username studentProfile level');
  return submission;
}

export function submissionSummary(s) {
  const student = s.studentId && s.studentId.firstName ? s.studentId : null;
  return {
    id: s._id,
    title: s.title || `Speaking practice ${new Date(s.createdAt).toLocaleDateString('en-GB')}`,
    status: s.status,
    submittedAt: s.submittedAt,
    createdAt: s.createdAt,
    grammarErrorCount: s.automatedFindingCount,
    teacherFindingCount: s.teacherFindingCount,
    grammarState: s.grammarState,
    durationMs: s.audio?.durationMs || 0,
    hasAudio: Boolean(s.audio?.key && !s.audio?.deletedAt),
    student: student
      ? { id: student._id, fullName: `${student.firstName} ${student.lastName}`, level: student.studentProfile?.level }
      : undefined,
    transcriptPreview: (s.originalTranscript || '').slice(0, 160),
  };
}

export async function submissionDetail(s) {
  const [findings, grade, conversation] = await Promise.all([
    GrammarFinding.find({ submissionId: s._id }).sort({ start: 1 }).lean(),
    Grade.findOne({ submissionId: s._id }).lean(),
    Conversation.findOne({ tenantId: s.tenantId, studentId: s.studentId?._id || s.studentId, teacherId: s.assignedTeacherId }).select('_id'),
  ]);
  const teacher = await User.findById(s.assignedTeacherId).select('firstName lastName');
  return {
    ...submissionSummary(s),
    originalTranscript: s.originalTranscript,
    editedTranscript: s.editedTranscript,
    transcriptEdited: s.transcriptEditedByStudent,
    transcriptSegments: s.transcriptSegments,
    language: s.language,
    speechProvider: s.speechProvider,
    recognitionConfidence: s.recognitionConfidence,
    grammarProvider: s.grammarProvider,
    grammarError: s.grammarError,
    audio: {
      available: Boolean(s.audio?.key && !s.audio?.deletedAt),
      durationMs: s.audio?.durationMs || 0,
      mimeType: s.audio?.mimeType || null,
      retentionUntil: s.audio?.retentionUntil || null,
    },
    findings: findings.map((f) => ({
      id: f._id,
      source: f.source,
      category: f.category,
      original: f.original,
      start: f.start,
      end: f.end,
      suggestion: f.suggestion,
      explanation: f.explanation,
      severity: f.severity,
      confidence: f.confidence,
      ruleId: f.ruleId,
    })),
    grade: grade
      ? {
          id: grade._id,
          score: grade.score,
          scaleMin: grade.scoreScaleMin,
          scaleMax: grade.scoreScaleMax,
          feedback: grade.feedback,
          rubric: grade.rubric,
          gradedAt: grade.gradedAt,
        }
      : null,
    teacher: teacher ? { id: teacher._id, fullName: `${teacher.firstName} ${teacher.lastName}` } : null,
    conversationId: conversation?._id || null,
    reviewedAt: s.reviewedAt,
    gradedAt: s.gradedAt,
    returnReason: s.returnReason,
  };
}

/** Keep offsets valid when a correction is created by a teacher selection. */
export function validateSpan(transcript, { start, end, original }) {
  if (start < 0 || end > transcript.length || start >= end) {
    throw forbidden('That selection is outside the transcript. Reload and try again.');
  }
  const slice = transcript.slice(start, end);
  if (slice !== original) {
    throw forbidden('The transcript changed since you selected that text. Reload and try again.');
  }
}

export async function ensureConversationMessage(conversationId, payload) {
  return ChatMessage.create({ ...payload, conversationId });
}
