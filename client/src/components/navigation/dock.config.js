import {
  Activity, BarChart3, BookOpen, Building2, ClipboardCheck, GraduationCap, History, Home,
  Inbox, KeyRound, Layers, LayoutDashboard, MessageCircle, Mic,
  Palette, ScrollText, Settings, Users,
} from 'lucide-react';

/**
 * Role-based mobile dock configuration.
 *
 * The dock never invents destinations: `splitNav` only picks from the
 * already-authorised `nav` array the shell built for the signed-in user
 * (see NAV in App.jsx), so an unauthorised path can never appear here.
 * Order below is priority order for the four dock slots; everything else
 * the role may open falls through to the More menu, in nav order.
 * Chats is a dock slot wherever the role's nav includes it (student,
 * teacher, teaching admin). Pure centre/super admins have no Chats entry
 * in their nav, so their fourth slot goes to the next authorised page.
 */
export const DOCK_PRIMARY_PATHS = {
  student: ['/', '/chats', '/speaking', '/history'],
  teacher: ['/teacher', '/teacher/submissions', '/teacher/students', '/chats'],
  center_admin: ['/admin', '/admin/students', '/admin/submissions', '/admin/teachers'],
  super_admin: ['/platform', '/platform/tenants', '/platform/users', '/platform/health'],
};

// A centre admin who also teaches gets their teaching overview in the dock
// instead of the students list (which stays one tap away in More).
const CENTER_ADMIN_TEACHING_PRIMARY = ['/admin', '/teacher', '/admin/submissions', '/chats'];

/** Icon per destination path, keyed by the routes in App.jsx. */
export const DOCK_ICONS = {
  '/': Home,
  '/speaking': Mic,
  '/history': History,
  '/chats': MessageCircle,
  '/settings': Settings,
  // BookOpen, not LayoutDashboard: /admin already uses that, and a teaching
  // admin's dock shows both side by side.
  '/teacher': BookOpen,
  '/teacher/students': GraduationCap,
  '/teacher/submissions': Inbox,
  '/teacher/tasks': ClipboardCheck,
  '/teacher/analytics': BarChart3,
  '/admin': LayoutDashboard,
  '/admin/students': GraduationCap,
  '/admin/teachers': Users,
  '/admin/groups': Layers,
  '/admin/submissions': Inbox,
  '/admin/analytics': BarChart3,
  '/admin/branding': Palette,
  '/admin/accounts': KeyRound,
  '/platform': LayoutDashboard,
  '/platform/tenants': Building2,
  '/platform/users': Users,
  '/platform/health': Activity,
  '/platform/audit': ScrollText,
};

export const iconForPath = (to) => DOCK_ICONS[to] || LayoutDashboard;

// Root destinations that must match exactly, mirroring the desktop sidebar's
// `end` logic in App.jsx (otherwise /teacher would light up on every
// /teacher/* page and / would light up everywhere).
const EXACT_ROOTS = new Set(['/', '/teacher', '/admin', '/platform']);

export function isPathActive(pathname, to) {
  if (pathname === to) return true;
  if (EXACT_ROOTS.has(to)) return false;
  return pathname.startsWith(`${to}/`);
}

export const DOCK_PRIMARY_COUNT = 4;

/**
 * Split an authorised nav list ([path, labelKey] tuples) into the dock's
 * four primary destinations and the remaining links for the More menu.
 * Primary picks that are not in the authorised list are skipped, then
 * topped up from the start of the list so the dock always has 4 slots
 * whenever the role has at least 4 destinations.
 */
export function splitNav(nav, role, teaches) {
  const wanted = role === 'center_admin' && teaches
    ? CENTER_ADMIN_TEACHING_PRIMARY
    : DOCK_PRIMARY_PATHS[role] || [];

  const byPath = new Map(nav.map((item) => [item[0], item]));
  const primary = [];
  for (const path of wanted) {
    const item = byPath.get(path);
    if (item && !primary.includes(item)) primary.push(item);
  }
  for (const item of nav) {
    if (primary.length >= DOCK_PRIMARY_COUNT) break;
    if (!primary.includes(item)) primary.push(item);
  }

  const primaryPaths = new Set(primary.map(([to]) => to));
  const more = nav.filter(([to]) => !primaryPaths.has(to));
  return { primary, more };
}
