# Database

MongoDB via Mongoose. One database holds every tenant; isolation is enforced by a
`tenantId` on every tenant-owned document **and** by query construction on the server.
There is no per-tenant database, because cross-tenant integrity checks and platform
reporting are simpler with one, and the isolation boundary is enforced in code and
asserted by tests.

## Collections

| Collection | Model | Tenant-scoped | Purpose |
| --- | --- | --- | --- |
| `tenants` | `Tenant` | — | Learning centres: branding, footer, features, grading scale, enrollment code |
| `users` | `User` | yes (null for super admins) | All people, all four roles |
| `classgroups` | `ClassGroup` | yes | Rosters |
| `teacherstudentassignments` | `TeacherStudentAssignment` | yes | Teacher ↔ student link |
| `speakingtasks` | `SpeakingTask` | yes | Prompts assigned to students/groups |
| `speakingsubmissions` | `SpeakingSubmission` | yes | One speaking attempt (draft → submitted → graded) |
| `grammarfindings` | `GrammarFinding` | yes | Annotations on a transcript (AI or teacher) |
| `grades` | `Grade` | yes | Structured evaluation records |
| `conversations` | `Conversation` | yes | One student ↔ teacher thread |
| `chatmessages` | `ChatMessage` | yes | Text messages |
| `usernotifications` | `UserNotification` | yes | In-app notifications |
| `quotes` | `Quote` | no (global) | Verified motivational quotes with attribution |
| `auditlogs` | `AuditLog` | optional | Security-relevant actions |
| `refreshtokens` | `RefreshToken` | — | Rotating refresh-token families (hashes only) |

## Key documents

### Tenant

```js
{
  name, slug, status: 'active' | 'suspended',
  branding: { primary, accent, welcomeMessage, logoUrl },
  footer:   { label, url },          // url is null unless a real one is confirmed
  contact:  { email, phone, address },
  features: { grammarDetection, quotes, groups, teacherCorrections, analytics },
  settings: {
    studentEnrollmentCode,           // rotating, only creates students
    gradingScaleMin, gradingScaleMax, allowDecimalGrades,
    rubricEnabled, rubricCriteria: [],
    maxRecordingSeconds, minRecordingSeconds,
    audioRetentionDays,              // 0 = do not store audio
    allowStudentTranscriptTyping,
  },
}
```

The XStudio footer link (`https://thexstudio.web.app`) is a **constant in the UI**,
not tenant data, so it can never be overwritten by a centre. A tenant's own footer
URL is nullable and the UI omits the link when it is absent rather than inventing one.

### User

```js
{
  tenantId, firstName, lastName, username, usernameLower,
  passwordHash,                      // Argon2id, select:false
  role: 'student'|'teacher'|'center_admin'|'super_admin',
  accountStatus: 'active'|'suspended'|'pending',
  mustChangePassword,
  appearance: 'light'|'dark'|'system',
  preferences: { grammarDetection, motivationalQuotes },
  sessionEpoch,                      // select:false, bumps on logout/password change
  failedLoginCount, lockedUntil,     // select:false, brute-force throttling
  studentProfile: { level, joinedAt, primaryTeacherId },
  teacherProfile: { headline, languages },
  isDemo,
}
```

Username uniqueness is per tenant (`tenantId + usernameLower`), so two centres can
each have a `teacher.anna`. Super admins have `tenantId: null`.

### SpeakingSubmission

```js
{
  tenantId, studentId, assignedTeacherId, taskId,
  clientRef,                         // idempotency key from the recorder
  title, prompt,
  status: 'draft'|'submitted'|'in_review'|'graded'|'returned'|'archived',
  originalTranscript,                // immutable once submitted
  editedTranscript,                  // only if the centre allows student typing
  segments: [{ text, startMs, endMs, isFinal }],
  transcriptEdited,
  audio: { available, key, mimeType, bytes, durationMs, retentionUntil },
  durationMs, recognitionConfidence,
  grammarState: 'pending'|'done'|'failed'|'skipped',
  grammarErrorCount,
  submittedAt, gradedAt,
}
```

`originalTranscript` is the record of what the student actually said. Nothing in the
grading or correction flow writes to it.

### GrammarFinding

```js
{
  tenantId, submissionId, source: 'ai'|'teacher',
  start, end, original,              // start/end index into the transcript
  suggestion, category, severity,
  message, explanation,
  createdBy,                         // teacher id for teacher findings
}
```

Invariant enforced on write: `transcript.slice(start, end) === original`. If it does
not hold, the write is refused — this is what prevents highlights drifting onto the
wrong words after any transcript change.

### Grade

```js
{
  tenantId, submissionId, studentId, teacherId,
  score, scaleMin, scaleMax,
  feedback,
  rubric: [{ criterion, score, comment }],
  gradedAt,
}
```

An average is computed **only from graded submissions**, and always from the `grades`
collection rather than a denormalised counter that could drift.

### RefreshToken

```js
{ userId, tokenHash, familyId, expiresAt, revokedAt, replacedBy, userAgent }
```

Only a SHA-256 hash is stored. Rotation reuses `familyId`; presenting an already-used
token revokes the whole family (reuse detection).

## Indexes

| Collection | Index | Why |
| --- | --- | --- |
| tenants | `slug` unique | Routing and enrolment lookup |
| users | `tenantId + usernameLower` unique | Login within a centre |
| users | `tenantId + role + accountStatus` | Directory queries |
| users | `tenantId + lastName + firstName` | Sorted people lists |
| users | `tenantId + studentProfile.primaryTeacherId` | Teacher's roster |
| submissions | `tenantId + studentId + clientRef` unique | Duplicate-submit protection |
| submissions | `tenantId + assignedTeacherId + status + submittedAt` | Review queue |
| submissions | `tenantId + studentId + submittedAt` | History |
| findings | `tenantId + submissionId + start` | Transcript rendering |
| grades | `tenantId + studentId + gradedAt`, `tenantId + teacherId + gradedAt` | Averages, workload |
| conversations | `tenantId + studentId + teacherId` unique | One thread per pair |
| messages | `tenantId + conversationId + _id` | Paged thread reads |
| assignments | `tenantId + teacherId + studentId` unique | No duplicate links |

Every index that serves application queries begins with `tenantId`. That is a
deliberate design choice: no query can be efficiently served without constraining
the tenant first.

## Data lifecycle

1. Draft created (`clientRef` unique per student) — audio may already be stored.
2. Submitted — `submittedAt` set, `originalTranscript` frozen, notifications sent.
3. Grammar analysed — findings inserted with validated offsets.
4. Reviewed / graded — `Grade` row inserted, average recalculated on read.
5. Returned for revision — status `returned`; the student may submit again.
6. Audio expires after `audioRetentionDays` and is deleted by the retention job;
   `audio.available` becomes false but the transcript and grade remain.

Deleting a tenant is a suspension (`status: 'suspended'`), not a hard delete, so
history stays auditable. Hard deletion is an operator task, documented in
[deployment](deployment.md).

## Migrations

There is no migration framework: Mongoose schemas carry defaults and every optional
field is read defensively. Changes that need backfill are done with a one-off script
under `scripts/`. For a production rollout, take a backup first

```bash
mongodump --uri="$MONGODB_URI" --out=./backup-$(date +%F)
```
