import { TeacherStudentAssignment, ClassGroup } from '../models/ClassGroup.js';
import { Conversation } from '../models/Review.js';
import { notFound, forbidden } from '../lib/http.js';

/**
 * Teacher capability. A centre admin can also teach ("teaches: true"), which
 * grants the review queue, tasks and chat without giving up admin powers.
 */
export function canTeach(user) {
  return Boolean(user) && (user.role === 'teacher' || (user.role === 'center_admin' && user.teaches === true));
}

/** Students a teacher may see: explicit assignments plus group rosters. */
export async function teacherStudentIds(tenantId, teacherId) {
  const [direct, groups] = await Promise.all([
    TeacherStudentAssignment.find({ tenantId, teacherId }).distinct('studentId'),
    ClassGroup.find({ tenantId, teacherIds: teacherId }).distinct('studentIds'),
  ]);
  const set = new Set([...direct, ...groups].map(String));
  return [...set];
}

export async function canTeacherAccessStudent(tenantId, teacherId, studentId) {
  const direct = await TeacherStudentAssignment.exists({ tenantId, teacherId, studentId });
  if (direct) return true;
  const viaGroup = await ClassGroup.exists({ tenantId, teacherIds: teacherId, studentIds: studentId });
  return Boolean(viaGroup);
}

/**
 * Resolve a student's current teacher: explicit primary teacher when present,
 * otherwise the earliest explicit teacher-student assignment.
 */
export async function resolvePrimaryTeacher(tenantId, studentId) {
  const assignment = await TeacherStudentAssignment.findOne({ tenantId, studentId }).sort({ createdAt: 1 });
  return assignment?.teacherId || null;
}

/** A student may talk to their assigned teachers and any teacher in their groups. */
export async function studentTeacherIds(tenantId, studentId) {
  const [direct, groups] = await Promise.all([
    TeacherStudentAssignment.find({ tenantId, studentId }).distinct('teacherId'),
    ClassGroup.find({ tenantId, studentIds: studentId }).distinct('teacherIds'),
  ]);
  return [...new Set([...direct, ...groups].map(String))];
}

export async function assertConversationAccess(conversation, user) {
  if (!conversation) throw notFound('Conversation not found.');
  if (String(conversation.tenantId) !== String(user.tenantId)) throw notFound('Conversation not found.');
  if (user.role === 'student' && String(conversation.studentId) !== String(user._id)) throw forbidden();
  if (canTeach(user) && String(conversation.teacherId) !== String(user._id)) throw forbidden();
  if (user.role !== 'student' && !canTeach(user)) throw forbidden();
  return conversation;
}

export async function findOrCreateConversation(tenantId, studentId, teacherId, submissionId) {
  const conversation = await Conversation.findOneAndUpdate(
    { tenantId, studentId, teacherId },
    {
      $setOnInsert: { lastMessageAt: new Date() },
      ...(submissionId ? { $addToSet: { submissionRefs: submissionId } } : {}),
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
  return conversation;
}
