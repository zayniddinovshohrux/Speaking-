import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, fmtDate, fmtDateTime, fmtDuration, useSession, nameOf } from '../api.jsx';
import { Empty, InlineError, Loading, Modal, StatusPill, Transcript, useToast } from '../components.jsx';
import { useT } from '../i18n.jsx';
import { ArrowLeft } from 'lucide-react';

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
      <h1>{t('teacher.title')}</h1>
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
              <div className="stack" style={{ gap: 14 }}>
                {d.a.queue.map((s) => (
                  <Link key={s.id} to={`/teacher/submissions/${s.id}`} className="row between" style={{ textDecoration: 'none', color: 'inherit', padding: '10px 0' }}>
                    <div><strong>{s.student}</strong><div className="tiny muted">{s.title} · {fmtDateTime(s.submittedAt)}</div></div>
                    <span className="btn btn-sm btn-ghost">{t('teacher.review')}</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
          <div className="card pad">
            <h2 style={{ marginBottom: 10 }}>{t('teacherStudent.recentlySent')}</h2>
            {d.s.items.length === 0 ? <Empty title={t('teacher.noNew')} /> : (
              <div className="stack" style={{ gap: 14 }}>
                {d.s.items.map((s) => (
                  <Link key={s.id} to={`/teacher/submissions/${s.id}`} className="row between" style={{ textDecoration: 'none', color: 'inherit', padding: '10px 0' }}>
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
      <h1>{t('nav.students')}</h1>
      <label className="sr-only" htmlFor="student-search">{t('teacher.search')}</label>
      <input id="student-search" className="input" placeholder={t('teacher.search')} value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 360 }} />
      <InlineError error={err} />
      {!rows ? <Loading /> : rows.length === 0 ? (
        <div className="card"><Empty title={t('teacher.noStudentsFound')}>{t('teacher.adminConnects')}</Empty></div>
      ) : (
        <div className="card" style={{ overflowX: 'auto', maxWidth: 920 }}>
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
      <Link to="/teacher/students" className="small row" style={{ gap: 6 }}><ArrowLeft size={14} />{t('teacherStudent.back')}</Link>
      <div className="row between">
        <div>
          <h1>{nameOf(d.student)}</h1>
          <p className="muted small">@{d.student.username} · {t('teacher.level')} {d.student.studentProfile?.level || '—'} · {t('teacherStudent.joined', { date: fmtDate(d.student.studentProfile?.joinedAt) })}</p>
        </div>
        <Link className="btn btn-primary" to="/chats">{t('teacherStudent.message')}</Link>
      </div>
      <div className="grid cols-3">
        <div className="stat"><div className="eyebrow">{t('teacher.averageScore')}</div><div className="k">{d.stats.averageScore ?? '—'}</div><p className="small muted">{t('teacher.gradedCount', { count: d.stats.gradedCount })}</p></div>
        <div className="stat"><div className="eyebrow">{t('teacher.submittedCol')}</div><div className="k">{d.stats.submittedCount}</div></div>
        <div className="stat"><div className="eyebrow">{t('teacher.primaryTeacher')}</div><div className="small" style={{ marginTop: 10 }}>{d.primaryTeacher?.fullName || t('teacher.notSet')}</div></div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>{t('teacherStudent.speakingHistory')}</h2>
        {d.submissions.length === 0 ? <Empty title={t('history.empty')} /> : (
          <div className="stack" style={{ gap: 14 }}>
            {d.submissions.map((s) => (
              <Link key={s.id} to={`/teacher/submissions/${s.id}`} className="row between" style={{ textDecoration: 'none', color: 'inherit', padding: '10px 0' }}>
                <div><strong>{s.title}</strong><div className="tiny muted">{fmtDate(s.submittedAt)} · {fmtDuration(s.durationMs)} · {t('teacherStudent.issues', { count: s.grammarErrorCount })}</div></div>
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
      <h1>{t('nav.submissions')}</h1>
      <label className="sr-only" htmlFor="status-filter">{t('teacher.filterByStatus')}</label>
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
                  <td><span className="cell-title">{s.title}</span><div className="tiny muted cell-sub">{s.transcriptPreview}…</div></td>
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
          <span className="small muted">{t('history.page', { page, pages: rows.pagination.pages })}</span>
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

  const max = session.limits?.gradingScaleMax ?? 9;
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
      toast(t('grade.correctionAdded')); setShowNote(false); setNote({ suggestion: '', explanation: '', category: 'grammar' }); load();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const removeNote = async (fid) => {
    try { await api(`/submissions/${id}/findings/${fid}`, { method: 'DELETE' }); toast(t('grade.correctionRemoved')); load(); } catch (e) { setErr(e); }
  };
  const markReview = async () => {
    try { await api(`/submissions/${id}/status`, { method: 'PATCH', body: { status: 'in_review' } }); toast(t('grade.markedInReview')); load(); } catch (e) { setErr(e); }
  };
  const submitGrade = async () => {
    setBusy(true); setErr(null);
    try {
      await api(`/submissions/${id}/grade`, {
        method: 'POST',
        body: { score: Number(grade.score), feedback: grade.feedback, rubric: grade.rubric, returnForRevision: returnMode || undefined },
      });
      toast(returnMode ? t('grade.returnedToast') : t('grade.savedToast'));
      setGradeOpen(false); setReturnMode(false); load();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const play = async () => {
    try {
      const r = await fetch(`/api/v1/submissions/${id}/audio`, { credentials: 'include' });
      if (!r.ok) throw new Error(t('history.audioGone'));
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
          <Link to={session.user.role === 'center_admin' ? '/admin/submissions' : '/teacher/submissions'} className="small row" style={{ gap: 6 }}><ArrowLeft size={14} />{t('nav.submissions')}</Link>
          <h1 style={{ marginTop: 6 }}>{d.title}</h1>
          <p className="muted small">{t('review.sentLine', { name: d.student?.fullName, date: fmtDateTime(d.submittedAt), duration: d.durationMs ? fmtDuration(d.durationMs) : t('review.typedTranscript') })}{d.transcriptEdited ? ` · ${t('review.editedByStudent')}` : ''}</p>
        </div>
        <StatusPill status={d.status} />
      </div>
      <InlineError error={err} />

      <div className="card pad">
        <div className="row between" style={{ marginBottom: 10 }}>
          <h2>{t('teacher.originalTranscript')}</h2>
          <div className="row">
            {d.audio.available && <button className="btn btn-sm btn-ghost" onClick={play}>{t('review.playAudio')}</button>}
            {d.status === 'submitted' && <button className="btn btn-sm btn-ghost" onClick={markReview}>{t('review.startReview')}</button>}
          </div>
        </div>
        {audioUrl && <audio controls src={audioUrl} style={{ width: '100%', marginBottom: 12 }} />}
        <label className="sr-only" htmlFor="review-text">Transcript — select words to add a correction</label>
        <textarea id="review-text" readOnly value={d.originalTranscript} onMouseUp={onSelect} onKeyUp={onSelect} onSelect={onSelect} onTouchEnd={onSelect} style={{ width: '100%', minHeight: 150, padding: '16px 18px', lineHeight: 1.9, background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 12 }} />
        <div style={{ marginTop: 12 }}>
          <Transcript text={d.originalTranscript} findings={d.findings} />
        </div>
        <p className="tiny muted" style={{ marginTop: 8 }}>{t('review.selectWordsHint')}</p>
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <span className="pill pill-info">{t('review.automatedCount', { count: d.findings.filter((f) => f.source === 'ai').length })}</span>
          <span className="pill pill-warn">{t('review.teacherCount', { count: mine.length })}</span>
          {d.recognitionConfidence != null && <span className="pill">{t('review.recognition', { pct: Math.round(d.recognitionConfidence * 100) })}</span>}
        </div>
      </div>

      {showNote ? (
        <div className="card pad">
          <h2 style={{ marginBottom: 8 }}>{t('review.addCorrection')}</h2>
          <p className="small muted" style={{ marginBottom: 10 }}>{t('review.selectedText', { text: sel.text })}</p>
          <div className="stack" style={{ gap: 10 }}>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>{t('review.suggestedCorrection')}</span>
              <input className="input" value={note.suggestion} onChange={(e) => setNote((n) => ({ ...n, suggestion: e.target.value }))} /></label>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>{t('review.explanationLabel')}</span>
              <textarea className="input" value={note.explanation} onChange={(e) => setNote((n) => ({ ...n, explanation: e.target.value }))} /></label>
            <div className="row">
              <button className="btn btn-primary" onClick={addNote} disabled={busy || !sel.text}>{t('review.saveCorrection')}</button>
              <button className="btn btn-ghost" onClick={() => setShowNote(false)}>{t('common.cancel')}</button>
            </div>
          </div>
        </div>
      ) : (
        <button className="btn btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => (sel.text ? setShowNote(true) : toast(t('grade.selectFirst')))}>{t('review.addCorrection')}</button>
      )}

      {mine.length > 0 && (
        <div className="card pad">
          <h2 style={{ marginBottom: 10 }}>{t('review.yourCorrections')}</h2>
          <div className="stack" style={{ gap: 10 }}>
            {mine.map((f) => (
              <div key={f.id} className="row between">
                <div><strong>“{f.original}” → {f.suggestion || t('review.changeNeeded')}</strong><div className="tiny muted">{f.explanation}</div></div>
                {d.status !== 'graded' && <button className="btn btn-sm btn-danger" onClick={() => removeNote(f.id)}>{t('review.remove')}</button>}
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
              <p className="small muted" style={{ maxWidth: 620 }}>{d.grade.feedback || t('review.noWrittenFeedback')}</p>
              <p className="tiny muted">{t('review.gradedAt', { date: fmtDateTime(d.grade.gradedAt) })}</p>
            </div>
            <button className="btn btn-ghost" onClick={() => { setGrade({ score: String(d.grade.score), feedback: d.grade.feedback || '', rubric: d.grade.rubric || [] }); setGradeOpen(true); }}>{t('common.edit')}</button>
          </div>
        </div>
      ) : (
        <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }} onClick={() => setGradeOpen(true)} disabled={!canReview}>{t('review.gradeSpeaking')}</button>
      )}

      {gradeOpen && (
        <Modal
          title={returnMode ? t('grade.returnForRevision') : t('grade.submitEvaluation')}
          onClose={() => setGradeOpen(false)}
          footer={<>
            <button className="btn btn-ghost" onClick={() => setGradeOpen(false)}>{t('common.cancel')}</button>
            <button className={`btn ${returnMode ? 'btn-danger' : 'btn-primary'}`} onClick={submitGrade} disabled={busy || (!returnMode && grade.score === '')}>
              {busy ? t('grade.saving') : returnMode ? t('grade.returnToStudent') : t('grade.submitEvaluation')}
            </button>
          </>}
        >
          <InlineError error={err} />
          {!returnMode && (
            <label className="field">
              <span style={{ fontSize: '.8rem', fontWeight: 600 }}>{session.limits?.allowDecimalGrades === false ? t('grade.scoreWhole') : t('grade.scoreHalf')}</span>
              <input className="input" type="number" min={min} max={max} step={session.limits?.allowDecimalGrades === false ? 1 : 0.5} value={grade.score} onChange={(e) => setGrade((g) => ({ ...g, score: e.target.value }))} autoFocus />
            </label>
          )}
          <label className="field">
            <span style={{ fontSize: '.8rem', fontWeight: 600 }}>{returnMode ? t('grade.returnReasonLabel') : t('grade.feedbackLabel')}</span>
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
                    <input className="input" style={{ maxWidth: 90 }} type="number" min={min} max={max} step={session.limits?.allowDecimalGrades === false ? 1 : 0.5} value={row.score} aria-label={`${c} score`}
                      onChange={(e) => setGrade((g) => ({ ...g, rubric: [...g.rubric.filter((r) => r.criterion !== c), { ...row, score: Number(e.target.value) }] }))} />
                  </div>
                );
              })}
            </fieldset>
          )}
          <p className="tiny muted">{t('grade.structuredNote')}</p>
          <button type="button" className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setReturnMode((v) => !v)}>
            {returnMode ? t('grade.backToGrading') : t('grade.returnInstead')}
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
      <h1>{t('nav.tasks')}</h1>
      <div className="grid cols-2">
        <div className="card pad">
          <h2 style={{ marginBottom: 10 }}>{t('tasks.newTask')}</h2>
          <InlineError error={err} />
          <form className="stack" onSubmit={create} style={{ gap: 14, marginTop: 12 }}>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>{t('tasks.titleLabel')}</span>
              <input className="input" required value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} /></label>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>{t('tasks.promptLabel')}</span>
              <textarea className="input" required value={form.prompt} onChange={(e) => setForm((f) => ({ ...f, prompt: e.target.value }))} placeholder={t('teacher.promptPlaceholder')} /></label>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>{t('tasks.assignTo')}</span>
              <select value={form.groupId} onChange={(e) => setForm((f) => ({ ...f, groupId: e.target.value }))}>
                <option value="">{t('tasks.allMyStudents')}</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.studentCount})</option>)}
              </select></label>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>{t('tasks.dueLabel')}</span>
              <input className="input" type="datetime-local" value={form.dueAt} onChange={(e) => setForm((f) => ({ ...f, dueAt: e.target.value }))} /></label>
            <button className="btn btn-primary" disabled={busy}>{busy ? t('tasks.creating') : t('tasks.createTask')}</button>
          </form>
        </div>
        <div className="card pad">
          <h2 style={{ marginBottom: 10 }}>{t('tasks.openTasks')}</h2>
          {!tasks ? <Loading rows={2} /> : tasks.length === 0 ? <Empty title={t('teacher.noTasks')} /> : (
            <div className="stack" style={{ gap: 20 }}>
              {tasks.map((task) => (
                <div key={task.id}>
                  <div className="row between"><strong>{task.title}</strong><span className="pill">{task.status}</span></div>
                  <div className="small muted" style={{ marginTop: 4, lineHeight: 1.55 }}>{task.prompt}</div>
                  <div className="tiny muted">{t('tasks.studentsCount', { count: task.assignedCount })} · {task.dueAt ? t('tasks.dueLine', { date: fmtDate(task.dueAt) }) : t('tasks.dueAnytime')}</div>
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
      <h1>{t('nav.analytics')}</h1>
      <div className="grid cols-3">
        <div className="stat"><div className="eyebrow">{t('nav.students')}</div><div className="k">{d.totals.students}</div></div>
        <div className="stat"><div className="eyebrow">{t('teacher.pending')}</div><div className="k">{d.totals.pending}</div></div>
        <div className="stat"><div className="eyebrow">{t('teacher.averageYourGrades')}</div><div className="k">{d.totals.average ?? '—'}</div></div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>{t('teacher.gradeDistribution')}</h2>
        {d.distribution.length === 0 ? <Empty title={t('teacher.noGrades')}>{t('teacher.distributionAfter')}</Empty> : (
          <>
            <div className="spark">
              {d.distribution.map((b) => <span key={b.bucket} style={{ height: `${Math.max(8, (b.count / Math.max(1, ...d.distribution.map((x) => x.count))) * 100)}%` }} />)}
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
