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
      <h1>{t('admin.title')}</h1>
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
                {d.weeklyVolume.map((w) => <span key={w.date} style={{ height: `${Math.max(8, (w.count / Math.max(1, ...d.weeklyVolume.map((x) => x.count))) * 100)}%` }} title={`${w.date}: ${w.count}`} />)}
              </div>
            )}
          </div>
          <div className="card pad">
            <h2 style={{ marginBottom: 10 }}>{t('admin.workload')}</h2>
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
      toast(t('admin.userCreated'));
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
        {role === 'student' ? <h1>{t('nav.students')}</h1> : <span />}
        <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>{role === 'student' ? t('admin.addStudent') : t('admin.addTeacher')}</button>
      </div>
      <InlineError error={err} />
      <div className="card" style={{ overflowX: 'auto', maxWidth: 920 }}>
        {!rows ? <div className="pad"><Loading rows={2} /></div> : rows.length === 0 ? <Empty title={t('admin.nobody')}>{t('admin.createFirst')}</Empty> : (
          <table className="table">
            <thead><tr><th>{t('admin.name')}</th><th>{t('auth.username')}</th>{role === 'student' && <th>{t('teacher.level')}</th>}<th>{t('teacher.status')}</th><th>{t('admin.actions')}</th></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td><strong>{nameOf(u)}</strong>{u.mustChangePassword && <div className="tiny muted">{t('admin.mustChangePassword')}</div>}</td>
                  <td className="small">@{u.username}</td>
                  {role === 'student' && <td className="small">{u.studentProfile?.level || '—'}</td>}
                  <td><span className={`pill ${u.accountStatus === 'active' ? 'pill-ok' : 'pill-warn'}`}>{t(`account.${u.accountStatus}`)}</span></td>
                  <td>
                    <div className="row" style={{ gap: 6 }}>
                      <button className="btn btn-sm btn-ghost" onClick={() => setReset(u)}>{t('admin.resetPassword')}</button>
                      <button className="btn btn-sm btn-ghost" onClick={() => toggleStatus(u)}>{u.accountStatus === 'active' ? t('admin.suspend') : t('admin.reactivate')}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {createOpen && (
        <Modal title={role === 'student' ? t('admin.addStudent') : t('admin.addTeacher')} onClose={() => setCreateOpen(false)}
          footer={<><button className="btn btn-ghost" onClick={() => setCreateOpen(false)}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={create}>{t('admin.createAccount')}</button></>}>
          <InlineError error={err} />
          <form className="stack" onSubmit={create} style={{ gap: 10 }}>
            <div className="grid cols-2" style={{ gap: 10 }}>
              <Field label={t('settings.firstName')} id="cfirst"><input id="cfirst" className="input" required value={form.firstName} onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))} /></Field>
              <Field label={t('settings.lastName')} id="clast"><input id="clast" className="input" required value={form.lastName} onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))} /></Field>
            </div>
            <Field label={t('auth.username')} id="cuser" hint={t('settings.usernameHint')}><input id="cuser" className="input" required value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} /></Field>
            {role === 'student' && (
              <>
                <Field label={t('teacher.level')} id="clevel">
                  <select id="clevel" className="input" value={form.level} onChange={(e) => setForm((f) => ({ ...f, level: e.target.value }))}>
                    {['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                </Field>
                <Field label={t('admin.assignTeacher')} id="cteacher" hint={t('accounts.connectHint')}>
                  <select id="cteacher" value={form.teacherId} onChange={(e) => setForm((f) => ({ ...f, teacherId: e.target.value }))}>
                    <option value="">{t('admin.chooseLater')}</option>
                    {teachers.map((x) => <option key={x.id} value={x.id}>{x.fullName}</option>)}
                  </select>
                </Field>
              </>
            )}
            <p className="tiny muted">{t('admin.tempPasswordNote')}</p>
          </form>
        </Modal>
      )}

      {reset && (
        <Modal title={t('admin.resetPasswordTitle')} onClose={() => setReset(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setReset(null)}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={() => doReset(reset)}>{t('admin.generatePassword')}</button></>}>
          <p>{t('admin.resetPasswordBody', { name: nameOf(reset) })}</p>
        </Modal>
      )}

      {toastPw && (
        <Modal title={t('admin.oneTimePassword')} onClose={() => setToastPw(null)} footer={<button className="btn btn-primary" onClick={() => setToastPw(null)}>{t('admin.savedIt')}</button>}>
          <Alert kind="warn">{t('admin.shownOnce')}</Alert>
          <p>{t('admin.usernameLine')} <strong>@{toastPw.username}</strong></p>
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
    try { await api('/users/assignments', { method: 'POST', body: form }); setForm({ teacherId: '', studentId: '' }); toast(t('accounts.connectedToast')); load(); } catch (e2) { setErr(e2); }
  };
  const unassign = async (id) => {
    try { await api(`/users/assignments/${id}`, { method: 'DELETE' }); toast(t('accounts.removedToast')); load(); } catch (e) { setErr(e); }
  };
  const rotate = async () => {
    try { const res = await api('/settings/rotate-enrollment-code', { method: 'POST', body: {} }); setCode(res.studentEnrollmentCode); setRotateOpen(false); toast(t('accounts.codeReplacedToast')); } catch (e) { setErr(e); }
  };

  return (
    <div className="stack">
      <div><h1>{t('accounts.title')}</h1><p className="muted small">{t('accounts.subtitle')}</p></div>
      <InlineError error={err} />
      <div className="grid cols-2">
        <div className="card pad">
          <h2 style={{ marginBottom: 6 }}>{t('accounts.connectTitle')}</h2>
          <p className="small muted" style={{ marginBottom: 10 }}>{t('accounts.connectHint')}</p>
          <form className="stack" onSubmit={assign} style={{ gap: 10 }}>
            <Field label={t('admin.teacherCol')} id="ateacher"><select id="ateacher" required value={form.teacherId} onChange={(e) => setForm((f) => ({ ...f, teacherId: e.target.value }))}><option value="">{t('accounts.chooseTeacher')}</option>{teachers.map((x) => <option key={x.id} value={x.id}>{x.fullName}</option>)}</select></Field>
            <Field label={t('admin.studentCol')} id="astudent"><select id="astudent" required value={form.studentId} onChange={(e) => setForm((f) => ({ ...f, studentId: e.target.value }))}><option value="">{t('accounts.chooseStudent')}</option>{students.map((s) => <option key={s.id} value={s.id}>{nameOf(s)} (@{s.username})</option>)}</select></Field>
            <button className="btn btn-primary">{t('admin.connect')}</button>
          </form>
        </div>
        <div className="card pad">
          <h2 style={{ marginBottom: 6 }}>{t('accounts.enrollmentTitle')}</h2>
          <p className="small muted" style={{ marginBottom: 10 }}>{t('accounts.enrollmentHint')}</p>
          <div className="row between" style={{ background: 'var(--surface-2)', borderRadius: 10, padding: '10px 14px' }}>
            <strong style={{ fontFamily: 'var(--serif)', letterSpacing: '0.08em', fontSize: '1.2rem' }}>{code || '—'}</strong>
            <button className="btn btn-sm btn-ghost" onClick={() => setRotateOpen(true)}>{t('accounts.replaceCode')}</button>
          </div>
        </div>
      </div>

      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>{t('accounts.connectionsTitle')}</h2>
        {!assignments ? <Loading rows={2} /> : assignments.length === 0 ? <Empty title={t('admin.noConnections')}>{t('accounts.connectHint')}</Empty> : (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>{t('admin.teacherCol')}</th><th>{t('admin.studentCol')}</th><th>{t('admin.connected')}</th><th /></tr></thead>
            <tbody>
              {assignments.map((a) => (
                <tr key={a.id}>
                  <td>{a.teacher?.fullName}</td>
                  <td>{a.student?.fullName} <span className="tiny muted">@{a.student?.username}</span></td>
                  <td className="small">{fmtDate(a.createdAt)}</td>
                  <td><button className="btn btn-sm btn-ghost" onClick={() => unassign(a.id)}>{t('accounts.remove')}</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>

      {rotateOpen && (
        <Modal title={t('accounts.replaceTitle')} onClose={() => setRotateOpen(false)}
          footer={<><button className="btn btn-ghost" onClick={() => setRotateOpen(false)}>{t('accounts.keepCurrent')}</button><button className="btn btn-danger" onClick={rotate}>{t('accounts.replaceCode')}</button></>}>
          <p>{t('accounts.replaceBody')}</p>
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
    try { await api('/users/groups', { method: 'POST', body: form }); setForm({ name: '', description: '', teacherIds: [] }); toast(t('groups.createdToast')); load(); } catch (e2) { setErr(e2); }
  };
  const addStudent = async (g, studentId) => {
    if (!studentId) return;
    try { await api(`/users/groups/${g.id}`, { method: 'PATCH', body: { studentIds: [...g.students.map((s) => s.id), studentId] } }); toast(t('groups.studentAddedToast')); load(); } catch (e) { setErr(e); }
  };
  const archive = async (g) => {
    try { await api(`/users/groups/${g.id}`, { method: 'DELETE' }); toast(t('groups.archivedToast')); load(); } catch (e) { setErr(e); }
  };
  return (
    <div className="stack">
      <div><h1>{t('nav.groups')}</h1><p className="muted small">{t('admin.groupsSubtitle')}</p></div>
      <InlineError error={err} />
      <div className="grid cols-2">
        <div className="card pad">
          <h2 style={{ marginBottom: 14, fontSize: '1.35rem', fontWeight: 750 }}>{t('groups.newGroup')}</h2>
          <form className="stack" onSubmit={create} style={{ gap: 10 }}>
            <Field label={t('groups.name')} id="gname"><input id="gname" className="input" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></Field>
            <Field label={t('groups.description')} id="gdesc"><input id="gdesc" className="input" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} /></Field>
            <fieldset style={{ border: 0, padding: 0 }}>
              <legend className="small" style={{ fontWeight: 600, marginBottom: 6 }}>{t('groups.teachers')}</legend>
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
          <h2 style={{ marginBottom: 14, fontSize: '1.35rem', fontWeight: 750 }}>{t('groups.list')}</h2>
          {!groups ? <Loading rows={2} /> : groups.length === 0 ? <Empty title={t('admin.noGroups')} /> : (
            <div className="stack" style={{ gap: 22 }}>
              {groups.map((g) => (
                <div key={g.id}>
                  <div className="row between"><strong style={{ fontSize: '1.08rem', fontWeight: 700 }}>{g.name}</strong><button className="btn btn-sm btn-ghost" onClick={() => archive(g)}>{t('groups.archive')}</button></div>
                  <div className="tiny muted">{g.description}</div>
                  <div className="small" style={{ marginTop: 8 }}><strong style={{ fontWeight: 650 }}>{t('groups.teachers')}:</strong> <span style={{ color: 'var(--ink)', opacity: 0.9 }}>{g.teachers.map((x) => x.fullName).join(', ') || t('groups.noTeacher')}</span> · {t('groups.studentsCount', { count: g.studentCount })}</div>
                  <div className="row" style={{ marginTop: 10, gap: 6, flexWrap: 'wrap' }}>
                    {g.students.map((s) => <span key={s.id} className="pill">{s.fullName}</span>)}
                  </div>
                  <select aria-label={t('groups.addStudent')} style={{ marginTop: 12, maxWidth: 280 }} value="" onChange={(e) => addStudent(g, e.target.value)}>
                    <option value="">{t('groups.addStudent')}</option>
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

/**
 * Centre branding & settings, embedded as the Branding group inside the unified
 * Settings page. Only rendered for centre admins; the
 * /settings endpoint itself enforces the same permission server-side.
 */
export function BrandingSection() {
  const t = useT();
  const { session, refresh } = useSession();
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [err, setErr] = useState(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api('/settings').then((d) => {
      setData(d);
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
          // Fixed IELTS band scale 0–9; the server normalises these too.
          gradingScaleMin: 0,
          gradingScaleMax: 9,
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
    <div className="stack settings-page" style={{ maxWidth: 'none', gap: 14 }}>
      <InlineError error={err} />
      {saved && <Alert kind="info">{t('branding.saved')}</Alert>}
      <form onSubmit={save}>
        <div className="card settings-card">
          <div className="settings-sub">
            <h3 className="settings-sub-title">{t('branding.identity')}</h3>
            <div className="stack" style={{ gap: 14, marginTop: 14, maxWidth: 620 }}>
              <Field label={t('branding.centreName')} id="tname"><input id="tname" className="input" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></Field>
              <Field label={t('branding.welcomeMessage')} id="twelcome"><input id="twelcome" className="input" value={form.branding.welcomeMessage || ''} onChange={setB('welcomeMessage')} /></Field>
              <div className="grid cols-2" style={{ gap: 12 }}>
                <Field label={t('branding.primaryColour')} id="tprimary"><input id="tprimary" className="input" type="color" value={form.branding.primary} onChange={setB('primary')} style={{ padding: 4, height: 44 }} /></Field>
                <Field label={t('branding.accentColour')} id="taccent"><input id="taccent" className="input" type="color" value={form.branding.accent} onChange={setB('accent')} style={{ padding: 4, height: 44 }} /></Field>
              </div>
              <div className="grid cols-2" style={{ gap: 12 }}>
                <Field label={t('branding.footerLabel')} id="tflabel" hint={t('branding.footerLabelHint')}><input id="tflabel" className="input" value={form.footer.label || ''} onChange={(e) => setForm((f) => ({ ...f, footer: { ...f.footer, label: e.target.value } }))} /></Field>
                <Field label={t('branding.footerUrl')} id="tfurl" hint={t('branding.footerUrlHint')}><input id="tfurl" className="input" value={form.footer.url || ''} onChange={(e) => setForm((f) => ({ ...f, footer: { ...f.footer, url: e.target.value } }))} placeholder="https://" /></Field>
              </div>
            </div>
          </div>

          <div className="settings-sub">
            <h3 className="settings-sub-title">{t('branding.grading')}</h3>
            <p className="settings-sub-desc">{t('branding.gradingHint')}</p>
            <div className="grid cols-3" style={{ gap: 12, marginTop: 14, maxWidth: 620 }}>
              <Field label={t('branding.minimum')} id="gmin"><input id="gmin" className="input" type="number" value={0} disabled readOnly /></Field>
              <Field label={t('branding.maximum')} id="gmax"><input id="gmax" className="input" type="number" value={9} disabled readOnly /></Field>
              <Field label={t('branding.audioKeptDays')} id="gret"><input id="gret" className="input" type="number" min="0" max="3650" value={form.settings.audioRetentionDays} onChange={setSet('audioRetentionDays')} /></Field>
            </div>
            <div style={{ marginTop: 6 }}>
              <div className="srow">
                <div className="srow-text"><div className="srow-title">{t('branding.allowDecimals')}</div><p className="srow-desc">{t('branding.allowDecimalsHint')}</p></div>
                <div className="srow-control"><button type="button" className="switch" role="switch" aria-checked={form.settings.allowDecimalGrades} aria-label={t('branding.allowDecimals')} onClick={() => setForm((f) => ({ ...f, settings: { ...f.settings, allowDecimalGrades: !f.settings.allowDecimalGrades } }))} /></div>
              </div>
              <div className="srow">
                <div className="srow-text"><div className="srow-title">{t('branding.rubricFields')}</div><p className="srow-desc">{t('branding.rubricFieldsHint')}</p></div>
                <div className="srow-control"><button type="button" className="switch" role="switch" aria-checked={form.settings.rubricEnabled} aria-label={t('branding.rubricFields')} onClick={() => setForm((f) => ({ ...f, settings: { ...f.settings, rubricEnabled: !f.settings.rubricEnabled } }))} /></div>
              </div>
              <div className="srow">
                <div className="srow-text"><div className="srow-title">{t('branding.allowTyping')}</div><p className="srow-desc">{t('branding.allowTypingHint')}</p></div>
                <div className="srow-control"><button type="button" className="switch" role="switch" aria-checked={form.settings.allowStudentTranscriptTyping} aria-label={t('branding.allowTyping')} onClick={() => setForm((f) => ({ ...f, settings: { ...f.settings, allowStudentTranscriptTyping: !f.settings.allowStudentTranscriptTyping } }))} /></div>
              </div>
            </div>
          </div>

          <div className="settings-sub">
            <h3 className="settings-sub-title">{t('branding.features')}</h3>
            <div>
              {[['grammarDetection', t('branding.featGrammar'), t('branding.featGrammarHint')], ['groups', t('branding.featGroups'), t('branding.featGroupsHint')], ['teacherCorrections', t('branding.featCorrections'), t('branding.featCorrectionsHint')], ['analytics', t('branding.featAnalytics'), t('branding.featAnalyticsHint')]].map(([key, label, hint]) => (
                <div className="srow" key={key}>
                  <div className="srow-text"><div className="srow-title">{label}</div><p className="srow-desc">{hint}</p></div>
                  <div className="srow-control"><button type="button" className="switch" role="switch" aria-checked={form.features[key]} aria-label={label} onClick={() => setForm((f) => ({ ...f, features: { ...f.features, [key]: !f.features[key] } }))} /></div>
                </div>
              ))}
            </div>
            <div className="settings-actions">
              <button className="btn btn-primary" style={{ minHeight: 44, minWidth: 180 }}>{t('admin.saveSettings')}</button>
            </div>
          </div>
        </div>
      </form>

      <section className="card settings-card" aria-label={t('branding.integrations')}>
        <div className="settings-sub">
          <h3 className="settings-sub-title">{t('branding.integrations')}</h3>
          <div>
            <div className="srow">
              <div className="srow-text"><div className="srow-title">{t('branding.speechToText')}</div><p className="srow-desc">{integration.speech.message}</p></div>
            </div>
            <div className="srow">
              <div className="srow-text"><div className="srow-title">{t('branding.grammarLabel')}</div><p className="srow-desc">{integration.grammar.message}</p></div>
            </div>
            <div className="srow">
              <div className="srow-text">
                <div className="srow-title">{t('branding.audioStorage')}</div>
                <p className="srow-desc">{integration.storage.configured ? t('branding.configured') : t('branding.notConfigured')} — {integration.storage.note}</p>
              </div>
            </div>
          </div>
          <p className="tiny muted" style={{ marginTop: 10 }}>{t('branding.keysNote')}</p>
        </div>
      </section>
    </div>
  );
}

/** Kept for compatibility with older links/imports; branding normally lives
 *  in Settings → Branding now. */
export function AdminBranding() {
  const t = useT();
  return (
    <div className="stack" style={{ maxWidth: 720 }}>
      <div><h1>{t('nav.branding')}</h1><p className="muted small">{t('admin.brandingSubtitle')}</p></div>
      <BrandingSection />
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
  const labels = { submitted: t('status.submitted'), in_review: t('status.in_review'), graded: t('status.graded'), returned: t('status.returned') };
  return (
    <div className="stack">
      <h1>{t('nav.analytics')}</h1>
      <div className="grid cols-3">
        <div className="stat"><div className="eyebrow">{t('admin.submissionsStat')}</div><div className="k">{d.totals.submissions}</div></div>
        <div className="stat"><div className="eyebrow">{t('admin.pendingReview')}</div><div className="k">{d.totals.pendingReview}</div></div>
        <div className="stat"><div className="eyebrow">{t('teacher.averageScore')}</div><div className="k">{d.totals.averageScore ?? '—'}<small> / {d.totals.averageScaleMax}</small></div></div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>{t('admin.reviewStatus')}</h2>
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
        <h2 style={{ marginBottom: 10 }}>{t('admin.sixWeekVolume')}</h2>
        {d.weeklyVolume.length === 0 ? <Empty title={t('admin.noSubmissions')} /> : (
          <div className="spark">{d.weeklyVolume.map((w) => <span key={w.date} style={{ height: `${Math.max(8, (w.count / Math.max(1, ...d.weeklyVolume.map((x) => x.count))) * 100)}%` }} title={`${w.date}: ${w.count}`} />)}</div>
        )}
      </div>
    </div>
  );
}
