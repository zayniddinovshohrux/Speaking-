# User guide

Speaking+ — practise speaking English, see
what you actually said, understand your grammar mistakes, and get your teacher's
evaluation.

Open the app and sign in with the username and password your centre gave you. There is
no social sign-in; accounts belong to your learning centre.

## Students

### Record a speaking

1. Choose **Practise** (or open the task your teacher set).
2. Check the microphone permission prompt. Recording starts when you press the record
   button.
3. Speak naturally. The timer shows how long you have, and the waveform moves with
   your voice.
4. Press stop when you are finished. Your recording is saved as a draft.

If speech recognition is available, your words appear as you speak. The transcript is
what the app heard, not a corrected version — that distinction matters later.

### Review the transcript and grammar

* Your words are shown as you said them.
* Possible grammar problems are underlined and marked in the transcript. Tap a mark to
  see a short explanation of what to change and why.
* The highlight covers only the words involved, never the whole sentence.
* Your original words are always kept. Nothing is silently rewritten.

If grammar checking is turned off for your centre or in your settings, the screen says
so instead of showing an empty result.

### Submit

When the draft looks right, submit it. Your teacher is notified. You cannot submit the
same speaking twice — if you try, the app keeps the first submission and tells you.

### See your results

Open **History** to see every speaking. Each row shows status (sent, in review, graded,
returned) and the number of grammar notes. Open one to see:

* the transcript with grammar marks,
* your teacher's corrections, shown differently from the automatic ones,
* your score and written feedback once graded,
* the audio, while it is still inside your centre's retention window.

Your **average** counts graded speakings only. A speaking waiting for review does not
lower your score.

### Returned for revision

If a teacher sends a speaking back, its status becomes **returned**. Read the note,
practise the point, and record again.

### Settings

Change your name, appearance (light, dark, or follow your system), and whether you want
grammar detection and motivational quotes. You can also change your password here.
Changing your password signs you out on other devices.

### Chat

**Chats** lists your teachers. Messages are text only — there are no attachments and no
emoji picker. You can only message a teacher your centre has connected you to.

## Teachers

### Your day

**Overview** shows what is waiting: your review queue, recent submissions, your
students, and your grading average. **Submissions** has filters for new, in review,
graded, and returned speakings.

### Review a speaking

1. Open a submission from the queue.
2. Mark it **in review** so the student knows you have started.
3. Play the audio while reading the transcript.
4. Select words in the transcript to add a correction: type the suggested wording and
   an explanation. Your corrections are stored separately and displayed in their own
   style — the student's original words are untouched.
5. When ready, **Grade this speaking**.

Grading asks for a score inside your centre's scale and written feedback. If your
centre enables decimals or rubric criteria, those appear too. The grade is stored as a
record; the student is notified and their average updates.

If the student should try again instead, choose **Return for revision** rather than
grading.

### Students and tasks

**Students** lists the people assigned to you or in your groups, with their level and
average. Open one to see their speaking history and progress.

**Tasks** lets you set a prompt for a group or all your students, with an optional due
date. Students record against it directly.

**Analytics** shows your queue size, your grading average, and the distribution of
scores you have given.

## Centre admins

### People and accounts

* **Students** and **Teachers** — create accounts, reset passwords, suspend access.
  Creating an account shows a **one-time password**; copy it immediately, because it
  is never shown again and only its hash is stored.
* **Account management** — connect a teacher to a student (this also opens their chat
  thread), and manage your **student enrollment code**. Replacing the code stops new
  sign-ups with the old one; existing accounts are unaffected.

Sign-up with the enrollment code always creates a student. Nobody can use it to create
a teacher or an admin.

### Groups

**Groups & classes** builds rosters. A group shares teachers; students in a group are
visible to those teachers and can receive tasks together.

### Submissions

**Submissions** is the centre-wide queue. You can review and grade like a teacher, and
you see every student in your centre — and only your centre.

### Branding & settings

This is where your centre's identity lives:

* name, welcome message, primary and accent colours,
* footer label and footer URL (leave the URL blank until you have a confirmed official
  page — the app never invents one),
* grading scale, decimal scores, rubric criteria,
* recording length limits and **audio retention** in days,
* whether students may type a transcript when they have no microphone,
* feature switches for grammar detection, quotes, groups, teacher corrections, and
  analytics.

The **XStudio** link in the footer is fixed and always points to
<https://thexstudio.web.app>.

The **Integrations** section reports the true state of speech-to-text, grammar
checking, and audio storage. If a service has no key configured, it says so; it never
pretends to work.

### Analytics

Aggregate view of submissions, pending reviews, average score, review status split,
and six-week volume. Individual transcripts stay private to the student and their
teacher.

## Platform (XStudio)

The platform console manages centres, not their content.

* **Overview** — centres, people, speakings, and recent activity.
* **Learning centres** — onboard a centre (an enrollment code is generated), reveal
  codes, suspend or reactivate, and create the first centre admin.
* **Users** — account metadata across centres. Transcripts and audio are never shown
  here.
* **Audit logs** — sign-ins, grading, password resets and platform changes, filterable
  by action.
* **System health** — API status, database latency, memory, record counts, and the real
  integration state. Refreshes every 15 seconds.

Suspending a centre blocks its users from signing in without deleting their history.

## Themes

Both light and dark themes are fully designed: colour tokens, focus rings, chart
colours, transcript highlights and correction styles all have light and dark variants.
Choose in **Settings**; "System" follows your operating system.
