import { useEffect, useState } from 'react';
import { useSession, api } from '../api.jsx';
import { Alert, Field, InlineError } from '../components.jsx';
import { useT } from '../i18n.jsx';
import LanguageSwitcher from '../LanguageSwitcher.jsx';

export default function Auth() {
  const { login, signup } = useSession();
  const t = useT();
  const [tab, setTab] = useState('login');
  const [tenants, setTenants] = useState([]);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState(false);
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({
    firstName: '', lastName: '', username: '', password: '', confirmPassword: '', appearance: 'light', enrollmentCode: '',
  });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => { api('/auth/tenants').then((d) => setTenants(d.items)).catch(() => {}); }, []);

  const submit = async (e) => {
    e.preventDefault();
    setErr(null); setNotice(''); setBusy(true);
    try {
      if (tab === 'login') await login(form.username.trim(), form.password);
      else {
        const res = await signup({ ...form, username: form.username.trim(), firstName: form.firstName.trim(), lastName: form.lastName.trim() });
        if (res.pending) setNotice(res.message);
      }
    } catch (e2) { setErr(e2); } finally { setBusy(false); }
  };

  return (
    <div className="auth-wrap">
      <section className="auth-art" aria-hidden="true">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <svg width="42" height="42" viewBox="0 0 34 34" aria-hidden="true"><rect width="34" height="34" rx="10" fill="#EB0000" /><path d="M7 17h3.5M13 11v12M17 7.5v19M21 12.5v9M27 17h-3" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" /></svg>
            <div>
              <div style={{ fontFamily: 'Inter, sans-serif', fontWeight: 700, fontSize: 24, letterSpacing: '-0.02em' }}>Speaking+</div>
              <div style={{ fontSize: 11, letterSpacing: '0.14em', opacity: 0.75 }}>SPEAKING PRACTICE</div>
            </div>
          </div>
          <h1 style={{ color: '#fff', fontSize: 'clamp(2rem, 4vw, 3rem)', marginTop: 48, maxWidth: 480 }}>
            {t('auth.heroTitle')}<br />{t('auth.heroTitle2')}
          </h1>
          <p style={{ marginTop: 16, maxWidth: 420, color: 'rgba(255,255,255,0.72)' }}>
            {t('auth.heroBody')}
          </p>
        </div>
        <div className="waves">
          {Array.from({ length: 34 }).map((_, i) => (
            <span key={i} style={{ height: `${18 + Math.abs(Math.sin(i * 0.55)) * 78}%` }} />
          ))}
        </div>
        <p style={{ fontSize: 12, color: 'rgba(255,255,255,0.55)' }}>{t('auth.recordingNote')}</p>
      </section>

      <section className="auth-form">
        <div className="auth-card">
          <div className="row between" style={{ marginBottom: 14 }}>
            <span className="eyebrow">Speaking+</span>
            <LanguageSwitcher />
          </div>
          <h1 style={{ fontSize: '1.7rem' }}>{tab === 'login' ? t('auth.signInTitle') : t('auth.signupTitle')}</h1>
          <p className="muted small" style={{ marginTop: 6, marginBottom: 18 }}>
            {tab === 'login' ? t('auth.signInHint') : t('auth.signupHint')}
          </p>

          <div className="auth-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'login'} onClick={() => { setTab('login'); setErr(null); }}>{t('auth.signIn')}</button>
            <button role="tab" aria-selected={tab === 'signup'} onClick={() => { setTab('signup'); setErr(null); }}>{t('auth.signUp')}</button>
          </div>

          <InlineError error={err} />
          {notice && <div style={{ marginBottom: 12 }}><Alert kind="info">{notice}</Alert></div>}

          <form className="stack" onSubmit={submit} style={{ gap: 12 }}>
            {tab === 'signup' && (
              <div className="grid cols-2" style={{ gap: 10 }}>
                <Field label={t('auth.firstName')} id="firstName"><input id="firstName" className="input" required value={form.firstName} onChange={set('firstName')} autoComplete="given-name" /></Field>
                <Field label={t('auth.lastName')} id="lastName"><input id="lastName" className="input" required value={form.lastName} onChange={set('lastName')} autoComplete="family-name" /></Field>
              </div>
            )}
            <Field label={t('auth.username')} id="username">
              <input id="username" className="input" required value={form.username} onChange={set('username')} autoComplete="username" autoCapitalize="none" spellCheck="false" />
            </Field>
            <Field label={t('auth.password')} id="password" hint={tab === 'signup' ? t('auth.passwordHint') : undefined}>
              <div style={{ position: 'relative' }}>
                <input id="password" className="input" type={show ? 'text' : 'password'} required value={form.password} onChange={set('password')} autoComplete={tab === 'login' ? 'current-password' : 'new-password'} style={{ paddingRight: 72 }} />
                <button type="button" className="btn btn-sm btn-ghost" style={{ position: 'absolute', right: 4, top: 4 }} onClick={() => setShow((v) => !v)} aria-label={show ? t('auth.hide') : t('auth.show')}>{show ? t('auth.hide') : t('auth.show')}</button>
              </div>
            </Field>
            {tab === 'signup' && (
              <>
                <Field label={t('auth.confirmPassword')} id="confirmPassword"><input id="confirmPassword" className="input" type="password" required value={form.confirmPassword} onChange={set('confirmPassword')} autoComplete="new-password" /></Field>
                <Field label={t('auth.centre')} id="enrollmentCode" hint={t('auth.centreHint')}>
                  <input id="enrollmentCode" className="input" required value={form.enrollmentCode} onChange={set('enrollmentCode')} placeholder="HARVARD2026" autoCapitalize="characters" list="tenant-codes" />
                  <datalist id="tenant-codes">{tenants.map((x) => <option key={x.id} value={x.slug.toUpperCase()} />)}</datalist>
                </Field>
                <fieldset style={{ border: 0, padding: 0 }}>
                  <legend className="small" style={{ fontWeight: 600, marginBottom: 6 }}>{t('auth.appearance')}</legend>
                  <div className="row" style={{ gap: 18 }}>
                    {['light', 'dark'].map((v) => (
                      <label key={v} className="row small" style={{ gap: 6 }}>
                        <input type="radio" name="appearance" value={v} checked={form.appearance === v} onChange={set('appearance')} /> {v === 'light' ? t('auth.light') : t('auth.dark')} {t('auth.mode')}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <p className="tiny muted">{t('auth.studentOnly')}</p>
              </>
            )}
            <button className="btn btn-primary" style={{ width: '100%', marginTop: 4 }} disabled={busy}>
              {busy ? t('auth.working') : tab === 'login' ? t('auth.loginButton') : t('auth.signupButton')}
            </button>
          </form>

          <p className="tiny muted" style={{ marginTop: 14 }}>{t('auth.disclaimer')}</p>
        </div>
      </section>
    </div>
  );
}
