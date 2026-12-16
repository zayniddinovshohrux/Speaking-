import 'dotenv/config';
import { connectDb, disconnectDb } from './config/db.js';
import { Tenant } from './models/Tenant.js';
import { User } from './models/User.js';
import { TeacherStudentAssignment, ClassGroup, SpeakingTask } from './models/ClassGroup.js';
import { SpeakingSubmission } from './models/SpeakingSubmission.js';
import { GrammarFinding, Grade, Conversation, ChatMessage, Quote, UserNotification } from './models/Review.js';
import { hashPassword } from './lib/password.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';

/**
 * Development seed.
 *
 * Demo data is fully owned by this file: the demo tenant and its records are
 * wiped and recreated on every run, so the accounts and counts below are always
 * exactly what the README documents. Every account is flagged isDemo. Never run
 * this against a database that holds real learning-centre data.
 *
 * Roles:
 *   Shohrux Zayniddinov  super_admin  — XStudio platform console
 *   Alisher Oblokulov    center_admin — Harvard admin AND its only teacher
 *   Oquvchi1..7          student      — seven demo learners, no real names
 */

const QUOTES = [
  {
    text: 'The limits of my language mean the limits of my world.',
    author: 'Ludwig Wittgenstein',
    source: 'Tractatus Logico-Philosophicus (1921), §5.6',
  },
  {
    text: 'One language sets you in a corridor for life. Two languages open every door along the way.',
    author: 'Frank Smith',
    source: 'Attributed in The Language Teacher, 2001; widely cited in applied linguistics',
  },
  {
    text: 'If you talk to a man in a language he understands, that goes to his head. If you talk to him in his own language, that goes to his heart.',
    author: 'Nelson Mandela',
    source: 'Attributed to Nelson Mandela, quoted in The New York Times, 2007',
  },
  {
    text: 'You can never understand one language until you understand at least two.',
    author: 'Geoffrey Willans',
    source: 'How to Be Topp (1954)',
  },
  {
    text: 'To have another language is to possess a second soul.',
    author: 'Charlemagne',
    source: 'Attributed to Charlemagne, recorded by Notker the Stammerer, c. 883',
  },
];

const DEMO_TENANT = {
  name: 'Harvard Learning Center',
  slug: 'harvard',
  enrollmentCode: 'HARVARD2026',
  branding: {
    logoMark: 'wave',
    primary: '#EB0000',
    accent: '#B45309',
    welcomeMessage: 'Speak a little every day. Your teacher is listening.',
  },
  footer: { label: 'Harvard Learning Center', url: 'https://harvard.example' },
  contact: { email: 'hello@harvardlc.example', phone: '+998 90 000 0000' },
  features: { quotes: true, grammarDetection: true, groups: true, analytics: true, teacherCorrections: true },
  settings: {
    gradingScaleMin: 0,
    gradingScaleMax: 9,
    allowDecimalGrades: true,
    audioRetentionDays: 90,
    rubricEnabled: true,
  },
};

const PLATFORM_ADMIN = {
  firstName: 'Shohrux',
  lastName: 'Zayniddinov',
  username: 'shohrux',
  password: 'Shohrux!2026',
};

const CENTRE_ADMIN = {
  firstName: 'Alisher',
  lastName: 'Oblokulov',
  username: 'alisher',
  password: 'Alisher!2026',
  headline: 'Speaking coach and centre administrator',
  bio: 'I run the centre and teach every group here. Short, focused practice beats long, rare sessions.',
  availability: 'Weekdays 16:00–20:00',
};

const STUDENT_PASSWORD = 'Student!2026';
const STUDENT_LEVELS = ['A2', 'A2', 'B1', 'B1', 'B1', 'B2', 'B2'];
const STUDENTS = Array.from({ length: 7 }, (_, i) => ({
  firstName: `Oquvchi${i + 1}`,
  displayName: `Oquvchi${i + 1}`,
  username: `oquvchi${i + 1}`,
  level: STUDENT_LEVELS[i],
}));

const TRANSCRIPTS = [
  {
    title: 'My morning routine',
    transcript:
      'Every morning I wake up at seven o clock. I have a breakfast with my family and we talk about our plans. Then I go to the school by bus. Yesterday I have went to the library after classes because I wanted to find a book about history. It was very interesting. I think my English is getting better because I practise every day.',
    daysAgo: 12,
  },
  {
    title: 'Talking about my best friend',
    transcript:
      'My best friend name is Aziza. She live near my house since we were children. We go to the same school and we like to play volleyball. She is very kind and she always help me with my homework. Last weekend we have visited a museum together and we take many photos. I am lucky to have a friend like her.',
    daysAgo: 9,
  },
  {
    title: 'Why I want to study abroad',
    transcript:
      'I want to study abroad because I would like to improve my English and to learn about another culture. My parents support me but they are worried about the money. I think it is a great opportunity for my future career. If I will get a scholarship, I will study computer science in Canada. I am preparing for IELTS now and I study every evening.',
    daysAgo: 7,
  },
  {
    title: 'A place I would like to visit',
    transcript:
      'If I could travel anywhere, I would visit Japan. I am interesting in the culture and the food. The people are very polite and the trains are famous for being on time. I would like to see the cherry blossoms in the spring. I think it will be a unforgettable experience and I hope I can go there next year with my sister.',
    daysAgo: 5,
  },
  {
    title: 'Describing my city',
    transcript:
      'My city is not very big but it is beautiful. There is a lot of parks where children can play. In the centre there is an old market and many small shops. The best thing about my city is the people because they are friendly and they always smile. However the traffic is very bad in the morning and it takes a long time to go to work.',
    daysAgo: 3,
  },
  {
    title: 'My plans for next year',
    transcript:
      'Next year I want to improve my speaking and my writing. I will join a speaking club and I will read one short book every month. My teacher said that I should record myself and listen again, so I will do that too. If I practise every day, I think I can pass my exam in June. I am a little nervous but I am also excited.',
    daysAgo: 1,
  },
];

function findSpan(text, phrase) {
  const start = text.indexOf(phrase);
  if (start === -1) return null;
  return { start, end: start + phrase.length };
}

const GRAMMAR_FINDINGS = (text) => {
  const out = [];
  const add = (phrase, suggestion, category, explanation, severity = 'medium') => {
    const span = findSpan(text, phrase);
    if (span) out.push({ ...span, suggestion, category, explanation, severity, ruleId: category.toUpperCase() });
  };
  add('a breakfast', 'breakfast', 'articles', '“Breakfast” is uncountable here, so it does not take “a”.');
  add('I have went', 'I went', 'verb_form', 'The past simple “went” is used with a finished time (“yesterday”), not the present perfect.', 'high');
  add('My best friend name', 'My best friend’s name', 'possessive', 'Use the possessive form before a noun: “my best friend’s name”.');
  add('She live', 'She lives', 'verb_form', 'With “she”, the present-tense verb takes -s.', 'high');
  add('she always help', 'she always helps', 'verb_form', 'With “she”, the present-tense verb takes -s.', 'high');
  add('we have visited', 'we visited', 'verb_form', 'Use the past simple with a finished time expression like “last weekend”.', 'high');
  add('we take many photos', 'we took many photos', 'verb_form', 'The past simple “took” matches the past time of the visit.', 'high');
  add('If I will get', 'If I get', 'word_order', 'In a first conditional, the if-clause uses the present simple, not “will”.', 'high');
  add('I am interesting', 'I am interested', 'verb_form', 'Use the -ed adjective for how you feel: “interested”, not “interesting”.', 'high');
  add('a unforgettable', 'an unforgettable', 'articles', 'Use “an” before a vowel sound: “an unforgettable”.', 'high');
  add('There is a lot of parks', 'There are a lot of parks', 'verb_form', '“A lot of parks” is plural, so use “there are”.', 'high');
  add('However the traffic', 'However, the traffic', 'punctuation', 'Add a comma after a sentence adverb like “however”.', 'low');
  return out;
};

/** Remove every demo record so the seed is deterministic. */
async function resetDemoData() {
  const demoTenants = await Tenant.find({ isDemo: true }).select('_id slug').lean();
  const extra = demoTenants.filter((t) => t.slug !== DEMO_TENANT.slug).map((t) => t._id);

  for (const tenantId of extra) {
    await wipeTenant(tenantId);
    await Tenant.deleteOne({ _id: tenantId });
  }

  const keep = await Tenant.findOne({ slug: DEMO_TENANT.slug }).select('_id').lean();
  if (keep) await wipeTenant(keep._id);

  // Legacy demo accounts that were never attached to a tenant.
  const allowed = [PLATFORM_ADMIN.username, CENTRE_ADMIN.username, ...STUDENTS.map((s) => s.username)];
  await User.deleteMany({ isDemo: true, usernameLower: { $nin: allowed.map((u) => u.toLowerCase()) } });
}

async function wipeTenant(tenantId) {
  const scope = { tenantId };
  const submissions = await SpeakingSubmission.find(scope).select('_id').lean();
  const ids = submissions.map((s) => s._id);
  if (ids.length) {
    await Grade.deleteMany({ submissionId: { $in: ids } });
    await GrammarFinding.deleteMany({ submissionId: { $in: ids } });
  }
  await Conversation.deleteMany(scope);
  await ChatMessage.deleteMany(scope);
  await SpeakingSubmission.deleteMany(scope);
  await Grade.deleteMany(scope);
  await GrammarFinding.deleteMany(scope);
  await TeacherStudentAssignment.deleteMany(scope);
  await ClassGroup.deleteMany(scope);
  await SpeakingTask.deleteMany(scope);
  await UserNotification.deleteMany(scope);
  await User.deleteMany({ ...scope, isDemo: true });
}

async function makeUser({ tenantId, firstName, lastName = '', displayName = '', username, password, role, level, teaches = false, teacherProfile }) {
  return User.create({
    tenantId,
    firstName,
    lastName,
    displayName,
    username,
    usernameLower: username.toLowerCase(),
    passwordHash: await hashPassword(password),
    role,
    teaches,
    accountStatus: 'active',
    appearance: 'light',
    isDemo: true,
    studentProfile: role === 'student' ? { level: level || 'A2' } : undefined,
    teacherProfile: role === 'student' ? undefined : teacherProfile,
  });
}

async function createSubmission({ tenant, student, teacher, entry, graded, score, feedback }) {
  const submittedAt = new Date(Date.now() - entry.daysAgo * 864e5);
  const submission = await SpeakingSubmission.create({
    tenantId: tenant._id,
    studentId: student._id,
    assignedTeacherId: teacher._id,
    title: entry.title,
    clientRef: `seed-${student._id}-${entry.title.replace(/\s+/g, '-').toLowerCase()}`,
    originalTranscript: entry.transcript,
    transcriptSegments: [{ text: entry.transcript, isFinal: true, startMs: 0, endMs: 42000, confidence: 0.93 }],
    transcriptSource: 'browser',
    speechProvider: 'browser',
    audio: { durationMs: 42000 + Math.floor(Math.random() * 30000), retentionUntil: new Date(Date.now() + 90 * 864e5) },
    status: graded ? 'graded' : 'submitted',
    submittedAt,
    grammarState: 'done',
    grammarRunAt: submittedAt,
    grammarProvider: 'languagetool',
    isDemo: true,
  });

  const findings = GRAMMAR_FINDINGS(entry.transcript);
  if (findings.length) {
    await GrammarFinding.insertMany(
      findings.map((f) => ({
        tenantId: tenant._id,
        submissionId: submission._id,
        source: 'ai',
        category: f.category,
        ruleId: f.ruleId || '',
        original: entry.transcript.slice(f.start, f.end),
        start: f.start,
        end: f.end,
        suggestion: f.suggestion,
        explanation: f.explanation,
        severity: f.severity || 'medium',
        confidence: f.confidence ?? 0.85,
      })),
    );
  }
  submission.automatedFindingCount = findings.length;

  if (graded) {
    const gradedAt = new Date(submittedAt.getTime() + 864e5 * 1.5);
    await Grade.create({
      tenantId: tenant._id,
      submissionId: submission._id,
      studentId: student._id,
      teacherId: teacher._id,
      score,
      scoreScaleMin: 0,
      scoreScaleMax: 9,
      feedback,
      rubric: [
        { criterion: 'Fluency', score: Math.min(9, Math.round((score + 0.5) * 2) / 2), comment: 'Steady pace.' },
        { criterion: 'Pronunciation', score: Math.max(0, Math.round((score - 0.5) * 2) / 2), comment: 'Watch word endings.' },
        { criterion: 'Grammar', score: Math.max(0, Math.round((score - 0.5) * 2) / 2), comment: 'Review past tense forms.' },
        { criterion: 'Vocabulary', score, comment: 'Good range for this level.' },
      ],
      gradedAt,
      isDemo: true,
    });
    submission.gradedAt = gradedAt;
    submission.reviewedAt = new Date(gradedAt.getTime() - 3600_000);
    submission.status = 'graded';
    await submission.save();
  }
  return submission;
}

async function seedQuotes() {
  for (const q of QUOTES) {
    await Quote.updateOne({ text: q.text }, { $set: { ...q, verified: true, active: true } }, { upsert: true });
  }
}

async function run() {
  await connectDb();
  await resetDemoData();
  await seedQuotes();

  // ---- Platform account (XStudio) -----------------------------------------
  const platformUsername = env.SUPER_ADMIN_USERNAME || PLATFORM_ADMIN.username;
  const platformPassword = env.SUPER_ADMIN_PASSWORD || PLATFORM_ADMIN.password;
  const platform = await User.findOneAndUpdate(
    { usernameLower: platformUsername.toLowerCase() },
    {
      $set: {
        tenantId: null,
        firstName: PLATFORM_ADMIN.firstName,
        lastName: PLATFORM_ADMIN.lastName,
        displayName: '',
        username: platformUsername,
        passwordHash: await hashPassword(platformPassword),
        role: 'super_admin',
        teaches: false,
        accountStatus: 'active',
        appearance: 'light',
        isDemo: true,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  // ---- Learning centre ----------------------------------------------------
  const tenant = await Tenant.findOneAndUpdate(
    { slug: DEMO_TENANT.slug },
    {
      $set: {
        name: DEMO_TENANT.name,
        slug: DEMO_TENANT.slug,
        status: 'active',
        isDemo: true,
        branding: DEMO_TENANT.branding,
        footer: DEMO_TENANT.footer,
        contact: DEMO_TENANT.contact,
        features: DEMO_TENANT.features,
        settings: { ...DEMO_TENANT.settings, studentEnrollmentCode: DEMO_TENANT.enrollmentCode },
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  // The centre admin is also its only teacher.
  const teacher = await makeUser({
    tenantId: tenant._id,
    firstName: CENTRE_ADMIN.firstName,
    lastName: CENTRE_ADMIN.lastName,
    username: CENTRE_ADMIN.username,
    password: CENTRE_ADMIN.password,
    role: 'center_admin',
    teaches: true,
    teacherProfile: {
      headline: CENTRE_ADMIN.headline,
      bio: CENTRE_ADMIN.bio,
      availability: CENTRE_ADMIN.availability,
    },
  });

  const students = [];
  for (const s of STUDENTS) {
    students.push(
      await makeUser({
        tenantId: tenant._id,
        firstName: s.firstName,
        displayName: s.displayName,
        username: s.username,
        password: STUDENT_PASSWORD,
        role: 'student',
        level: s.level,
      }),
    );
  }

  for (const student of students) {
    await TeacherStudentAssignment.create({
      tenantId: tenant._id,
      teacherId: teacher._id,
      studentId: student._id,
      createdBy: teacher._id,
    });
    await User.updateOne({ _id: student._id }, { $set: { 'studentProfile.primaryTeacherId': teacher._id } });
  }

  const group = await ClassGroup.create({
    tenantId: tenant._id,
    name: 'Evening Speaking Club',
    description: 'Conversation practice, Tue/Thu',
    teacherIds: [teacher._id],
    studentIds: students.slice(0, 4).map((s) => s._id),
    isDemo: true,
  });

  await SpeakingTask.create({
    tenantId: tenant._id,
    teacherId: teacher._id,
    title: 'Describe your ideal weekend',
    prompt: 'Speak for 60–90 seconds about your ideal weekend. Use at least three time expressions.',
    targetStudentIds: students.map((s) => s._id),
    groupId: group._id,
    dueAt: new Date(Date.now() + 5 * 864e5),
  });

  // ---- Chats: one per learner with their teacher --------------------------
  for (const student of students) {
    const conversation = await Conversation.create({
      tenantId: tenant._id,
      studentId: student._id,
      teacherId: teacher._id,
      lastMessageAt: new Date(Date.now() - 864e5),
      lastMessagePreview: 'Good job! Your speaking is improving.',
    });
    await ChatMessage.create([
      {
        tenantId: tenant._id,
        conversationId: conversation._id,
        senderId: teacher._id,
        senderRole: 'teacher',
        content: `Good job, ${student.displayName}! Your speaking is improving. Try to slow down a little in the past tense sentences.`,
        createdAt: new Date(Date.now() - 2 * 864e5),
      },
      {
        tenantId: tenant._id,
        conversationId: conversation._id,
        senderId: student._id,
        senderRole: 'student',
        content: 'Thank you, teacher! I will practise again tonight.',
        createdAt: new Date(Date.now() - 2 * 864e5 + 3600_000),
      },
      {
        tenantId: tenant._id,
        conversationId: conversation._id,
        senderId: teacher._id,
        senderRole: 'teacher',
        content: 'Good job! Your speaking is improving.',
        createdAt: new Date(Date.now() - 864e5),
      },
    ]);
  }

  // ---- Submissions: 4 graded, 2 waiting for review ------------------------
  const feedback =
    'Clear structure and good use of linking words. Slow down slightly when the sentence gets long, and watch the past simple forms. Next time, try to add one more detail at the end of your answer.';
  const scores = [7.5, 8, 6.5, 9];

  for (let i = 0; i < TRANSCRIPTS.length; i += 1) {
    await createSubmission({
      tenant,
      student: students[i % students.length],
      teacher,
      entry: TRANSCRIPTS[i],
      graded: i < scores.length,
      score: scores[i % scores.length],
      feedback,
    });
  }

  await UserNotification.create({
    tenantId: tenant._id,
    userId: students[0]._id,
    type: 'welcome',
    title: 'Welcome to Speaking+',
    body: 'Record your first speaking, then send it to your teacher.',
    link: '/speaking',
  });

  await UserNotification.create({
    tenantId: tenant._id,
    userId: teacher._id,
    type: 'welcome',
    title: 'Your centre is ready',
    body: 'Seven learners are assigned to you. Review their speakings from the queue.',
    link: '/teacher/submissions',
  });

  logger.info('seed complete');
  logger.info('Demo logins (development only):');
  logger.info(`  platform admin  ${platform.username} / ${platformPassword}`);
  logger.info(`  centre admin + teacher  ${CENTRE_ADMIN.username} / ${CENTRE_ADMIN.password}`);
  logger.info(`  learners        oquvchi1…oquvchi7 / ${STUDENT_PASSWORD}`);
  logger.info(`  platform id     ${platform._id}`);
  logger.info(`  centre id       ${tenant._id}`);
  await disconnectDb();
}

run().catch(async (err) => {
  logger.error({ err }, 'seed_failed');
  await disconnectDb();
  process.exit(1);
});
