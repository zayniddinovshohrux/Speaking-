import { useEffect, useState } from 'react';
import { api, fmtDate, fmtDateTime } from '../api.jsx';
import { Alert, Empty, Field, InlineError, Loading, Modal, useToast } from '../components.jsx';
import { useT } from '../i18n.jsx';

export function PlatformOverview() {
  const t = useT();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { api('/admin/overview').then(setD).catch(setErr); }, []);
  if (err) return <InlineError error={err} />;
  if (!d) return <Loading />;
  return (
    <div className="stack">
      <div><h1>{t('platform.title')}</h1><p className="muted small">{t('platform.subtitle')}</p></div>
      <div className="grid cols-3">
        <div className="stat"><div className="eyebrow">{t('platform.tenants')}</div><div className="k">{d.totals.tenants}</div></div>
        <div className="stat"><div className="eyebrow">{t('platform.people')}</div><div className="k">{d.totals.users}</div></div>
        <div className="stat"><div className="eyebrow">{t('platform.speakings')}</div><div className="k">{d.totals.submissions}</div><p className="small muted">{t('platform.waitingReview', { count: d.totals.pending })}</p></div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>{t('platform.centres')}</h2>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>{t('platform.centreCol')}</th><th>{t('teacher.status')}</th><th>{t('nav.students')}</th><th>{t('nav.teachers')}</th><th>{t('platform.adminsCol')}</th></tr></thead>
          <tbody>
            {d.tenants.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.name}</strong><div className="tiny muted">/{c.slug}</div></td>
                <td><span className={`pill ${c.status === 'active' ? 'pill-ok' : 'pill-warn'}`}>{t(`account.${c.status}`)}</span></td>
                <td>{c.students}</td><td>{c.teachers}</td><td>{c.admins}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>{t('platform.recentActivity')}</h2>
        {d.recentAudit.length === 0 ? <Empty title={t('platform.noActivity')} /> : (
          <div className="stack" style={{ gap: 6 }}>
            {d.recentAudit.map((a) => (
              <div key={a.id} className="row between small"><span>{a.action}</span><span className="tiny muted">{a.actorRole || t('platform.system')} · {fmtDateTime(a.createdAt)}</span></div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function PlatformTenants() {
  const t = useT();
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [adminFor, setAdminFor] = useState(null);
  const [adminForm, setAdminForm] = useState({ firstName: '', lastName: '', username: '' });
  const [created, setCreated] = useState(null);
  const [showCodes, setShowCodes] = useState(false);
  const [form, setForm] = useState({ name: '', branding: { primary: '#EB0000', accent: '#191919', welcomeMessage: '' }, footer: { label: '', url: '' } });
  const toast = useToast();

  const load = () => api('/admin/tenants').then((d) => setRows(d.items)).catch(setErr);
  useEffect(() => { load(); }, []);

  const create = async (e) => {
    e.preventDefault(); setErr(null);
    try {
      const payload = { name: form.name };
      if (form.branding.welcomeMessage) payload.branding = form.branding;
      if (form.footer.label) payload.footer = form.footer;
      const res = await api('/admin/tenants', { method: 'POST', body: payload });
      setCreated({ kind: 'tenant', code: res.enrollmentCode, slug: res.slug });
      setCreateOpen(false);
      setForm({ name: '', branding: { primary: '#EB0000', accent: '#191919', welcomeMessage: '' }, footer: { label: '', url: '' } });
      load();
    } catch (e2) { setErr(e2); }
  };

  const setStatus = async (t, status) => {
    try { await api(`/admin/tenants/${t.id}`, { method: 'PATCH', body: { status } }); toast(status === 'suspended' ? t('platform.centreSuspended') : t('platform.centreReactivated')); load(); } catch (e) { setErr(e); }
  };

  const makeAdmin = async () => {
    try {
      const res = await api(`/admin/tenants/${adminFor.id}/admin`, { method: 'POST', body: adminForm });
      setCreated({ kind: 'admin', username: res.user.username, password: res.temporaryPassword });
      setAdminFor(null);
      setAdminForm({ firstName: '', lastName: '', username: '' });
    } catch (e) { setErr(e); }
  };

  return (
    <div className="stack">
      <div className="row between">
        <div><h1>{t('platform.tenants')}</h1><p className="muted small">{t('platform.tenantsSub')}</p></div>
        <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>{t('platform.onboardCentre')}</button>
      </div>
      <InlineError error={err} />
      {!rows ? <Loading /> : rows.length === 0 ? <div className="card"><Empty title={t('platform.noCentres')} /></div> : (
        <div className="stack">
          {rows.map((c) => (
            <div className="card pad" key={c.id}>
              <div className="row between">
                <div>
                  <div className="row" style={{ gap: 8 }}>
                    <strong style={{ fontSize: '1.05rem' }}>{c.name}</strong>
                    <span className={`pill ${c.status === 'active' ? 'pill-ok' : 'pill-warn'}`}>{t(`account.${c.status}`)}</span>
                    <span className="pill">{c.slug}</span>
                  </div>
                  <p className="tiny muted">{t('platform.tenantMeta', { date: fmtDate(c.createdAt), days: c.settings.audioRetentionDays })}</p>
                  <p className="tiny muted">{t('platform.enrollmentCodeLine', { code: showCodes ? c.enrollmentCode : '••••••••' })}</p>
                  <div className="row" style={{ gap: 6, marginTop: 8 }}>
                    {Object.entries(c.features || {}).filter(([, v]) => v).map(([k]) => <span key={k} className="pill">{k}</span>)}
                  </div>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button className="btn btn-sm btn-ghost" onClick={() => setAdminFor(c)}>{t('platform.addAdmin')}</button>
                  <button className="btn btn-sm btn-ghost" onClick={() => setStatus(c, c.status === 'active' ? 'suspended' : 'active')}>
                    {c.status === 'active' ? t('admin.suspend') : t('admin.reactivate')}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <button className="btn btn-sm btn-ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setShowCodes((v) => !v)}>
        {showCodes ? t('platform.hideCodes') : t('platform.revealCodes')}
      </button>

      {createOpen && (
        <Modal title={t('platform.onboardTitle')} onClose={() => setCreateOpen(false)}
          footer={<><button className="btn btn-ghost" onClick={() => setCreateOpen(false)}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={create}>{t('platform.createCentre')}</button></>}>
          <InlineError error={err} />
          <form className="stack" onSubmit={create} style={{ gap: 10 }}>
            <Field label={t('branding.centreName')} id="nname"><input id="nname" className="input" required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></Field>
            <Field label={t('branding.welcomeMessage')} id="nwelcome"><input id="nwelcome" className="input" value={form.branding.welcomeMessage} onChange={(e) => setForm((f) => ({ ...f, branding: { ...f.branding, welcomeMessage: e.target.value } }))} /></Field>
            <div className="grid cols-2" style={{ gap: 10 }}>
              <Field label={t('branding.primaryColour')} id="nprimary"><input id="nprimary" className="input" type="color" value={form.branding.primary} onChange={(e) => setForm((f) => ({ ...f, branding: { ...f.branding, primary: e.target.value } }))} style={{ padding: 4, height: 40 }} /></Field>
              <Field label={t('branding.accentColour')} id="naccent"><input id="naccent" className="input" type="color" value={form.branding.accent} onChange={(e) => setForm((f) => ({ ...f, branding: { ...f.branding, accent: e.target.value } }))} style={{ padding: 4, height: 40 }} /></Field>
            </div>
            <div className="grid cols-2" style={{ gap: 10 }}>
              <Field label={t('branding.footerLabel')} id="nflabel"><input id="nflabel" className="input" value={form.footer.label} onChange={(e) => setForm((f) => ({ ...f, footer: { ...f.footer, label: e.target.value } }))} /></Field>
              <Field label={t('branding.footerUrl')} id="nfurl" hint={t('platform.footerUrlHint')}><input id="nfurl" className="input" value={form.footer.url} onChange={(e) => setForm((f) => ({ ...f, footer: { ...f.footer, url: e.target.value } }))} placeholder="https://" /></Field>
            </div>
            <p className="tiny muted">{t('platform.enrollmentAutoNote')}</p>
          </form>
        </Modal>
      )}

      {adminFor && (
        <Modal title={t('platform.addAdminFor', { name: adminFor.name })} onClose={() => setAdminFor(null)}
          footer={<><button className="btn btn-ghost" onClick={() => setAdminFor(null)}>{t('common.cancel')}</button><button className="btn btn-primary" onClick={makeAdmin}>{t('platform.createAdminBtn')}</button></>}>
          <InlineError error={err} />
          <div className="grid cols-2" style={{ gap: 10 }}>
            <Field label={t('settings.firstName')} id="afirst"><input id="afirst" className="input" value={adminForm.firstName} onChange={(e) => setAdminForm((f) => ({ ...f, firstName: e.target.value }))} /></Field>
            <Field label={t('settings.lastName')} id="alast"><input id="alast" className="input" value={adminForm.lastName} onChange={(e) => setAdminForm((f) => ({ ...f, lastName: e.target.value }))} /></Field>
          </div>
          <Field label={t('auth.username')} id="auser"><input id="auser" className="input" value={adminForm.username} onChange={(e) => setAdminForm((f) => ({ ...f, username: e.target.value }))} /></Field>
          <p className="tiny muted">{t('platform.adminPasswordNote')}</p>
        </Modal>
      )}

      {created && (
        <Modal title={created.kind === 'tenant' ? t('platform.centreCreated') : t('platform.adminCreated')} onClose={() => setCreated(null)} footer={<button className="btn btn-primary" onClick={() => setCreated(null)}>{t('platform.done')}</button>}>
          <Alert kind="warn">{t('platform.shownOnceCopy')}</Alert>
          {created.kind === 'tenant' ? (
            <>
              <p>{t('platform.enrollmentForStudents')}</p>
              <div className="card pad" style={{ textAlign: 'center', fontFamily: 'var(--serif)', fontSize: '1.4rem', letterSpacing: '0.08em' }}>{created.code}</div>
              <p className="tiny muted">{t('platform.centreAddress', { slug: created.slug })}</p>
            </>
          ) : (
            <>
              <p>{t('admin.usernameLine')} <strong>@{created.username}</strong></p>
              <div className="card pad" style={{ textAlign: 'center', fontFamily: 'var(--serif)', fontSize: '1.3rem', letterSpacing: '0.05em' }}>{created.password}</div>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

export function PlatformUsers() {
  const t = useT();
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { api('/admin/users').then((d) => setRows(d.items)).catch(setErr); }, []);
  if (err) return <InlineError error={err} />;
  if (!rows) return <Loading />;
  return (
    <div className="stack">
      <div><h1>{t('platform.users')}</h1><p className="muted small">{t('platform.usersSub')}</p></div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th>{t('admin.name')}</th><th>{t('auth.username')}</th><th>{t('settings.role')}</th><th>{t('platform.centreCol')}</th><th>{t('platform.createdCol')}</th></tr></thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id}>
                <td><strong>{u.firstName} {u.lastName}</strong></td>
                <td className="small">@{u.username}</td>
                <td><span className="pill">{t(`role.${u.role}`)}</span></td>
                <td className="small">{u.tenant?.name || t('nav.platformFallback')}</td>
                <td className="small">{fmtDate(u.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PlatformAudit() {
  const t = useT();
  const [d, setD] = useState(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => { api(`/admin/audit?action=${encodeURIComponent(q)}`).then(setD).catch(setErr); }, 220);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="stack">
      <div><h1>{t('platform.audit')}</h1><p className="muted small">{t('platform.auditSub')}</p></div>
      <input className="input" placeholder={t('platform.filterPlaceholder')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('platform.filterAria')} style={{ maxWidth: 320 }} />
      <InlineError error={err} />
      {!d ? <Loading /> : d.items.length === 0 ? <div className="card"><Empty title={t('platform.noMatching')} /></div> : (
        <div className="card" style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead><tr><th>{t('platform.actionCol')}</th><th>{t('platform.actorCol')}</th><th>{t('platform.targetCol')}</th><th>{t('platform.whenCol')}</th></tr></thead>
            <tbody>
              {d.items.map((a) => (
                <tr key={a.id}>
                  <td className="small"><strong>{a.action}</strong></td>
                  <td className="small">{a.actor} <span className="tiny muted">{a.actorRole}</span></td>
                  <td className="small">{a.targetType || '—'}</td>
                  <td className="small">{fmtDateTime(a.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="tiny muted">{t('platform.entriesNote', { count: d?.total ?? 0 })}</p>
    </div>
  );
}

export function PlatformHealth() {
  const t = useT();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const load = () => api('/admin/health').then(setD).catch(setErr);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, []);
  if (err) return <InlineError error={err} />;
  if (!d) return <Loading />;
  return (
    <div className="stack">
      <div><h1>{t('platform.health')}</h1><p className="muted small">{t('platform.healthSub')}</p></div>
      <div className="grid cols-3">
        <div className="stat"><div className="eyebrow">API</div><div className="k" style={{ fontSize: '1.5rem' }}><span className={`pill ${d.status === 'ok' ? 'pill-ok' : 'pill-warn'}`}>{d.status}</span></div><p className="small muted">{t('platform.uptime', { min: Math.floor(d.uptimeSeconds / 60) })}</p></div>
        <div className="stat"><div className="eyebrow">{t('platform.database')}</div><div className="k" style={{ fontSize: '1.5rem' }}><span className={`pill ${d.database.state === 'connected' ? 'pill-ok' : 'pill-warn'}`}>{d.database.state}</span></div><p className="small muted">{d.database.latencyMs} ms</p></div>
        <div className="stat"><div className="eyebrow">{t('platform.memory')}</div><div className="k" style={{ fontSize: '1.5rem' }}>{d.memoryMb} MB</div></div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>{t('platform.storedRecords')}</h2>
        <div className="grid cols-3">
          {Object.entries(d.counts).map(([k, v]) => <div key={k}><div className="eyebrow">{k}</div><div className="small" style={{ fontWeight: 600 }}>{v}</div></div>)}
        </div>
      </div>
      <div className="card pad">
        <h2 style={{ marginBottom: 10 }}>{t('branding.integrations')}</h2>
        <div className="stack" style={{ gap: 8 }}>
          <div className="row between small"><span>{t('platform.liveTranscription')}</span><span className={`pill ${d.integrations.speech.streaming ? 'pill-ok' : 'pill-warn'}`}>{d.integrations.speech.streaming ? d.integrations.speech.provider : t('platform.browserFallback')}</span></div>
          <div className="row between small"><span>{t('branding.audioStorage')}</span><span className={`pill ${d.integrations.storage.configured ? 'pill-ok' : 'pill-warn'}`}>{d.integrations.storage.driver}</span></div>
          <div className="row between small"><span>{t('branding.grammarLabel')}</span><span className="pill pill-ok">languagetool</span></div>
        </div>
        <p className="tiny muted" style={{ marginTop: 10 }}>{t('platform.unconfiguredNote')}</p>
      </div>
    </div>
  );
}
