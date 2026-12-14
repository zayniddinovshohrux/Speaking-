import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate, fmtDateTime, useSession, nameOf } from '../api.jsx';
import { Alert, Empty, Field, InlineError, Loading, Modal, useToast } from '../components.jsx';
import { Submissions } from './Teacher.jsx';
import { useT } from '../i18n.jsx';

export function AdminOverview() {
  const t = useT();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { api('/analytics/tenant').then(setD).catch(setErr); }, []);
  return (
    <div className="stack">
      <div><h1>{t('admin.title')}</h1><p className="muted small">{t('admin.centreSubtitle')}</p></div>
      <InlineError error={err} />
      {!d ? <Loading /> : (
        <>
          <div className="grid cols-3">
            <div className="stat"><div className="eyebrow">{t('admin.totalStudents')}</div><div className="k">{d.totals.students}</div></div>
            <div className="stat"><div className="eyebrow">{t('nav.teachers')}</div><div className="k">{d.totals.teachers}</div></div>
            <div className="stat"><div className="eyebrow">{t('admin.speakingsSubmitted')}</div><div className="k">{d.totals.submissions}</div><p className="small muted">{t('admin.pendingReviewCount', { count: d.totals.pendingReview })}</p></div>
          </div>
          <div className="grid cols-3">
            <div className="stat"><div className="eyebrow">{t('common.graded')}</div><div className="k">{d.totals.graded}</div></div>
            <div className="stat"><div className="eyebrow">{t('admin.centreAverage')}</div><div className="k">{d.totals.averageScore ?? '—'}<small> / {d.totals.averageScaleMax}</small></div><p className="small muted">{t('admin.acrossAll')}</p></div>
            <div className="stat"><div className="eyebrow">{t('admin.returnedRevision')}</div><div className="k">{d.byStatus.returned || 0}</div></div>
          </div>
          <div className="card pad">
            <div className="row between" style={{ marginBottom: 10 }}><h2>{t('admin.volume')}</h2><span className="tiny muted">{t('admin.last6Weeks')}</span></div>
            {d.weeklyVolume.length === 0 ? <Empty title={t('admin.noSubmissions')} /> : (
              <div className="spark">
                {d.weeklyVolume.map((w) => <span key={w.date} style={{ height: `${Math.min(100, w.count * 16)}%` }} title={`${w.date}: ${w.count}`} />)}
              </div>
            )}
          </div>
          <div className="card pad">
            <h2 style={{ marginBottom: 10 }}>Teacher workload</h2>
            {d.teacherWorkload.length === 0 ? <Empty title={t('teacher.noGrades')} /> : (
              <div className="table-wrap"><table className="table">
                <thead><tr><th>{t('admin.teacherCol')}</th><th>{t('common.graded')}</th><th>{t('admin.average')}</th></tr></thead>
                <tbody>{d.teacherWorkload.map((t) => <tr key={t.teacherId}><td>{t.name}</td><td>{t.graded}</td><td>{t.average}</td></tr>)}</tbody>
              </table></div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function AdminPeople({ role }) {
  const t = useT();
  const [rows, setRows] = useState(null);
  const [teachers, setTeachers] = useState([]);
  const [err, setErr] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [reset, setReset] = useState(null);
  const [toastPw, setToastPw] = useState(null);
  const [form, setForm] = useState({ firstName: '', lastName: '', username: '', role, teacherId: '', level: 'A2' });
  const toast = useToast();

  const load = () => api(`/users?role=${role}&limit=200`).then((d) => setRows(d.items)).catch(setErr);
  useEffect(() => { setRows(null); load(); api('/users/teachers').then((d) => setTeachers(d.items)).catch(() => {}); }, [role]); // eslint-disable-line

  const create = async (e) => {
    e.preventDefault(); setErr(null);
    try {
      const res = await api('/users', { method: 'POST', body: { ...form, role, teacherId: form.teacherId || undefined } });
      setCreateOpen(false);
      setForm({ firstName: '', lastName: '', username: '', role, teacherId: '', level: 'A2' });
      if (res.temporaryPassword) setToastPw({ username: res.user.username, password: res.temporaryPassword });
      toast('User created.');
      load();
    } catch (e2) { setErr(e2); }
  };

  const doReset = async (u) => {
    try {
      const res = await api(`/users/${u.id}/reset-password`, { method: 'POST', body: {} });
      setReset(null);
      setToastPw({ username: u.username, password: res.temporaryPassword });
    } catch (e) { setErr(e); }
  };

  const toggleStatus = async (u) => {
    try {
      await api(`/users/${u.id}`, { method: 'PATCH', body: { accountStatus: u.accountStatus === 'active' ? 'suspended' : 'active' } });
      load();
    } catch (e) { setErr(e); }
  };

  return (
    <div className="stack">
      <div className="row between">
        <div><h1>{role === 'student' ? t('nav.students') : t('nav.teachers')}</h1><p className="muted small">{t('admin.peopleSubtitle')}</p></div>
        <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>{role === 'student' ? t('admin.addStudent') : t('admin.addTeacher')}</button>
      </div>
      <InlineError error={err} />
      <div className="card" style={{ overflowX: 'auto' }}>
        {!rows ? <div className="pad"><Loading rows={2} /></div> : rows.length === 0 ? <Empty title={t('admin.nobody')}>{t('admin.createFirst')}</Empty> : (
          <table className="table">
            <thead><tr><th>{t('admin.name')}</th><th>{t('auth.username')}</th><th>{role === 'student' ? t('teacher.level') : t('teacher.status')}</th><th>{t('teacher.status')}</th><th /></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td><strong>{nameOf(u)}</strong>{u.mustChangePassword && <div className="tiny muted">must change password</div>}</td>
                  <td className="small">@{u.username}</td>
                  <td className="small">{role === 'student' ? u.studentProfile?.level || '—' : u.teacherProfile?.headline || '—'}</td>
                  <td><span className={`pill ${u.accountStatus === 'active' ? 'pill-ok' : 'pill-warn'}`}>{u.accountStatus}</span></td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <button className="btn btn-sm btn-ghost" onClick={() => setReset(u)}>Reset password</button>
                      <button className="btn btn-sm btn-ghost" onClick={() => toggleStatus(u)}>{u.accountStatus === 'active' ? 'Suspend' : 'Reactivate'}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {createOpen && (
        <Modal title={`Add ${role}`} onClose={() => setCreateOpen(false)}
          footer={<><button className="btn btn-ghost" onClick={() => setCreateOpen(false)}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={create}>{t('admin.createAccount')}</button></>}>
          <InlineError error={err} />
          <form className="stack" onSubmit={create} style={{ gap: 10 }}>
            <div className="grid cols-2" style={{ gap: 10 }}>
              <Field label="First name" id="cfirst"><input id="cfirst" className="input" required value={form.firstName} onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))} /></Field>
              <Field label="Last name" id="clast"><input id="clast" className="input" required value={form.lastName} onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))} /></Field>
            </div>
            <Field label="Username" id="cuser" hint="The user signs in with this."><input id="cuser" className="input" required value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} /></Field>
            {role === 'student' && (
              <>
                <Field label="Level" id="clevel"><input id="clevel" className="input" value={form.level} onChange={(e) => setForm((f) => ({ ...f, level: e.target.value }))} /></Field>
                <Field label="Assign a teacher" id="cteacher" hint="This connects the student to a teacher and opens a chat.">
                  <select id="cteacher" value={form.teacherId} onChange={(e) => setForm((f) => ({ ...f, teacherId: e.target.value }))}>
                    <option value="">Choose later</option>
                    {teachers.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}
                  </select>
                </Field>
              </>
            )}
            <p className="tiny muted">A one-time password is generated and shown to you once. Share it in person through your verified channel.</p>
          </form>
        </Modal>
      )}

      {reset && (
        <Modal title="Reset password" onClose={() => setReset(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setReset(null)}>Cancel</button><button className="btn btn-primary" onClick={() => doReset(reset)}>Generate new password</button></>}>
          <p>Create a new one-time password for <strong>{nameOf(reset)}</strong>. Their old password stops working immediately and they must set a new one at next sign-in.</p>
        </Modal>
      )}

      {toastPw && (
        <Modal title="One-time password" onClose={() => setToastPw(null)} footer={<button className="btn btn-primary" onClick={() => setToastPw(null)}>I have saved it</button>}>
          <Alert kind="warn">This is shown once. It is not stored anywhere you can read later.</Alert>
          <p>Username <strong>@{toastPw.username}</strong></p>
          <div className="card pad" style={{ fontFamily: 'var(--serif)', fontSize: '1.3rem', letterSpacing: '0.04em', textAlign: 'center' }}>{toastPw.password}</div>
        </Modal>
      )}
    </div>
  );
}

export function AdminAccounts() {
  const t = useT();
  const { session, refresh } = useSession();
  const [assignments, setAssignments] = useState(null);
  const [students, setStudents] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [form, setForm] = useState({ teacherId: '', studentId: '' });
  const [err, setErr] = useState(null);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [code, setCode] = useState(session.tenant?.settings?.studentEnrollmentCode || '');
  const toast = useToast();

  const load = () => Promise.all([
    api('/users/assignments'),
    api('/users?role=student&limit=200'),
    api('/users/teachers'),
  ]).then(([a, s, t]) => { setAssignments(a.items); setStudents(s.items); setTeachers(t.items); }).catch(setErr);
  useEffect(() => { load(); }, []); // eslint-disable-line

  const assign = async (e) => {
    e.preventDefault(); setErr(null);
    try { await api('/users/assignments', { method: 'POST', body: form }); setForm({ teacherId: '', studentId: '' }); toast('Teacher connected to student.'); load(); } catch (e2) { setErr(e2); }
  };
  const unassign = async (id) => {
    try { await api(`/users/assignments/${id}`, { method: 'DELETE' }); toast('Connection removed.'); load(); } catch (e) { setErr(e); }
  };
  const rotate = async () => {
    try { const res = await api('/settings/rotate-enrollment-code', { method: 'POST', body: {} }); setCode(res.studentEnrollmentCode); setRotateOpen(false); toast('Enrollment code replaced. The old code no longer works.'); } catch (e) { setErr(e); }
  };

  return (
    <div className="stack">
      <div><h1>{t('nav.accounts')}</h1><p className="muted small">{t('admin.peopleSubtitle')}</p></div>
      <InlineError error={err} />
      <div className="grid cols-2">
        <div className="card pad">
          <h2 style={{ marginBottom: 10 }}>Connect teacher and student</h2>
          <form className="stack" onSubmit={assign} style={{ gap: 10 }}>
            <Field label="Teacher" id="ateacher"><select id="ateacher" required value={form.teacherId} onChange={(e) => setForm((f) => ({ ...f, teacherId: e.target.value }))}><option value="">Choose a teacher</option>{teachers.map((t) => <option key={t.id} value={t.id}>{t.fullName}</option>)}</select></Field>
            <Field label="Student" id="astudent"><select id="astudent" required value={form.studentId} onChange={(e) => setForm((f) => ({ ...f, studentId: e.target.value }))}><option value="">Choose a student</option>{students.map((s) => <option key={s.id} value={s.id}>{nameOf(s)} (@{s.username})</option>)}</select></Field>
            <button className="btn btn-primary">{t('admin.connect')}</button>
          </form>
        </div>
        <div className="card pad">
          <h2 style={{ marginBottom: 6 }}>Student enrollment code</h2>
          <p className="small muted" style={{ marginBottom: 10 }}>Students use this code to create their own account. It only ever creates student accounts.</p>
          <div className="row between" style={{ background: 'var(--surface-2)', borderRadius: 10, padding: '10px 14px' }}>
            <strong style={{ fontFamily: 'var(--serif)', letterSpacing: '0.08em', fontSize: '1.2rem' }}>{code || '—'}</strong>
            <button className="btn btn-sm btn-ghost" onClick={() => setRotateOpen(true)}>Replace code</button>
          </div>
        </div>
      </div>

      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>Teacher–student connections</h2>
        {!assignments ? <Loading rows={2} /> : assignments.length === 0 ? <Empty title={t('admin.noConnections')}>{t('admin.connect')}</Empty> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>{t('admin.teacherCol')}</th><th>{t('admin.studentCol')}</th><th>{t('admin.connected')}</th><th /></tr></thead>
            <tbody>
              {assignments.map((a) => (
                <tr key={a.id}>
                  <td>{a.teacher?.fullName}</td>
                  <td>{a.student?.fullName} <span className="tiny muted">@{a.student?.username}</span></td>
                  <td className="small">{fmtDate(a.createdAt)}</td>
                  <td><button className="btn btn-sm btn-ghost" onClick={() => unassign(a.id)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>

      {rotateOpen && (
        <Modal title="Replace enrollment code?" onClose={() => setRotateOpen(false)}
          footer={<><button className="btn btn-ghost" onClick={() => setRotateOpen(false)}>Keep current</button><button className="btn btn-danger" onClick={rotate}>Replace code</button></>}>
          <p>Students who have not yet signed up will need the new code. Existing accounts are not affected.</p>
        </Modal>
      )}
    </div>
  );
}

export function AdminGroups() {
  const t = useT();
  const [groups, setGroups] = useState(null);
  const [students, setStudents] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [form, setForm] = useState({ name: '', description: '', teacherIds: [] });
  const [err, setErr] = useState(null);
  const toast = useToast();
  const load = () => api('/users/groups/all').then((d) => setGroups(d.items)).catch(setErr);
  useEffect(() => {
    load();
    api('/users?role=student&limit=200').then((d) => setStudents(d.items)).catch(() => {});
    api('/users/teachers').then((d) => setTeachers(d.items)).catch(() => {});
  }, []);
  const create = async (e) => {
    e.preventDefault(); setErr(null);
    try { await api('/users/groups', { method: 'POST', body: form }); setForm({ name: '', description: '', teacherIds: [] }); toast('Group created.'); load(); } catch (e2) { setErr(e2); }
  };
  const addStudent = async (g, studentId) => {
    if (!studentId) return;
    try { await api(`/users/groups/${g.id}`, { method: 'PATCH', body: { studentIds: [...g.students.map((s) => s.id), studentId] } }); toast('Student added to group.'); load(); } catch (e) { setErr(e); }
  };
  const archive = async (g) => {
    try { await api(`/users/groups/${g.id}`, { method: 'DELETE' }); toast('Group archived.'); load(); } catch (e) { setErr(e); }
  };
  return (
    <div className="stack">
      <div><h1>{t('nav.groups')}</h1><p className="muted small">{t('admin.groupsSubtitle')}</p></div>
      <InlineError error={err} />
      <div className="grid cols-2">
        <div className="card pad">
          <h2 style={{ marginBottom: 10 }}>New group</h2>
          <form className="stack" onSubmit={create} style={{ gap: 10 }}>
            <Field label="Name" id="gname"><input id="gname" className="input" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></Field>
            <Field label="Description" id="gdesc"><input id="gdesc" className="input" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} /></Field>
            <fieldset style={{ border: 0, padding: 0 }}>
              <legend className="small" style={{ fontWeight: 600, marginBottom: 6 }}>Teachers</legend>
              <div className="stack" style={{ gap: 4 }}>
                {teachers.map((t) => (
                  <label key={t.id} className="row small" style={{ gap: 6 }}>
                    <input type="checkbox" checked={form.teacherIds.includes(t.id)} onChange={(e) => setForm((f) => ({ ...f, teacherIds: e.target.checked ? [...f.teacherIds, t.id] : f.teacherIds.filter((x) => x !== t.id) }))} /> {t.fullName}
                  </label>
                ))}
              </div>
            </fieldset>
            <button className="btn btn-primary">{t('admin.createGroup')}</button>
          </form>
        </div>
        <div className="card pad">
          <h2 style={{ marginBottom: 10 }}>Groups</h2>
          {!groups ? <Loading rows={2} /> : groups.length === 0 ? <Empty title={t('admin.noGroups')} /> : (
            <div className="stack" style={{ gap: 16 }}>
              {groups.map((g) => (
                <div key={g.id}>
                  <div className="row between"><strong>{g.name}</strong><button className="btn btn-sm btn-ghost" onClick={() => archive(g)}>Archive</button></div>
                  <div className="tiny muted">{g.description}</div>
                  <div className="tiny muted">{g.teachers.map((t) => t.fullName).join(', ') || 'No teacher'} · {g.studentCount} students</div>
                  <div className="row" style={{ marginTop: 6, gap: 6, flexWrap: 'wrap' }}>
                    {g.students.map((s) => <span key={s.id} className="pill">{s.fullName}</span>)}
                  </div>
                  <select aria-label={`Add student to ${g.name}`} style={{ marginTop: 8, maxWidth: 260 }} value="" onChange={(e) => addStudent(g, e.target.value)}>
                    <option value="">Add a student…</option>
                    {students.filter((s) => !g.students.some((x) => x.id === s.id)).map((s) => <option key={s.id} value={s.id}>{nameOf(s)}</option>)}
                  </select>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function AdminSubmissions() {
  const t = useT();
  return <Submissions scope="center_admin" />;
}

export function AdminBranding() {
  const t = useT();
  const { session, refresh } = useSession();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [err, setErr] = useState(null);
  const [saved, setSaved] = useState(false);
  const [code, setCode] = useState('');

  useEffect(() => {
    api('/settings').then((d) => {
      setData(d);
      setCode(d.tenant.settings.studentEnrollmentCode);
      setForm({
        name: d.tenant.name,
        branding: { ...d.tenant.branding },
        footer: { ...d.tenant.footer },
        contact: { ...d.tenant.contact },
        features: { ...d.tenant.features },
        settings: { ...d.tenant.settings },
      });
    }).catch(setErr);
  }, []);
  if (err && !form) return <InlineError error={err} />;
  if (!form) return <Loading />;

  const save = async (e) => {
    e.preventDefault(); setErr(null); setSaved(false);
    try {
      const payload = {
        name: form.name,
        branding: form.branding,
        footer: form.footer,
        contact: form.contact,
        features: form.features,
        settings: {
          gradingScaleMin: Number(form.settings.gradingScaleMin),
          gradingScaleMax: Number(form.settings.gradingScaleMax),
          audioRetentionDays: Number(form.settings.audioRetentionDays),
          maxRecordingSeconds: Number(form.settings.maxRecordingSeconds),
          minRecordingSeconds: Number(form.settings.minRecordingSeconds),
          allowDecimalGrades: form.settings.allowDecimalGrades,
          rubricEnabled: form.settings.rubricEnabled,
          allowStudentTranscriptTyping: form.settings.allowStudentTranscriptTyping,
          rubricCriteria: form.settings.rubricCriteria,
        },
      };
      await api('/settings', { method: 'PATCH', body: payload });
      setSaved(true); refresh();
    } catch (e2) { setErr(e2); }
  };
  const setB = (k) => (e) => setForm((f) => ({ ...f, branding: { ...f.branding, [k]: e.target.value } }));
  const setSet = (k) => (e) => setForm((f) => ({ ...f, settings: { ...f.settings, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value } }));
  const integration = data.integrationStatus;

  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <div><h1>{t('nav.branding')}</h1><p className="muted small">{t('admin.brandingSubtitle')}</p></div>
      <InlineError error={err} />
      {saved && <Alert kind="info">Saved. Changes appear for everyone in your centre immediately.</Alert>}
      <form className="stack" onSubmit={save}>
        <section className="card pad">
          <h2 style={{ marginBottom: 12 }}>Identity</h2>
          <div className="stack" style={{ gap: 12 }}>
            <Field label="Learning centre name" id="tname"><input id="tname" className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></Field>
            <Field label="Welcome message" id="twelcome"><input id="twelcome" className="input" value={form.branding.welcomeMessage || ''} onChange={setB('welcomeMessage')} /></Field>
            <div className="grid cols-2" style={{ gap: 10 }}>
              <Field label="Primary colour" id="tprimary"><input id="tprimary" className="input" type="color" value={form.branding.primary} onChange={setB('primary')} style={{ padding: 4, height: 40 }} /></Field>
              <Field label="Accent colour" id="taccent"><input id="taccent" className="input" type="color" value={form.branding.accent} onChange={setB('accent')} style={{ padding: 4, height: 40 }} /></Field>
            </div>
            <div className="grid cols-2" style={{ gap: 10 }}>
              <Field label="Footer label" id="tflabel" hint="Shown as “Powered by XStudio and …”"><input id="tflabel" className="input" value={form.footer.label || ''} onChange={(e) => setForm((f) => ({ ...f, footer: { ...f.footer, label: e.target.value } }))} /></Field>
              <Field label="Footer link" id="tfurl" hint="Your official public page. Leave blank until it is confirmed."><input id="tfurl" className="input" value={form.footer.url || ''} onChange={(e) => setForm((f) => ({ ...f, footer: { ...f.footer, url: e.target.value } }))} placeholder="https://" /></Field>
            </div>
          </div>
        </section>

        <section className="card pad">
          <h2 style={{ marginBottom: 12 }}>Grading</h2>
          <div className="grid cols-3">
            <Field label="Minimum" id="gmin"><input id="gmin" className="input" type="number" value={form.settings.gradingScaleMin} onChange={setSet('gradingScaleMin')} /></Field>
            <Field label="Maximum" id="gmax"><input id="gmax" className="input" type="number" value={form.settings.gradingScaleMax} onChange={setSet('gradingScaleMax')} /></Field>
            <Field label="Audio kept (days)" id="gret"><input id="gret" className="input" type="number" min="0" max="3650" value={form.settings.audioRetentionDays} onChange={setSet('audioRetentionDays')} /></Field>
          </div>
          <div style={{ marginTop: 8 }}>
            <div className="toggle"><div><strong className="small">Allow decimal scores</strong><p className="tiny muted">Teachers can enter 8.2, not only whole numbers.</p></div>
              <button type="button" className="switch" role="switch" aria-checked={form.settings.allowDecimalGrades} aria-label="Allow decimal scores" onClick={() => setForm((f) => ({ ...f, settings: { ...f.settings, allowDecimalGrades: !f.settings.allowDecimalGrades } }))} /></div>
            <div className="toggle"><div><strong className="small">Rubric fields</strong><p className="tiny muted">Adds per-criterion scoring to the evaluation form.</p></div>
              <button type="button" className="switch" role="switch" aria-checked={form.settings.rubricEnabled} aria-label="Rubric fields" onClick={() => setForm((f) => ({ ...f, settings: { ...f.settings, rubricEnabled: !f.settings.rubricEnabled } }))} /></div>
            <div className="toggle"><div><strong className="small">Allow students to type their transcript</strong><p className="tiny muted">Useful when a microphone is unavailable. Original speech is still kept separately.</p></div>
              <button type="button" className="switch" role="switch" aria-checked={form.settings.allowStudentTranscriptTyping} aria-label="Allow students to type" onClick={() => setForm((f) => ({ ...f, settings: { ...f.settings, allowStudentTranscriptTyping: !f.settings.allowStudentTranscriptTyping } }))} /></div>
          </div>
        </section>

        <section className="card pad">
          <h2 style={{ marginBottom: 12 }}>Features</h2>
          {[['grammarDetection', 'Automatic grammar detection', 'Marks possible issues after each recording.'], ['quotes', 'Motivational quotes', 'Rotating verified quotes on the student home page.'], ['groups', 'Groups & classes', 'Let teachers and admins organise rosters.'], ['teacherCorrections', 'Teacher corrections', 'Let teachers add their own corrections to a transcript.'], ['analytics', 'Analytics', 'Operational dashboards for teachers and admins.']].map(([key, label, hint]) => (
            <div className="toggle" key={key}>
              <div><strong className="small">{label}</strong><p className="tiny muted">{hint}</p></div>
              <button type="button" className="switch" role="switch" aria-checked={form.features[key]} aria-label={label} onClick={() => setForm((f) => ({ ...f, features: { ...f.features, [key]: !f.features[key] } }))} />
            </div>
          ))}
        </section>

        <button className="btn btn-primary" style={{ alignSelf: 'flex-start' }}>{t('admin.saveSettings')}</button>
      </form>

      <section className="card pad">
        <h2 style={{ marginBottom: 10 }}>Integrations</h2>
        <p className="small" style={{ marginBottom: 8 }}><strong>Speech to text:</strong> {integration.speech.message}</p>
        <p className="small" style={{ marginBottom: 8 }}><strong>Grammar:</strong> {integration.grammar.message}</p>
        <p className="small" style={{ marginBottom: 8 }}><strong>Audio storage:</strong> {integration.storage.configured ? 'Configured' : 'Not configured'} — {integration.storage.note}</p>
        <p className="tiny muted">Keys live on the server only. A missing key never fakes a working feature; the app falls back and says so.</p>
      </section>
    </div>
  );
}

export function AdminAnalytics() {
  const t = useT();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { api('/analytics/tenant').then(setD).catch(setErr); }, []);
  if (err) return <InlineError error={err} />;
  if (!d) return <Loading />;
  const labels = { submitted: 'Sent', in_review: 'In review', graded: 'Graded', returned: 'Returned' };
  return (
    <div className="stack">
      <div><h1>{t('nav.analytics')}</h1><p className="muted small">{t('admin.analyticsSubtitle')}</p></div>
      <div className="grid cols-3">
        <div className="stat"><div className="eyebrow">{t('admin.submissionsStat')}</div><div className="k">{d.totals.submissions}</div></div>
        <div className="stat"><div className="eyebrow">{t('admin.pendingReview')}</div><div className="k">{d.totals.pendingReview}</div></div>
        <div className="stat"><div className="eyebrow">{t('teacher.averageScore')}</div><div className="k">{d.totals.averageScore ?? '—'}<small> / {d.totals.averageScaleMax}</small></div></div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>Review status</h2>
        <div className="stack" style={{ gap: 8 }}>
          {Object.entries(labels).map(([key, label]) => {
            const count = d.byStatus[key] || 0;
            const pct = d.totals.submissions ? Math.round((count / d.totals.submissions) * 100) : 0;
            return (
              <div key={key}>
                <div className="row between small"><span>{label}</span><span className="muted">{count} · {pct}%</span></div>
                <div style={{ height: 8, background: 'var(--surface-2)', borderRadius: 99, marginTop: 4 }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: 'var(--brand)', borderRadius: 99 }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>Six-week volume</h2>
        {d.weeklyVolume.length === 0 ? <Empty title={t('admin.noSubmissions')} /> : (
          <div className="spark">{d.weeklyVolume.map((w) => <span key={w.date} style={{ height: `${Math.min(100, w.count * 16)}%` }} title={`${w.date}: ${w.count}`} />)}</div>
        )}
      </div>
    </div>
  );
}
