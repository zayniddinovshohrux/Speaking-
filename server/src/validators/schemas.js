import { z } from 'zod';

export const username = z
  .string()
  .trim()
  .min(3, 'Use at least 3 characters.')
  .max(32, 'Use at most 32 characters.')
  .regex(/^[a-zA-Z0-9._-]+$/, 'Use letters, numbers, dots, dashes, or underscores only.');

export const personName = z.string().trim().min(1, 'This is required.').max(60, 'Keep it under 60 characters.');

export const password = z
  .string()
  .min(8, 'Use at least 8 characters.')
  .max(128, 'Keep it under 128 characters.')
  .regex(/[A-Za-z]/, 'Include at least one letter.')
  .regex(/[0-9]/, 'Include at least one number.');

export const appearance = z.enum(['light', 'dark', 'system']).default('light');

export const loginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(200),
});

export const signupSchema = z
  .object({
    firstName: personName,
    lastName: personName,
    username,
    password,
    confirmPassword: z.string(),
    appearance,
    enrollmentCode: z.string().trim().min(1, 'Enter your learning center code.'),
  })
  .refine((v) => v.password === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  });

export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: password,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match.',
  });

export const profileSchema = z.object({
  firstName: personName.optional(),
  lastName: personName.optional(),
  username: username.optional(),
  appearance: appearance.optional(),
  preferences: z
    .object({
      grammarDetection: z.boolean().optional(),
      motivationalQuotes: z.boolean().optional(),
      notifyNewMessages: z.boolean().optional(),
      notifyGrades: z.boolean().optional(),
      notificationsMuted: z.boolean().optional(),
    })
    .optional(),
});

// Strip HTML-ish content defensively before it ever reaches the DB or socket.
export function cleanText(input, max = 4000) {
  return String(input ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .slice(0, max);
}

export const chatMessageSchema = z.object({
  content: z.string().trim().min(1, 'Write a message.').max(2000, 'Keep messages under 2000 characters.'),
  clientId: z.string().max(80).optional(),
});

export const transcriptSchema = z.object({
  transcript: z.string().max(20000).optional(),
  segments: z
    .array(
      z.object({
        text: z.string().max(4000),
        isFinal: z.boolean().optional(),
        startMs: z.number().min(0).optional(),
        endMs: z.number().min(0).optional(),
        confidence: z.number().min(0).max(1).nullable().optional(),
      }),
    )
    .max(500)
    .optional(),
  durationMs: z.number().min(0).max(3_600_000).optional(),
  // Optional on autosave: the recorder identifies the draft by URL id and
  // never sends clientRef on PATCH (it is only used when creating a draft).
  // Requiring it here made every autosave fail validation.
  clientRef: z.string().min(8).max(80).optional(),
  title: z.string().max(140).optional(),
  taskId: z.string().optional(),
  transcriptEdited: z.boolean().optional(),
});

export const findingSchema = z.object({
  start: z.number().int().min(0),
  end: z.number().int().min(0),
  original: z.string().min(1).max(400),
  suggestion: z.string().max(400).default(''),
  explanation: z.string().max(1200).default(''),
  category: z.string().max(40).default('grammar'),
  severity: z.enum(['low', 'medium', 'high']).default('medium'),
});

export const gradeSchema = z.object({
  score: z.number(),
  feedback: z.string().max(4000).default(''),
  rubric: z
    .array(
      z.object({
        criterion: z.string().max(60),
        score: z.number(),
        comment: z.string().max(500).optional().default(''),
      }),
    )
    .max(12)
    .optional(),
  returnForRevision: z.boolean().optional(),
});

export const createUserSchema = z.object({
  firstName: personName,
  lastName: personName,
  username,
  role: z.enum(['student', 'teacher', 'center_admin']),
  password: password.optional(),
  level: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']).optional(),
  teacherId: z.string().optional(),
});

/**
 * Admin edit of an existing account. Role is deliberately absent: promoting or
 * demoting a person rewrites their profile, assignments and conversation
 * history, so it is not done through a generic patch. `strict()` makes any
 * unsupported field (including `role`) a 400 instead of a silent no-op.
 */
export const updateUserSchema = z
  .object({
    firstName: personName.optional(),
    lastName: personName.optional(),
    accountStatus: z.enum(['active', 'suspended', 'pending']).optional(),
    level: z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']).optional(),
  })
  .strict();

export const tenantSchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,40}$/, 'Use lowercase letters, numbers, and dashes.').optional(),
  branding: z
    .object({
      logoMark: z.string().max(40).optional(),
      logoUrl: z.string().url().or(z.literal('')).optional(),
      primary: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      welcomeMessage: z.string().max(280).optional(),
    })
    .optional(),
  footer: z
    .object({
      label: z.string().max(80).optional(),
      url: z.string().url().or(z.literal('')).optional(),
    })
    .optional(),
  contact: z
    .object({
      email: z.string().max(120).optional(),
      phone: z.string().max(40).optional(),
      website: z.string().max(200).optional(),
      address: z.string().max(300).optional(),
    })
    .optional(),
  features: z.record(z.boolean()).optional(),
  settings: z.record(z.union([z.number(), z.boolean(), z.string(), z.array(z.string())])).optional(),
});
