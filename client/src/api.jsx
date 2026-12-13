import { createContext, useCallback, useContext, useEffect, useState } from 'react';

export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const opts = { method, credentials: 'include', headers: { ...headers } };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`/api/v1${path}`, opts);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error(data?.error?.message || 'Something went wrong. Please try again.');
    err.details = data?.error?.details;
    err.code = data?.error?.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

export function applyAppearance(pref) {
  const resolved = pref === 'system' || !pref
    ? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : pref;
  document.documentElement.dataset.theme = resolved;
  localStorage.setItem('sp-theme', pref || 'system');
}

const SessionCtx = createContext(null);

export function SessionProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const s = await api('/auth/session');
      setSession(s.authenticated ? s : null);
    } catch {
      setSession(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => { if (session?.user) applyAppearance(session.user.appearance); }, [session]);

  const login = async (username, password) => {
    const s = await api('/auth/login', { method: 'POST', body: { username, password } });
    setSession(s);
    applyAppearance(s.user.appearance);
    return s;
  };
  const signup = async (payload) => {
    const s = await api('/auth/signup', { method: 'POST', body: payload });
    if (s.user) { setSession(s); applyAppearance(s.user.appearance); }
    return s;
  };
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setSession(null);
  };
  const patchSession = (patch) => setSession((s) => (s ? { ...s, ...patch } : s));

  return (
    <SessionCtx.Provider value={{ session, setSession, loading, refresh, login, signup, logout, patchSession }}>
      {children}
    </SessionCtx.Provider>
  );
}

export const useSession = () => useContext(SessionCtx);

// Display name for any account. Demo learners are a single word ("Oquvchi1").
export const nameOf = (user) =>
  user ? user.fullName || user.displayName || `${user.firstName || ''} ${user.lastName || ''}`.trim() : '';

export const canTeach = (user) =>
  Boolean(user) && (user.role === 'teacher' || (user.role === 'center_admin' && user.teaches === true));

export const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
export const fmtDateTime = (d) =>
  d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
export const fmtDuration = (ms) => {
  const total = Math.round((ms || 0) / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
};
