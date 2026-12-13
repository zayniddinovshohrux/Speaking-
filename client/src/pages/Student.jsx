import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Mic, ArrowRight, Quote as QuoteIcon } from 'lucide-react';
import { useSession, api, fmtDate, fmtDateTime, fmtDuration, nameOf } from '../api.jsx';
import { Alert, Empty, InlineError, Loading, Spark, StatusPill, Transcript, useToast } from '../components.jsx';
import { useT, useLanguage, setLanguage, LANGUAGES } from '../i18n.jsx';

export function Home() {
  const { session } = useSession();
  const { user, tenant, limits } = session;
  const t = useT();
  const [summary, setSummary] = useState(null);
  const [quotes, setQuotes] = useState([]);
  const [qi, setQi] = useState(0);
  const [err, setErr] = useState(null);
  const showQuotes = user.preferences?.motivationalQuotes !== false && tenant?.branding;

  useEffect(() => {
    api('/speaking/summary').then(setSummary).catch(setErr);
    api('/quotes').then((d) => setQuotes(d.items)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!showQuotes || quotes.length < 2) return undefined;
    const timer = setInterval(() => setQi((v) => (v + 1) % quotes.length), 10000);
    return () => clearInterval(timer);
  }, [showQuotes, quotes.length]);

  const q = quotes[qi];
  return (
    <div className="stack">
      <InlineError error={err} />
      <section className="hero">
        <span className="hero-badge">{tenant?.name}</span>
        <h1 style={{ marginTop: 14 }}>{t('home.welcome', { name: nameOf(user) })}</h1>
        <p className="muted" style={{ marginTop: 8, maxWidth: 560 }}>
          {tenant?.branding?.welcomeMessage || 'Your practice room is ready.'}
        </p>
        <div className="row" style={{ marginTop: 20, gap: 10 }}>
          <Link to="/speaking" className="btn btn-accent"><Mic size={16} /> {t('home.start')}</Link>
          <Link to="/history" className="btn btn-hero-ghost">{t('home.history')}</Link>
        </div>
      </section>

      {!summary ? <Loading rows={2} /> : (
        <div className="grid cols-3">
          <div className="stat">
            <div className="eyebrow">{t('home.averageScore')}</div>
            <div className="k" style={{ marginTop: 8 }}>
              {summary.averageScore == null ? <span className="muted" style={{ fontSize: '1rem', fontFamily: 'var(--sans)' }}>{t('home.noGrades')}</span> : <>{summary.averageScore}<small> / {summary.averageScaleMax}</small></>}
            </div>
            <p className="small muted" style={{ marginTop: 6 }}>
              {summary.averageScore == null ? t('home.teacherScoreHere') : t('home.basedOn', { count: summary.gradedCountForAverage })}
            </p>
          </div>
          <div className="stat">
            <div className="eyebrow">{t('home.completed')}</div>
            <div className="k" style={{ marginTop: 8 }}>{summary.totalSpeakings}</div>
            <p className="small muted" style={{ marginTop: 6 }}>{t('home.completedNote', { graded: summary.gradedSpeakings, drafts: summary.drafts })}</p>
          </div>
          <div className="stat">
            <div className="eyebrow">{t('home.progress')}</div>
            {summary.trend?.length >= 2 ? (
              <>
                <div style={{ marginTop: 10 }}><Spark data={summary.trend} max={limits?.gradingScaleMax || 10} /></div>
                <p className="small muted" style={{ marginTop: 8 }}>
                  {summary.trendDirection === 'up' ? t('home.trendUp') : summary.trendDirection === 'down' ? t('home.trendDown') : t('home.trendSteady')}
                </p>
              </>
            ) : <p className="small muted" style={{ marginTop: 8 }}>{t('home.trendLocked')}</p>}
          </div>
        </div>
      )}

      <div className="grid cols-2">
        <div className="card pad">
          <div className="row between" style={{ marginBottom: 12 }}>
            <h2>{t('home.recent')}</h2>
            <Link to="/history" className="small">{t('home.viewAll')}</Link>
          </div>
          {!summary ? <Loading rows={1} /> : summary.recent.length === 0 ? (
            <Empty title={t('home.nothingSent')}>{t('home.firstHard')}</Empty>
          ) : (
            <div className="stack" style={{ gap: 8 }}>
              {summary.recent.map((s) => (
                <Link key={s.id} to={`/history/${s.id}`} style={{ textDecoration: 'none', color: 'inherit' }} className="row between">
                  <div>
                    <div style={{ fontWeight: 600 }}>{s.title}</div>
                    <div className="tiny muted">{fmtDate(s.submittedAt)} · {fmtDuration(s.durationMs)}</div>
                  </div>
                  <div className="row" style={{ gap: 6 }}><StatusPill status={s.status} /><ArrowRight size={15} className="muted" /></div>
                </Link>
              ))}
            </div>
          )}
        </div>

        <div className="card pad" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
          <div className="eyebrow row" style={{ gap: 6 }}><QuoteIcon size={13} /> {t('quotes.eyebrow')}</div>
          {showQuotes && q ? (
            <blockquote className="quote" style={{ margin: '14px 0 0' }}>
              “{q.text}”
              <cite>{q.author} · {q.source}</cite>
            </blockquote>
          ) : (
            <p className="quote" style={{ marginTop: 14 }}>{t('quotes.fallback')}</p>
          )}
          <p className="tiny muted" style={{ marginTop: 14 }}>
            {showQuotes ? t('quotes.source') : t('quotes.off')}
          </p>
        </div>
      </div>
    </div>
  );
}

export function History() {
  const t = useT();
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);
  const [page, setPage] = useState(1);

  useEffect(() => {
    setRows(null);
    api(`/submissions?page=${page}`).then((d) => setRows(d)).catch(setErr);
  }, [page]);

  return (
    <div className="stack">
      <div className="row between">
        <div><h1>{t('history.title')}</h1><p className="muted small">{t('history.subtitle')}</p></div>
      </div>
      <InlineError error={err} />
      {!rows ? <Loading /> : rows.items.length === 0 ? (
        <div className="card"><Empty title={t('history.empty')}>{t('history.emptyHint')}</Empty></div>
      ) : (
        <div className="card" style={{ overflowX: 'auto' }}>
          <table className="table">
            <thead><tr><th>{t('history.speaking')}</th><th>{t('history.sent')}</th><th>{t('teacher.status')}</th><th>{t('history.issues')}</th><th /></tr></thead>
            <tbody>
              {rows.items.map((s) => (
                <tr key={s.id}>
                  <td><strong>{s.title}</strong><div className="tiny muted">{s.transcriptPreview}…</div></td>
                  <td className="small">{fmtDate(s.submittedAt)}</td>
                  <td><StatusPill status={s.status} /></td>
                  <td className="small">{s.grammarErrorCount} {t('history.automatedShort')}{s.teacherFindingCount ? ` · ${s.teacherFindingCount} ${t('history.teacherShort')}` : ''}</td>
                  <td><Link className="btn btn-sm btn-ghost" to={`/history/${s.id}`}>{t('history.open')}</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows?.pagination && rows.pagination.pages > 1 && (
        <div className="row between">
          <button className="btn btn-ghost btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t('history.prev')}</button>
          <span className="small muted">{t('history.page', { page, pages: rows.pagination.pages })}</span>
          <button className="btn btn-ghost btn-sm" disabled={page >= rows.pagination.pages} onClick={() => setPage((p) => p + 1)}>{t('history.next')}</button>
        </div>
      )}
    </div>
  );
}

export function HistoryDetail() {
  const { id } = useParams();
  const { session } = useSession();
  const t = useT();
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [audioUrl, setAudioUrl] = useState(null);
  const [onlyTeacher, setOnlyTeacher] = useState(false);

  useEffect(() => { api(`/submissions/${id}`).then(setData).catch(setErr); }, [id]);
  useEffect(() => () => { if (audioUrl) URL.revokeObjectURL(audioUrl); }, [audioUrl]);

  const play = async () => {
    try {
      const res = await fetch(`/api/v1/submissions/${id}/audio`, { credentials: 'include' });
      if (!res.ok) throw new Error(t('history.audioGone'));
      setAudioUrl(URL.createObjectURL(await res.blob()));
    } catch (e) { setErr(e); }
  };

  if (err) return <InlineError error={err} />;
  if (!data) return <Loading />;
  const findings = onlyTeacher ? data.findings.filter((f) => f.source === 'teacher') : data.findings;
  const max = data.grade?.scaleMax || session.limits?.gradingScaleMax || 10;
  const min = data.grade?.scaleMin ?? 0;

  return (
    <div className="stack">
      <div className="row between">
        <div>
          <Link to="/history" className="small">← {t('history.title')}</Link>
          <h1 style={{ marginTop: 6 }}>{data.title}</h1>
          <p className="muted small">
            {t('history.sentAt', { date: fmtDateTime(data.submittedAt) })} · {data.durationMs ? fmtDuration(data.durationMs) : t('history.typed')}
            {data.teacher ? ` · ${t('history.teacher', { name: data.teacher.fullName })}` : ''}
          </p>
        </div>
        <StatusPill status={data.status} />
      </div>

      {data.status === 'returned' && <Alert kind="warn">{t('history.revisionAsked', { reason: data.returnReason })}</Alert>}
      {data.status === 'graded' && data.grade && (
        <div className="card pad" style={{ borderColor: 'color-mix(in srgb, var(--ok) 40%, transparent)' }}>
          <div className="row between">
            <div>
              <div className="eyebrow">{t('history.teacherGrade')}</div>
              <div style={{ fontFamily: 'var(--serif)', fontSize: '2.2rem', lineHeight: 1.1 }}>{data.grade.score}<span className="muted" style={{ fontSize: '1rem' }}> / {max}</span></div>
              <p className="tiny muted">{t('history.gradedAt', { date: fmtDateTime(data.grade.gradedAt) })}{min !== 0 ? ` · ${t('history.scale', { min, max })}` : ''}</p>
            </div>
            <div style={{ maxWidth: 520 }}>
              <div className="eyebrow">{t('history.feedback')}</div>
              <p className="small" style={{ marginTop: 4 }}>{data.grade.feedback || t('history.noFeedback')}</p>
              {data.grade.rubric?.length > 0 && (
                <div className="row" style={{ gap: 8, marginTop: 8 }}>
                  {data.grade.rubric.map((r) => <span key={r.criterion} className="pill">{r.criterion} {r.score}</span>)}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="card pad">
        <div className="row between" style={{ marginBottom: 10 }}>
          <h2>{t('speaking.yourWords')}</h2>
          <div className="row" style={{ gap: 8 }}>
            {data.audio.available && <button className="btn btn-sm btn-ghost" onClick={play}>{t('history.play')}</button>}
            {data.teacherFindingCount > 0 && (
              <label className="small row" style={{ gap: 6 }}><input type="checkbox" checked={onlyTeacher} onChange={(e) => setOnlyTeacher(e.target.checked)} /> {t('history.teacherNotesOnly')}</label>
            )}
          </div>
        </div>
        {audioUrl && <audio controls src={audioUrl} style={{ width: '100%', marginBottom: 12 }} />}
        <Transcript text={data.originalTranscript} findings={findings} />
        <div className="row" style={{ gap: 14, marginTop: 12 }}>
          <span className="tiny muted"><span className="mark" style={{ cursor: 'default' }}>abc</span> {t('history.legendAuto')}</span>
          {data.teacherFindingCount > 0 && <span className="tiny muted"><span className="mark teacher" style={{ cursor: 'default' }}>abc</span> {t('history.legendTeacher')}</span>}
          <span className="tiny muted">{t('history.totalTap', { count: data.findings.length })}</span>
        </div>
        {data.transcriptEdited && <p className="tiny muted" style={{ marginTop: 10 }}>{t('history.editedNote')}</p>}
        <p className="tiny muted" style={{ marginTop: 6 }}>{t('history.asrNote')}</p>
      </div>

      {data.conversationId && <Link className="btn btn-ghost" to={`/chats/${data.conversationId}`}>{t('history.askTeacher')}</Link>}
    </div>
  );
}

export function Settings() {
  const { session, refresh, logout, patchSession } = useSession();
  const { user, tenant } = session;
  const t = useT();
  const lang = useLanguage();
  const toast = useToast();
  const [form, setForm] = useState({ firstName: user.firstName, lastName: user.lastName, username: user.username });
  const [prefs, setPrefs] = useState(user.preferences);
  const [appearance, setAppearance] = useState(user.appearance);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [err, setErr] = useState(null);
  const [pwErr, setPwErr] = useState(null);

  const saveProfile = async (e) => {
    e.preventDefault(); setErr(null);
    try {
      const updated = await api('/users/me', { method: 'PATCH', body: form });
      patchSession({ user: updated }); toast(t('settings.profileSaved')); refresh();
    } catch (e2) { setErr(e2); }
  };
  const togglePref = async (key) => {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    try {
      const updated = await api('/users/me', { method: 'PATCH', body: { preferences: { [key]: next[key] } } });
      patchSession({ user: updated });
      toast(next[key] ? t('settings.turnedOn') : t('settings.turnedOff'));
    } catch (e) { setPrefs(prefs); setErr(e); }
  };
  const changeAppearance = async (value) => {
    setAppearance(value);
    document.documentElement.dataset.theme = value === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : value;
    localStorage.setItem('sp-theme', value);
    const updated = await api('/users/me', { method: 'PATCH', body: { appearance: value } }).catch(() => null);
    if (updated) patchSession({ user: updated });
  };
  const changePassword = async (e) => {
    e.preventDefault(); setPwErr(null);
    try {
      await api('/auth/password', { method: 'POST', body: pw });
      toast(t('settings.passwordChanged'));
      setPw({ currentPassword: '', newPassword: '', confirmPassword: '' });
    } catch (e2) { setPwErr(e2); }
  };
  const footerUrl = tenant?.footer?.url;
  const footerLabel = tenant?.footer?.label || tenant?.name;

  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <div><h1>{t('settings.title')}</h1><p className="muted small">{t('settings.subtitle')}</p></div>

      <section className="card pad">
        <h2 style={{ marginBottom: 12 }}>{t('settings.profile')}</h2>
        <InlineError error={err} />
        <form className="stack" onSubmit={saveProfile} style={{ gap: 12, marginTop: 10 }}>
          <div className="grid cols-2" style={{ gap: 10 }}>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>{t('settings.firstName')}</span><input className="input" value={form.firstName} onChange={(e) => setForm((f) => ({ ...f, firstName: e.target.value }))} /></label>
            <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>{t('settings.lastName')}</span><input className="input" value={form.lastName} onChange={(e) => setForm((f) => ({ ...f, lastName: e.target.value }))} /></label>
          </div>
          <label className="field"><span style={{ fontSize: '.8rem', fontWeight: 600 }}>{t('settings.username')}</span><input className="input" value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} /><span className="hint">{t('settings.usernameHint')}</span></label>
          <div><button className="btn btn-primary" type="submit">{t('settings.saveProfile')}</button></div>
        </form>
      </section>

      <section className="card pad">
        <h2>{t('settings.appearance')}</h2>
        <p className="muted small">{t('settings.appearanceBoth')}</p>
        <div className="row" style={{ marginTop: 12, gap: 8 }}>
          {['light', 'dark', 'system'].map((v) => (
            <button key={v} className={`btn ${appearance === v ? 'btn-primary' : 'btn-ghost'}`} onClick={() => changeAppearance(v)} aria-pressed={appearance === v}>
              {v === 'light' ? t('auth.light') : v === 'dark' ? t('auth.dark') : t('auth.system')}
            </button>
          ))}
        </div>
      </section>

      <section className="card pad">
        <h2>{t('settings.language')}</h2>
        <p className="muted small">{t('settings.languageHint')}</p>
        <div className="row" style={{ marginTop: 12, gap: 8 }}>
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              className={`btn ${lang === l.code ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setLanguage(l.code)}
              aria-pressed={lang === l.code}
            >
              {l.label}
            </button>
          ))}
        </div>
      </section>

      <section className="card pad">
        <h2>{t('settings.whilePractise')}</h2>
        <div style={{ marginTop: 8 }}>
          <div className="toggle">
            <div><strong className="small">{t('settings.grammarToggle')}</strong><p className="tiny muted">{t('settings.grammarToggleHint')}</p></div>
            <button className="switch" role="switch" aria-checked={prefs.grammarDetection} aria-label={t('settings.grammarToggle')} onClick={() => togglePref('grammarDetection')} />
          </div>
          <div className="toggle">
            <div><strong className="small">{t('settings.quotesToggle')}</strong><p className="tiny muted">{t('settings.quotesToggleHint')}</p></div>
            <button className="switch" role="switch" aria-checked={prefs.motivationalQuotes} aria-label={t('settings.quotesToggle')} onClick={() => togglePref('motivationalQuotes')} />
          </div>
          <div className="toggle">
            <div><strong className="small">{t('settings.messagesToggle')}</strong><p className="tiny muted">{t('settings.messagesToggleHint')}</p></div>
            <button className="switch" role="switch" aria-checked={prefs.notifyNewMessages} aria-label={t('settings.messagesToggle')} onClick={() => togglePref('notifyNewMessages')} />
          </div>
        </div>
      </section>

      <section className="card pad">
        <h2>{t('settings.password')}</h2>
        <div style={{ marginTop: 10 }}><InlineError error={pwErr} /></div>
        <form className="stack" onSubmit={changePassword} style={{ gap: 10, marginTop: 10 }}>
          <input className="input" type="password" placeholder={t('settings.currentPassword')} aria-label={t('settings.currentPassword')} required value={pw.currentPassword} onChange={(e) => setPw((p) => ({ ...p, currentPassword: e.target.value }))} autoComplete="current-password" />
          <div className="grid cols-2" style={{ gap: 10 }}>
            <input className="input" type="password" placeholder={t('settings.newPassword')} aria-label={t('settings.newPassword')} required value={pw.newPassword} onChange={(e) => setPw((p) => ({ ...p, newPassword: e.target.value }))} autoComplete="new-password" />
            <input className="input" type="password" placeholder={t('settings.confirmNew')} aria-label={t('settings.confirmNew')} required value={pw.confirmPassword} onChange={(e) => setPw((p) => ({ ...p, confirmPassword: e.target.value }))} autoComplete="new-password" />
          </div>
          <div><button className="btn btn-ghost" type="submit">{t('settings.changePassword')}</button></div>
        </form>
      </section>

      <section className="card pad">
        <h2>{t('settings.account')}</h2>
        <div className="row" style={{ marginTop: 10, gap: 8 }}>
          <button className="btn btn-ghost" onClick={async () => { await logout(); }}>{t('settings.logOut')}</button>
          <button className="btn btn-ghost" onClick={async () => { await logout(); }}>{t('settings.switchAccount')}</button>
        </div>
        <p className="tiny muted" style={{ marginTop: 8 }}>{t('settings.switchHint')}</p>
      </section>

      <footer style={{ padding: '8px 2px 24px', fontSize: '.78rem', color: 'var(--muted)' }}>
        {t('settings.footerPowered')} <a href="https://thexstudio.web.app" target="_blank" rel="noreferrer">XStudio</a>
        {footerLabel && <> {t('settings.footerAnd')}{' '}{footerUrl ? <a href={footerUrl} target="_blank" rel="noreferrer">{footerLabel}</a> : <span>{footerLabel}</span>}</>}
        {tenant && (
          <div style={{ marginTop: 4 }}>
            {t('settings.audioKept', { days: tenant.settings?.audioRetentionDays ?? session.limits?.audioRetentionDays, centre: tenant.name })}
          </div>
        )}
        {!tenant && <div style={{ marginTop: 4 }}>{t('settings.platformAccount')}</div>}
      </footer>
    </div>
  );
}
