import mongoose from 'mongoose';

const { Schema } = mongoose;

const classGroupSchema = new Schema(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: '', maxlength: 500 },
    teacherIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    studentIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    archivedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

classGroupSchema.index({ tenantId: 1, name: 1 }, { unique: true });

const assignmentSchema = new Schema(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    teacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    groupId: { type: Schema.Types.ObjectId, ref: 'ClassGroup', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

assignmentSchema.index({ tenantId: 1, teacherId: 1, studentId: 1 }, { unique: true });
assignmentSchema.index({ tenantId: 1, studentId: 1 });

// A teacher-authored speaking task that students can record against.
const speakingTaskSchema = new Schema(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    teacherId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    prompt: { type: String, required: true, trim: true, maxlength: 2000 },
    targetStudentIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
    groupId: { type: Schema.Types.ObjectId, ref: 'ClassGroup', default: null },
    dueAt: { type: Date, default: null },
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
    archivedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

speakingTaskSchema.index({ tenantId: 1, teacherId: 1, status: 1 });
speakingTaskSchema.index({ tenantId: 1, targetStudentIds: 1 });

export const ClassGroup = mongoose.model('ClassGroup', classGroupSchema);
export const TeacherStudentAssignment = mongoose.model('TeacherStudentAssignment', assignmentSchema);
export const SpeakingTask = mongoose.model('SpeakingTask', speakingTaskSchema);
