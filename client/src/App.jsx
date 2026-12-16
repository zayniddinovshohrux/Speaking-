import { useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Route, Routes, Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, LogOut, Moon, Sun } from 'lucide-react';
import { useSession, api, fmtDateTime, canTeach } from './api.jsx';
import { useT } from './i18n.jsx';
import LanguageSwitcher from './LanguageSwitcher.jsx';
import MobileDock from './components/navigation/MobileDock.jsx';
import { iconForPath } from './components/navigation/dock.config.js';
import { ToastProvider } from './components.jsx';
import Auth from './pages/Auth.jsx';
import { Home, History, HistoryDetail, Settings } from './pages/Student.jsx';
import Speaking from './pages/Speaking.jsx';
import Chats from './pages/Chats.jsx';
import { TeacherOverview, TeacherStudents, TeacherStudent, Submissions, Review, Tasks, TeacherAnalytics } from './pages/Teacher.jsx';
import { AdminOverview, AdminPeople, AdminAccounts, AdminGroups, AdminSubmissions, AdminAnalytics } from './pages/Admin.jsx';
import { PlatformOverview, PlatformTenants, PlatformUsers, PlatformAudit, PlatformHealth } from './pages/Platform.jsx';

// Labels are translation keys, resolved with t() at render time.
const NAV = {
  student: [
    ['/', 'nav.home'], ['/speaking', 'nav.speaking'], ['/history', 'nav.history'], ['/chats', 'nav.chats'], ['/settings', 'nav.settings'],
  ],
  teacher: [
    ['/teacher', 'nav.overview'], ['/teacher/students', 'nav.students'], ['/teacher/submissions', 'nav.submissions'],
    ['/teacher/tasks', 'nav.tasks'], ['/chats', 'nav.chats'], ['/teacher/analytics', 'nav.analytics'], ['/settings', 'nav.settings'],
  ],
  center_admin: [
    ['/admin', 'nav.overview'], ['/admin/students', 'nav.students'], ['/admin/teachers', 'nav.teachers'], ['/admin/groups', 'nav.groups'],
    ['/admin/submissions', 'nav.submissions'], ['/admin/analytics', 'nav.analytics'],
    ['/admin/accounts', 'nav.accounts'], ['/settings', 'nav.settings'],
  ],
  super_admin: [
    ['/platform', 'nav.platform'], ['/platform/tenants', 'nav.tenants'], ['/platform/users', 'nav.users'],
    ['/platform/health', 'nav.health'], ['/platform/audit', 'nav.audit'], ['/settings', 'nav.settings'],
  ],
};

function Logo({ tenant }) {
  const t = useT();
  return (
    <Link to="/" className="brand-row" style={{ textDecoration: 'none', color: 'inherit' }} aria-label="Speaking+ home">
      <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
        <rect width="34" height="34" rx="10" fill="#EB0000" />
        <path d="M7 17h3.5M13 11v12M17 7.5v19M21 12.5v9M27 17h-3" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
      </svg>
      <span className="brand-text">
        <span className="brand-name">Speaking+</span>
        <span className="brand-sub" style={{ display: 'block' }}>{tenant ? tenant.name : t('nav.platformFallback')}</span>
      </span>
    </Link>
  );
}

function Topbar({ title, user, onToggleTheme }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState({ unread: 0, items: [] });
  useEffect(() => {
    let alive = true;
    const load = () => api('/users/notifications').then((d) => alive && setData(d)).catch(() => {});
    load();
    const t = setInterval(load, 30000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  return (
    <header className="topbar">
      <h2>{title}</h2>
      <div className="topbar-actions">
        <button className="btn btn-icon btn-ghost" onClick={onToggleTheme} aria-label={t('common.switchTheme')} title={t('common.theme')}>
          {document.documentElement.dataset.theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <div style={{ position: 'relative' }}>
          <button className="btn btn-icon btn-ghost" onClick={() => setOpen((v) => !v)} aria-label={`${t('common.notifications')}${data.unread ? `, ${data.unread}` : ''}`} aria-expanded={open}>
            <Bell size={17} />
            {data.unread > 0 && <span style={{ position: 'absolute', top: 2, right: 2, background: 'var(--ink)', color: 'var(--bg)', borderRadius: 99, fontSize: 10, padding: '0 4px', fontWeight: 700 }}>{data.unread}</span>}
          </button>
          {open && (
            <div className="card" style={{ position: 'absolute', right: 0, top: 44, width: 320, zIndex: 50, maxHeight: 380, overflow: 'auto' }}>
              <div className="row between pad" style={{ paddingBottom: 8 }}>
                <strong className="small">{t('common.notifications')}</strong>
                {user?.preferences?.notificationsMuted && <span className="pill pill-warn">{t('settings.mutedBadge')}</span>}
              </div>
              {data.items.length === 0 && <p className="pad muted small">{t('common.notificationsEmpty')}</p>}
              {data.items.slice(0, 12).map((n) => (
                <Link key={n.id} to={n.link || '/'} onClick={() => setOpen(false)} style={{ display: 'block', padding: '10px 16px', borderTop: '1px solid var(--line)', textDecoration: 'none', color: 'inherit', background: n.readAt ? 'transparent' : 'var(--brand-soft)' }}>
                  <div className="small" style={{ fontWeight: n.readAt ? 500 : 700 }}>{n.title}</div>
                  <div className="tiny muted">{n.body}</div>
                  <div className="tiny muted" style={{ marginTop: 2 }}>{fmtDateTime(n.createdAt)}</div>
                </Link>
              ))}
            </div>
          )}
        </div>
        <LanguageSwitcher />
      </div>
    </header>
  );
}

function Shell() {
  const { session, logout, patchSession } = useSession();
  const { user, tenant } = session;
  const t = useT();
  // A centre admin who also teaches gets the teaching pages next to the admin
  // ones. Navigation only ever exposes pages the role can actually open.
  const nav = useMemo(() => {
    const base = NAV[user.role] || NAV.student;
    if (user.role === 'center_admin' && user.teaches) {
      return [
        base[0],
        base[1],
        ['/teacher', 'nav.myTeaching'],
        ['/teacher/tasks', 'nav.tasks'],
        ['/chats', 'nav.chats'],
        ...base.slice(2),
      ];
    }
    return base;
  }, [user.role, user.teaches]);
  const loc = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);

  const title = useMemo(() => {
    const exact = nav.find(([p]) => p === loc.pathname);
    if (exact) return t(exact[1]);
    if (loc.pathname.startsWith('/history/')) return t('nav.speakingDetail');
    if (/^\/(teacher|admin)\/submissions\//.test(loc.pathname)) return t('nav.speakingReview');
    if (loc.pathname.startsWith('/teacher/students/')) return t('nav.studentProgress');
    if (loc.pathname.startsWith('/chats/')) return t('nav.chat');
    return 'Speaking+';
  }, [loc.pathname, nav, t]);

  const toggleTheme = () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('sp-theme', next);
    patchSession({ user: { ...user, appearance: next } });
    api('/users/me', { method: 'PATCH', body: { appearance: next } }).catch(() => {});
  };

  const handleSignOut = async () => { await logout(); navigate('/'); };

  // In an open conversation on mobile the dock folds away so the composer
  // sits at the bottom of the screen (back link returns to the list).
  const inConversation = /^\/chats\/[^/]+/.test(loc.pathname);
  const inChats = loc.pathname.startsWith('/chats');
  const sidebarMode = user.sidebarMode === 'default' ? 'default' : 'minimal';
  return (
    <div className={`shell sidebar-${sidebarMode}${inConversation ? ' chat-open' : ''}${inChats ? ' chat-page' : ''}`}>
      <aside className="side">
        <Logo tenant={tenant} />
        {nav.map(([to, label]) => {
          const Icon = iconForPath(to);
          return (
            <NavLink key={to} to={to} title={t(label)} onClick={(e) => e.currentTarget.blur()} end={to === '/' || to === '/teacher' || to === '/admin' || to === '/platform'} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <Icon size={19} className="side-icon" aria-hidden="true" />
              <span className="side-label">{t(label)}</span>
            </NavLink>
          );
        })}
        <div className="side-foot">
          <button className="btn btn-sm btn-side" style={{ width: '100%' }} onClick={handleSignOut} aria-label={t('common.signOut')} title={t('common.signOut')}>
            <LogOut size={15} /> <span className="side-label">{t('common.signOut')}</span>
          </button>
        </div>
      </aside>
      <div className="main">
        <Topbar title={title} user={user} onToggleTheme={toggleTheme} />
        <main className="content">
          <Routes>
            <Route path="/" element={user.role === 'student' ? <Home /> : <Navigate to={user.role === 'teacher' ? '/teacher' : user.role === 'center_admin' ? '/admin' : '/platform'} replace />} />
            <Route path="/speaking" element={user.role === 'student' ? <Speaking /> : <Navigate to="/" replace />} />
            <Route path="/history" element={<History />} />
            <Route path="/history/:id" element={<HistoryDetail />} />
            <Route path="/chats" element={<Chats />} />
            <Route path="/chats/:id" element={<Chats />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/teacher" element={canTeach(user) ? <TeacherOverview /> : <Navigate to="/" replace />} />
            <Route path="/teacher/students" element={canTeach(user) ? <TeacherStudents /> : <Navigate to="/" replace />} />
            <Route path="/teacher/students/:id" element={canTeach(user) ? <TeacherStudent /> : <Navigate to="/" replace />} />
            <Route path="/teacher/submissions" element={<Submissions scope={user.role} />} />
            <Route path="/teacher/submissions/:id" element={<Review />} />
            <Route path="/teacher/tasks" element={canTeach(user) ? <Tasks /> : <Navigate to="/" replace />} />
            <Route path="/teacher/analytics" element={canTeach(user) ? <TeacherAnalytics /> : <Navigate to="/" replace />} />
            <Route path="/admin" element={user.role === 'center_admin' ? <AdminOverview /> : <Navigate to="/" replace />} />
            <Route path="/admin/students" element={user.role === 'center_admin' ? <AdminPeople role="student" /> : <Navigate to="/" replace />} />
            <Route path="/admin/teachers" element={user.role === 'center_admin' ? <AdminPeople role="teacher" /> : <Navigate to="/" replace />} />
            <Route path="/admin/accounts" element={user.role === 'center_admin' ? <AdminAccounts /> : <Navigate to="/" replace />} />
            <Route path="/admin/groups" element={user.role === 'center_admin' ? <AdminGroups /> : <Navigate to="/" replace />} />
            <Route path="/admin/submissions" element={user.role === 'center_admin' ? <AdminSubmissions /> : <Navigate to="/" replace />} />
            <Route path="/admin/submissions/:id" element={<Review />} />
            {/* Branding now lives inside Settings; keep the old address working. */}
            <Route path="/admin/branding" element={user.role === 'center_admin' ? <Navigate to="/settings?section=branding" replace /> : <Navigate to="/" replace />} />
            <Route path="/admin/analytics" element={user.role === 'center_admin' ? <AdminAnalytics /> : <Navigate to="/" replace />} />
            <Route path="/platform" element={user.role === 'super_admin' ? <PlatformOverview /> : <Navigate to="/" replace />} />
            <Route path="/platform/tenants" element={user.role === 'super_admin' ? <PlatformTenants /> : <Navigate to="/" replace />} />
            <Route path="/platform/users" element={user.role === 'super_admin' ? <PlatformUsers /> : <Navigate to="/" replace />} />
            <Route path="/platform/audit" element={user.role === 'super_admin' ? <PlatformAudit /> : <Navigate to="/" replace />} />
            <Route path="/platform/health" element={user.role === 'super_admin' ? <PlatformHealth /> : <Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
      <MobileDock nav={nav} role={user.role} teaches={user.teaches} onSignOut={handleSignOut} hidden={inConversation} />
    </div>
  );
}

export default function App() {
  const { session, loading } = useSession();
  const t = useT();
  if (loading) {
    return <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh' }}><p className="muted">{t('common.opening')}</p></div>;
  }
  return (
    <ToastProvider>
      {session?.user ? <Shell /> : <Auth />}
    </ToastProvider>
  );
}
