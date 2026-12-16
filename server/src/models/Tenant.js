import mongoose from 'mongoose';

const { Schema } = mongoose;

const TENANT_STATUS = ['active', 'suspended', 'onboarding'];

const tenantSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    status: { type: String, enum: TENANT_STATUS, default: 'active', index: true },
    isDemo: { type: Boolean, default: false },
    branding: {
      logoMark: { type: String, default: 'wave' },
      logoUrl: { type: String, default: '' },
      primary: { type: String, default: '#EB0000' },
      accent: { type: String, default: '#191919' },
      welcomeMessage: { type: String, default: 'Your practice room is ready.' },
    },
    contact: {
      email: { type: String, default: '' },
      phone: { type: String, default: '' },
      website: { type: String, default: '' },
      address: { type: String, default: '' },
    },
    footer: {
      label: { type: String, default: '' },
      url: { type: String, default: '' },
    },
    features: {
      quotes: { type: Boolean, default: true },
      grammarDetection: { type: Boolean, default: true },
      groups: { type: Boolean, default: true },
      analytics: { type: Boolean, default: true },
      teacherCorrections: { type: Boolean, default: true },
    },
    settings: {
      // IELTS band scale is fixed at 0–9 (see lib/grading.js). Legacy
      // tenants may still store 10 here; every read path caps it via
      // effectiveGradingScale().
      gradingScaleMin: { type: Number, default: 0 },
      gradingScaleMax: { type: Number, default: 9 },
      allowDecimalGrades: { type: Boolean, default: true },
      audioRetentionDays: { type: Number, default: 90, min: 0, max: 3650 },
      requireTeacherApprovalForStudentSignup: { type: Boolean, default: false },
      rubricEnabled: { type: Boolean, default: false },
      rubricCriteria: { type: [String], default: ['Fluency', 'Pronunciation', 'Grammar', 'Vocabulary'] },
      maxRecordingSeconds: { type: Number, default: 600 },
      minRecordingSeconds: { type: Number, default: 5 },
      studentEnrollmentCode: { type: String, required: true, index: true },
      allowStudentTranscriptTyping: { type: Boolean, default: true },
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

tenantSchema.methods.publicProfile = function publicProfile() {
  return {
    id: this._id,
    name: this.name,
    slug: this.slug,
    status: this.status,
    branding: {
      logoMark: this.branding.logoMark,
      logoUrl: this.branding.logoUrl,
      primary: this.branding.primary,
      accent: this.branding.accent,
      welcomeMessage: this.branding.welcomeMessage,
    },
    footer: { label: this.footer.label, url: this.footer.url },
  };
};

export const Tenant = mongoose.model('Tenant', tenantSchema);
export { TENANT_STATUS };
