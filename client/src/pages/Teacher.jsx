import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDate, fmtDateTime, fmtDuration, useSession, nameOf } from '../api.jsx';
import { Empty, InlineError, Loading, Modal, StatusPill, Transcript, useToast } from '../components.jsx';
import { useT } from '../i18n.jsx';

export function TeacherOverview() {
  const t = useT();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    Promise.all([api('/analytics/teacher'), api('/submissions?status=submitted&limit=6')])
      .then(([a, s]) => setD({ a, s }))
      .catch(setErr);
  }, []);
  return (
    <div className="stack">
      <div><h1>{t('teacher.title')}</h1><p className="muted small">{t('teacher.subtitle')}</p></div>
      <InlineError error={err} />
      {!d ? <Loading /> : (
        <>
          <div className="grid cols-3">
            <div className="stat"><div className="eyebrow">{t('teacher.waitingReview')}</div><div className="k">{d.a.totals.pending}</div><p className="small muted">{t('teacher.submittedOrInReview')}</p></div>
            <div className="stat"><div className="eyebrow">{t('common.graded')}</div><div className="k">{d.a.totals.graded}</div><p className="small muted">{t('teacher.yourAverage', { avg: d.a.totals.average ?? '—' })}</p></div>
            <div className="stat"><div className="eyebrow">{t('nav.students')}</div><div className="k">{d.a.totals.students}</div><p className="small muted">{t('teacher.assignedOrGroups')}</p></div>
          </div>
          <div className="card pad">
            <div className="row between" style={{ marginBottom: 10 }}><h2>{t('teacher.queue')}</h2><Link to="/teacher/submissions" className="small">{t('teacher.allSubmissions')}</Link></div>
            {d.a.queue.length === 0 ? <Empty title={t('teacher.queueClear')}>{t('teacher.nothingWaiting')}</Empty> : (
              <div className="stack" style={{ gap: 8 }}>
                {d.a.queue.map((s) => (
                  <Link key={s.id} to={`/teacher/submissions/${s.id}`} className="row between" style={{ textDecoration: 'none', color: 'inherit' }}>
                    <div><strong>{s.student}</strong><div className="tiny muted">{s.title} · {fmtDateTime(s.submittedAt)}</div></div>
                    <span className="btn btn-sm btn-ghost">{t('teacher.review')}</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
          <div className="card pad">
            <h2 style={{ marginBottom: 10 }}>Recently sent</h2>
            {d.s.items.length === 0 ? <Empty title={t('teacher.noNew')} /> : (
              <div className="stack" style={{ gap: 8 }}>
                {d.s.items.map((s) => (
                  <Link key={s.id} to={`/teacher/submissions/${s.id}`} className="row between" style={{ textDecoration: 'none', color: 'inherit' }}>
                    <div><strong>{s.student?.fullName}</strong><div className="tiny muted">{s.title} · {fmtDuration(s.durationMs)}</div></div>
                    <StatusPill status={s.status} />
                  </Link>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function TeacherStudents() {
  const t = useT();
  const [rows, setRows] = useState(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => {
      api(`/users?role=student&limit=100&q=${encodeURIComponent(q)}`).then((d) => setRows(d.items)).catch(setErr);
    }, 220);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="stack">
      <div><h1>{t('nav.students')}</h1><p className="muted small">{t('teacher.onlyAssigned')}</p></div>
      <label className="sr-only" htmlFor="student-search">Search students</label>
      <input id="student-search" className="input" placeholder={t('teacher.search')} value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 360 }} />
      <InlineError error={err} />
      {!rows ? <Loading /> : rows.length === 0 ? (
        <div className="card"><Empty title={t('teacher.noStudentsFound')}>{t('teacher.adminConnects')}</Empty></div>
      ) : (
        <div className="card" style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead><tr><th>{t('teacher.student')}</th><th>{t('teacher.level')}</th><th>{t('teacher.status')}</th><th /></tr></thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td><strong>{nameOf(s)}</strong><div className="tiny muted">@{s.username}</div></td>
                  <td>{s.studentProfile?.level || '—'}</td>
                  <td><span className="pill pill-ok">{s.accountStatus}</span></td>
                  <td><Link className="btn btn-sm btn-ghost" to={`/teacher/students/${s.id}`}>{t('history.open')}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function TeacherStudent() {
  const t = useT();
  const { id } = useParams();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { api(`/users/students/${id}`).then(setD).catch(setErr); }, [id]);
  if (err) return <InlineError error={err} />;
  if (!d) return <Loading />;
  return (
    <div className="stack">
      <Link to="/teacher/students" className="small">← Students</Link>
      <div className="row between">
        <div>
          <h1>{nameOf(d.student)}</h1>
          <p className="muted small">@{d.student.username} · level {d.student.studentProfile?.level || '—'} · joined {fmtDate(d.student.studentProfile?.joinedAt)}</p>
        </div>
        <Link className="btn btn-primary" to="/chats">Message</Link>
      </div>
      <div className="grid cols-3">
        <div className="stat"><div className="eyebrow">{t('teacher.averageScore')}</div><div className="k">{d.stats.averageScore ?? '—'}</div><p className="small muted">{t('teacher.gradedCount', { count: d.stats.gradedCount })}</p></div>
        <div className="stat"><div className="eyebrow">{t('teacher.submittedCol')}</div><div className="k">{d.stats.submittedCount}</div></div>
        <div className="stat"><div className="eyebrow">{t('teacher.primaryTeacher')}</div><div className="small" style={{ marginTop: 10 }}>{d.primaryTeacher?.fullName || t('teacher.notSet')}</div></div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>Speaking history</h2>
        {d.submissions.length === 0 ? <Empty title={t('history.empty')} /> : (
          <div className="stack" style={{ gap: 8 }}>
            {d.submissions.map((s) => (
              <Link key={s.id} to={`/teacher/submissions/${s.id}`} className="row between" style={{ textDecoration: 'none', color: 'inherit' }}>
                <div><strong>{s.title}</strong><div className="tiny muted">{fmtDate(s.submittedAt)} · {fmtDuration(s.durationMs)} · {s.grammarErrorCount} issue{s.grammarErrorCount === 1 ? '' : 's'}</div></div>
                <StatusPill status={s.status} />
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function Submissions({ scope = 'teacher' }) {
  const t = useT();
  const [rows, setRows] = useState(null);
  const [status, setStatus] = useState('all');
  const [page, setPage] = useState(1);
  const [err, setErr] = useState(null);
  useEffect(() => {
    setRows(null);
    api(`/submissions?status=${status}&page=${page}`).then(setRows).catch(setErr);
  }, [status, page]);
  const base = scope === 'center_admin' ? '/admin/submissions' : '/teacher/submissions';
  return (
    <div className="stack">
      <div><h1>{t('nav.submissions')}</h1><p className="muted small">{t('teacher.submissionsSubtitle2')}</p></div>
      <label className="sr-only" htmlFor="status-filter">Filter by status</label>
      <select id="status-filter" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} style={{ maxWidth: 220 }}>
        {['all', 'submitted', 'in_review', 'graded', 'returned'].map((s) => (
          <option key={s} value={s}>{s === 'all' ? t('teacher.all') : t(`status.${s}`)}</option>
        ))}
      </select>
      <InlineError error={err} />
      {!rows ? <Loading /> : rows.items.length === 0 ? <div className="card"><Empty title={t('teacher.nothingHere')}>{t('teacher.noMatch')}</Empty></div> : (
        <div className="card" style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead><tr><th>{t('teacher.student')}</th><th>{t('history.speaking')}</th><th>{t('history.sent')}</th><th>{t('teacher.status')}</th><th /></tr></thead>
            <tbody>
              {rows.items.map((s) => (
                <tr key={s.id}>
                  <td><strong>{s.student?.fullName}</strong><div className="tiny muted">{s.student?.level}</div></td>
                  <td>{s.title}<div className="tiny muted">{s.transcriptPreview}…</div></td>
                  <td className="small">{fmtDate(s.submittedAt)}</td>
                  <td><StatusPill status={s.status} /></td>
                  <td><Link className="btn btn-sm btn-primary" to={`${base}/${s.id}`}>{t('teacher.review')}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows?.pagination?.pages > 1 && (
        <div className="row between">
          <button className="btn btn-sm btn-ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t('history.prev')}</button>
          <span className="small muted">Page {page} of {rows.pagination.pages}</span>
          <button className="btn btn-sm btn-ghost" disabled={page >= rows.pagination.pages} onClick={() => setPage((p) => p + 1)}>{t('history.next')}</button>
        </div>
      )}
    </div>
  );
}

export function Review() {
  const { id } = useParams();
  const { session } = useSession();
  const toast = useToast();
  const t = useT();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [sel, setSel] = useState({ start: 0, end: 0, text: '' });
  const [note, setNote] = useState({ suggestion: '', explanation: '', category: 'grammar' });
  const [showNote, setShowNote] = useState(false);
  const [gradeOpen, setGradeOpen] = useState(false);
  const [grade, setGrade] = useState({ score: '', feedback: '', rubric: [] });
  const [busy, setBusy] = useState(false);
  const [audioUrl, setAudioUrl] = useState(null);
  const [returnMode, setReturnMode] = useState(false);

  const max = session.limits?.gradingScaleMax ?? 10;
  const min = session.limits?.gradingScaleMin ?? 0;
  const canReview = ['submitted', 'in_review', 'returned', 'graded'].includes(d?.status);

  const load = () => api(`/submissions/${id}`).then(setD).catch(setErr);
  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (audioUrl) URL.revokeObjectURL(audioUrl); }, [audioUrl]);

  const onSelect = () => {
    const el = document.getElementById('review-text');
    if (!el || el.selectionStart === el.selectionEnd) return;
    setSel({ start: el.selectionStart, end: el.selectionEnd, text: el.value.slice(el.selectionStart, el.selectionEnd) });
    setShowNote(true);
  };

  const addNote = async () => {
    setBusy(true); setErr(null);
    try {
      await api(`/submissions/${id}/findings`, { method: 'POST', body: { ...note, start: sel.start, end: sel.end, original: sel.text } });
      toast('Correction added.'); setShowNote(false); setNote({ suggestion: '', explanation: '', category: 'grammar' }); load();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const removeNote = async (fid) => {
    try { await api(`/submissions/${id}/findings/${fid}`, { method: 'DELETE' }); toast('Correction removed.'); load(); } catch (e) { setErr(e); }
  };
  const markReview = async () => {
    try { await api(`/submissions/${id}/status`, { method: 'PATCH', body: { status: 'in_review' } }); toast('Marked in review.'); load(); } catch (e) { setErr(e); }
  };
  const submitGrade = async () => {
    setBusy(true); setErr(null);
    try {
      await api(`/submissions/${id}/grade`, {
        method: 'POST',
        body: { score: Number(grade.score), feedback: grade.feedback, rubric: grade.rubric, returnForRevision: returnMode || undefined },
      });
      toast(returnMode ? 'Sent back for revision.' : 'Evaluation saved and the student was notified.');
      setGradeOpen(false); setReturnMode(false); load();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const play = async () => {
    try {
      const r = await fetch(`/api/v1/submissions/${id}/audio`, { credentials: 'include' });
      if (!r.ok) throw new Error('Audio is no longer available for this speaking.');
      setAudioUrl(URL.createObjectURL(await r.blob()));
    } catch (e) { setErr(e); }
  };

  if (err && !d) return <InlineError error={err} />;
  if (!d) return <Loading />;
  const mine = d.findings.filter((f) => f.source === 'teacher');

  return (
    <div className="stack">
      <div className="row between">
        <div>
          <Link to={session.user.role === 'center_admin' ? '/admin/submissions' : '/teacher/submissions'} className="small">← Submissions</Link>
          <h1 style={{ marginTop: 6 }}>{d.title}</h1>
          <p className="muted small">{d.student?.fullName} · sent {fmtDateTime(d.submittedAt)} · {d.durationMs ? fmtDuration(d.durationMs) : 'typed transcript'}{d.transcriptEdited ? ' · edited by student' : ''}</p>
        </div>
        <StatusPill status={d.status} />
      </div>
      <InlineError error={err} />

      <div className="card pad">
        <div className="row between" style={{ marginBottom: 10 }}>
          <h2>{t('teacher.originalTranscript')}</h2>
          <div className="row">
            {d.audio.available && <button className="btn btn-sm btn-ghost" onClick={play}>Play audio</button>}
            {d.status === 'submitted' && <button className="btn btn-sm btn-ghost" onClick={markReview}>Start review</button>}
          </div>
        </div>
        {audioUrl && <audio controls src={audioUrl} style={{ width: '100%', marginBottom: 12 }} />}
        <label className="sr-only" htmlFor="review-text">Transcript — select words to add a correction</label>
        <textarea id="review-text" readOnly value={d.originalTranscript} onMouseUp={onSelect} onKeyUp={onSelect} style={{ width: '100%', minHeight: 150, padding: '16px 18px', lineHeight: 1.9, background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 12 }} />
        <div style={{ marginTop: 12 }}>
          <Transcript text={d.originalTranscript} findings={d.findings} />
        </div>
        <p className="tiny muted" style={{ marginTop: 8 }}>
          Select words in the plain text box above, then save a correction. Automated suggestions stay labelled apart from yours and never change the student’s words.
        </p>
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <span className="pill pill-info">{d.findings.filter((f) => f.source === 'ai').length} automated</span>
          <span className="pill pill-warn">{mine.length} teacher</span>
          {d.recognitionConfidence != null && <span className="pill">recognition {Math.round(d.recognitionConfidence * 100)}%</span>}
        </div>
      </div>

      {showNote ? (
        <div className="card pad">
          <h2 style={{ marginBottom: 8 }}>Add a correction</h2>
          <p className="small muted" style={{ marginBottom: 10 }}>Selected: “{sel.text}”</p>
          <div className="stack" style={{ gap: 10 }}>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>Suggested correction</span>
              <input className="input" value={note.suggestion} onChange={(e) => setNote((n) => ({ ...n, suggestion: e.target.value }))} /></label>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>Explanation for the student</span>
              <textarea className="input" value={note.explanation} onChange={(e) => setNote((n) => ({ ...n, explanation: e.target.value }))} /></label>
            <div className="row">
              <button className="btn btn-primary" onClick={addNote} disabled={busy || !sel.text}>Save correction</button>
              <button className="btn btn-ghost" onClick={() => setShowNote(false)}>Cancel</button>
            </div>
          </div>
        </div>
      ) : (
        <button className="btn btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => (sel.text ? setShowNote(true) : toast('Select words in the transcript first.'))}>Add teacher correction</button>
      )}

      {mine.length > 0 && (
        <div className="card pad">
          <h2 style={{ marginBottom: 10 }}>Your corrections</h2>
          <div className="stack" style={{ gap: 10 }}>
            {mine.map((f) => (
              <div key={f.id} className="row between">
                <div><strong>“{f.original}” → {f.suggestion || 'change needed'}</strong><div className="tiny muted">{f.explanation}</div></div>
                {d.status !== 'graded' && <button className="btn btn-sm btn-danger" onClick={() => removeNote(f.id)}>Remove</button>}
              </div>
            ))}
          </div>
        </div>
      )}

      {d.grade ? (
        <div className="card pad">
          <div className="row between">
            <div>
              <div className="eyebrow">{t('teacher.recordedGrade')}</div>
              <div style={{ fontFamily: 'var(--serif)', fontSize: '2rem' }}>{d.grade.score}<span className="muted" style={{ fontSize: '1rem' }}> / {d.grade.scaleMax}</span></div>
              <p className="small muted" style={{ maxWidth: 620 }}>{d.grade.feedback || 'No written feedback.'}</p>
              <p className="tiny muted">Graded {fmtDateTime(d.grade.gradedAt)}</p>
            </div>
            <button className="btn btn-ghost" onClick={() => { setGrade({ score: String(d.grade.score), feedback: d.grade.feedback || '', rubric: d.grade.rubric || [] }); setGradeOpen(true); }}>Update grade</button>
          </div>
        </div>
      ) : (
        <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => setGradeOpen(true)} disabled={!canReview}>Grade this speaking</button>
      )}

      {gradeOpen && (
        <Modal
          title={returnMode ? 'Return for revision' : 'Submit evaluation'}
          onClose={() => setGradeOpen(false)}
          footer={<>
            <button className="btn btn-ghost" onClick={() => setGradeOpen(false)}>Cancel</button>
            <button className={`btn ${returnMode ? 'btn-danger' : 'btn-primary'}`} onClick={submitGrade} disabled={busy || (!returnMode && grade.score === '')}>
              {busy ? 'Saving…' : returnMode ? 'Return to student' : 'Submit evaluation'}
            </button>
          </>}
        >
          <InlineError error={err} />
          {!returnMode && (
            <label className="field">
              <span style={{ fontSize: '.8rem', fontWeight: 600 }}>Score ({min}–{max}{session.limits?.allowDecimalGrades ? ', decimals allowed' : ', whole numbers only'})</span>
              <input className="input" type="number" min={min} max={max} step={session.limits?.allowDecimalGrades ? 0.1 : 1} value={grade.score} onChange={(e) => setGrade((g) => ({ ...g, score: e.target.value }))} autoFocus />
            </label>
          )}
          <label className="field">
            <span style={{ fontSize: '.8rem', fontWeight: 600 }}>{returnMode ? 'What should the student change?' : 'Written feedback'}</span>
            <textarea className="input" value={grade.feedback} onChange={(e) => setGrade((g) => ({ ...g, feedback: e.target.value }))} placeholder={t('teacher.feedbackPlaceholder')} />
          </label>
          {!returnMode && session.limits?.rubricEnabled && (
            <fieldset style={{ border: 0, padding: 0 }}>
              <legend className="eyebrow" style={{ marginBottom: 8 }}>{t('teacher.rubric')}</legend>
              {session.limits.rubricCriteria.map((c) => {
                const row = grade.rubric.find((r) => r.criterion === c) || { criterion: c, score: '', comment: '' };
                return (
                  <div className="row" key={c} style={{ marginBottom: 6 }}>
                    <span className="small" style={{ width: 110 }}>{c}</span>
                    <input className="input" style={{ maxWidth: 90 }} type="number" min={min} max={max} step={0.1} value={row.score} aria-label={`${c} score`}
                      onChange={(e) => setGrade((g) => ({ ...g, rubric: [...g.rubric.filter((r) => r.criterion !== c), { ...row, score: Number(e.target.value) }] }))} />
                  </div>
                );
              })}
            </fieldset>
          )}
          <p className="tiny muted">
            The grade is stored as a structured record, the student is notified, and their average recalculates from graded speakings only.
          </p>
          <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setReturnMode((v) => !v)}>
            {returnMode ? 'Back to grading' : 'Return for revision instead'}
          </button>
        </Modal>
      )}
    </div>
  );
}

export function Tasks() {
  const t = useT();
  const [tasks, setTasks] = useState(null);
  const [students, setStudents] = useState([]);
  const [groups, setGroups] = useState([]);
  const [form, setForm] = useState({ title: '', prompt: '', groupId: '', dueAt: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => api('/users/tasks').then((d) => setTasks(d.items)).catch(setErr);
  useEffect(() => {
    load();
    api('/users?role=student&limit=100').then((d) => setStudents(d.items)).catch(() => {});
    api('/users/groups/all').then((d) => setGroups(d.items)).catch(() => {});
  }, []);
  const create = async (e) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api('/users/tasks', {
        method: 'POST',
        body: {
          title: form.title,
          prompt: form.prompt,
          groupId: form.groupId || undefined,
          dueAt: form.dueAt || undefined,
          studentIds: form.groupId ? [] : students.map((s) => s.id),
        },
      });
      setForm({ title: '', prompt: '', groupId: '', dueAt: '' });
      load();
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <div><h1>{t('nav.tasks')}</h1><p className="muted small">{t('teacher.tasksSubtitle')}</p></div>
      <div className="grid cols-2">
        <div className="card pad">
          <h2 style={{ marginBottom: 10 }}>New task</h2>
          <InlineError error={err} />
          <form className="stack" onSubmit={create} style={{ gap: 10, marginTop: 10 }}>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>Title</span>
              <input className="input" required value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} /></label>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>Prompt</span>
              <textarea className="input" required value={form.prompt} onChange={(e) => setForm((f) => ({ ...f, prompt: e.target.value }))} placeholder={t('teacher.promptPlaceholder')} /></label>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>Assign to</span>
              <select value={form.groupId} onChange={(e) => setForm((f) => ({ ...f, groupId: e.target.value }))}>
                <option value="">All my students</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.studentCount})</option>)}
              </select></label>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>Due</span>
              <input className="input" type="datetime-local" value={form.dueAt} onChange={(e) => setForm((f) => ({ ...f, dueAt: e.target.value }))} /></label>
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create task'}</button>
          </form>
        </div>
        <div className="card pad">
          <h2 style={{ marginBottom: 10 }}>Open tasks</h2>
          {!tasks ? <Loading rows={2} /> : tasks.length === 0 ? <Empty title={t('teacher.noTasks')} /> : (
            <div className="stack" style={{ gap: 14 }}>
              {tasks.map((t) => (
                <div key={t.id}>
                  <div className="row between"><strong>{t.title}</strong><span className="pill">{t.status}</span></div>
                  <div className="tiny muted">{t.prompt}</div>
                  <div className="tiny muted">{t.assignedCount} students · due {t.dueAt ? fmtDate(t.dueAt) : 'anytime'}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function TeacherAnalytics() {
  const t = useT();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { api('/analytics/teacher').then(setD).catch(setErr); }, []);
  if (err) return <InlineError error={err} />;
  if (!d) return <Loading />;
  return (
    <div className="stack">
      <div><h1>{t('nav.analytics')}</h1><p className="muted small">{t('teacher.analyticsSubtitle')}</p></div>
      <div className="grid cols-3">
        <div className="stat"><div className="eyebrow">{t('nav.students')}</div><div className="k">{d.totals.students}</div></div>
        <div className="stat"><div className="eyebrow">{t('teacher.pending')}</div><div className="k">{d.totals.pending}</div></div>
        <div className="stat"><div className="eyebrow">{t('teacher.averageYourGrades')}</div><div className="k">{d.totals.average ?? '—'}</div></div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>Grade distribution</h2>
        {d.distribution.length === 0 ? <Empty title={t('teacher.noGrades')}>{t('teacher.distributionAfter')}</Empty> : (
          <>
            <div className="spark">
              {d.distribution.map((b) => <span key={b.bucket} style={{ height: `${Math.min(100, b.count * 14)}%` }} />)}
            </div>
            <div className="row" style={{ gap: 10, marginTop: 8 }}>
              {d.distribution.map((b) => <span key={b.bucket} className="tiny muted">{b.bucket}–{b.bucket + 1}: {b.count}</span>)}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
