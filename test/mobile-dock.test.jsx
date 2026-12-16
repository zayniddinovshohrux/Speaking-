// @vitest-environment jsdom
// Mobile dock: role-based primary slots, More menu, and active states.
// The dock is fed the shell's already-authorised nav array, so these tests
// pin both the split logic and that unauthorised paths never surface.

import { describe, expect, it, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import MobileDock from '../client/src/components/navigation/MobileDock.jsx';
import { DOCK_ICONS, isPathActive, splitNav } from '../client/src/components/navigation/dock.config.js';
import { setLanguage } from '../client/src/i18n.jsx';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
setLanguage('en');

const NAV = {
  student: [['/', 'nav.home'], ['/speaking', 'nav.speaking'], ['/history', 'nav.history'], ['/chats', 'nav.chats'], ['/settings', 'nav.settings']],
  teacher: [['/teacher', 'nav.overview'], ['/teacher/students', 'nav.students'], ['/teacher/submissions', 'nav.submissions'], ['/teacher/tasks', 'nav.tasks'], ['/chats', 'nav.chats'], ['/teacher/analytics', 'nav.analytics'], ['/settings', 'nav.settings']],
  center_admin: [['/admin', 'nav.overview'], ['/admin/students', 'nav.students'], ['/admin/teachers', 'nav.teachers'], ['/admin/groups', 'nav.groups'], ['/admin/submissions', 'nav.submissions'], ['/admin/analytics', 'nav.analytics'], ['/admin/branding', 'nav.branding'], ['/admin/accounts', 'nav.accounts'], ['/settings', 'nav.settings']],
  super_admin: [['/platform', 'nav.platform'], ['/platform/tenants', 'nav.tenants'], ['/platform/users', 'nav.users'], ['/platform/health', 'nav.health'], ['/platform/audit', 'nav.audit'], ['/settings', 'nav.settings']],
};
const TEACHING_ADMIN = [
  NAV.center_admin[0], NAV.center_admin[1],
  ['/teacher', 'nav.myTeaching'], ['/teacher/tasks', 'nav.tasks'], ['/chats', 'nav.chats'],
  ...NAV.center_admin.slice(2),
];

const paths = (items) => items.map(([to]) => to);
const settle = async (ms = 220) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

async function mount(nav, role, path, { teaches, onSignOut } = {}) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => {
    root.render(
      <MemoryRouter initialEntries={[path]}>
        <MobileDock nav={nav} role={role} teaches={teaches} onSignOut={onSignOut} />
      </MemoryRouter>,
    );
  });
  return { el, unmount: () => act(() => root.unmount()) };
}

const dockLinks = (el) => [...el.querySelectorAll('.mobile-dock a')];
const moreButton = (el) => el.querySelector('.dock-more-btn');

afterEach(() => { document.body.innerHTML = ''; });

describe('splitNav picks four primary destinations per role', () => {
  it('student: home, chats, speaking, history; settings in More', () => {
    const { primary, more } = splitNav(NAV.student, 'student', false);
    expect(paths(primary)).toEqual(['/', '/chats', '/speaking', '/history']);
    expect(paths(more)).toEqual(['/settings']);
  });

  it('teacher: overview, submissions, students, chats', () => {
    const { primary, more } = splitNav(NAV.teacher, 'teacher', false);
    expect(paths(primary)).toEqual(['/teacher', '/teacher/submissions', '/teacher/students', '/chats']);
    expect(paths(more)).toEqual(['/teacher/tasks', '/teacher/analytics', '/settings']);
  });

  it('centre admin: overview, students, submissions, teachers (no Chats in nav)', () => {
    const { primary, more } = splitNav(NAV.center_admin, 'center_admin', false);
    expect(paths(primary)).toEqual(['/admin', '/admin/students', '/admin/submissions', '/admin/teachers']);
    expect(paths(more)).toEqual(['/admin/groups', '/admin/analytics', '/admin/branding', '/admin/accounts', '/settings']);
  });

  it('centre admin who teaches gets My teaching and Chats in the dock', () => {
    const { primary, more } = splitNav(TEACHING_ADMIN, 'center_admin', true);
    expect(paths(primary)).toEqual(['/admin', '/teacher', '/admin/submissions', '/chats']);
    expect(paths(more)).toContain('/admin/students');
  });

  it('super admin: platform, tenants, users, health (no Chats in nav)', () => {
    const { primary, more } = splitNav(NAV.super_admin, 'super_admin', false);
    expect(paths(primary)).toEqual(['/platform', '/platform/tenants', '/platform/users', '/platform/health']);
    expect(paths(more)).toEqual(['/platform/audit', '/settings']);
  });

  it('no two destinations share an icon within any role (admin/teacher regression)', () => {
    const cases = [
      [NAV.student, 'student', false], [NAV.teacher, 'teacher', false],
      [NAV.center_admin, 'center_admin', false], [TEACHING_ADMIN, 'center_admin', true],
      [NAV.super_admin, 'super_admin', false],
    ];
    for (const [nav, role, teaches] of cases) {
      const { primary, more } = splitNav(nav, role, teaches);
      const icons = [...primary, ...more].map(([to]) => DOCK_ICONS[to]);
      expect(new Set(icons).size).toBe(icons.length);
      // The dock itself (primary + More button) must also be distinct.
      expect(DOCK_ICONS['/admin']).not.toBe(DOCK_ICONS['/teacher']);
    }
  });

  it('never surfaces a path outside the authorised nav', () => {
    const { primary, more } = splitNav(NAV.student, 'student', false);
    expect([...paths(primary), ...paths(more)]).not.toContain('/platform');
    expect([...paths(primary), ...paths(more)]).not.toContain('/admin');
  });

  it('tops up from the authorised list if a primary path is missing', () => {
    const trimmed = NAV.student.filter(([to]) => to !== '/speaking');
    const { primary } = splitNav(trimmed, 'student', false);
    expect(paths(primary)).toEqual(['/', '/chats', '/history', '/settings']);
  });
});

describe('isPathActive mirrors the sidebar end matching', () => {
  it('roots match exactly, others match descendants', () => {
    expect(isPathActive('/', '/')).toBe(true);
    expect(isPathActive('/speaking', '/')).toBe(false);
    expect(isPathActive('/teacher/students', '/teacher')).toBe(false);
    expect(isPathActive('/teacher/students/42', '/teacher/students')).toBe(true);
    expect(isPathActive('/history/9', '/history')).toBe(true);
    expect(isPathActive('/chats/3', '/chats')).toBe(true);
  });
});

describe('MobileDock rendering', () => {
  it('shows exactly four icon+label links (incl. Chats) plus the More button', async () => {
    const { el, unmount } = await mount(NAV.student, 'student', '/');
    const links = dockLinks(el);
    expect(links).toHaveLength(4);
    expect(el.querySelectorAll('.mobile-dock .dock-item')).toHaveLength(5);
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/', '/chats', '/speaking', '/history']);
    // Icon + short visible label (app-style bottom nav); aria-label matches it.
    for (const link of links) {
      expect(link.querySelector('.dock-label')?.textContent.trim()).toBe(link.getAttribute('aria-label'));
    }
    expect(links[0].getAttribute('aria-label')).toBe('Home');
    expect(moreButton(el)).toBeTruthy();
    expect(moreButton(el).getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.dock-more')).toBeNull();
    await unmount();
  });

  it('marks the current route active in the dock', async () => {
    const { el, unmount } = await mount(NAV.student, 'student', '/speaking');
    const active = dockLinks(el).filter((a) => a.classList.contains('active'));
    expect(active).toHaveLength(1);
    expect(active[0].getAttribute('href')).toBe('/speaking');
    expect(active[0].getAttribute('aria-current')).toBe('page');
    await unmount();
  });

  it('marks More active when the current route lives in the More menu', async () => {
    const { el, unmount } = await mount(NAV.super_admin, 'super_admin', '/platform/audit');
    expect(moreButton(el).classList.contains('active')).toBe(true);
    expect(dockLinks(el).some((a) => a.classList.contains('active'))).toBe(false);
    await unmount();
  });

  it('renders no unauthorised destinations for a student', async () => {
    const { el, unmount } = await mount(NAV.student, 'student', '/');
    await act(async () => { moreButton(el).click(); });
    const hrefs = [...el.querySelectorAll('.dock-more-item[href]')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/settings']);
    await unmount();
  });
});

describe('More menu interactions', () => {
  it('opens with the remaining links and closes on Escape, returning focus', async () => {
    const { el, unmount } = await mount(NAV.student, 'student', '/');
    await act(async () => { moreButton(el).click(); });
    const menu = el.querySelector('.dock-more');
    expect(menu).toBeTruthy();
    expect(menu.textContent).toContain('Settings');
    expect(menu.textContent).not.toContain('Chats');
    expect(moreButton(el).getAttribute('aria-expanded')).toBe('true');

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await settle();
    expect(el.querySelector('.dock-more')).toBeNull();
    expect(document.activeElement).toBe(moreButton(el));
    await unmount();
  });

  it('closes when the backdrop is clicked', async () => {
    const { el, unmount } = await mount(NAV.teacher, 'teacher', '/teacher');
    await act(async () => { moreButton(el).click(); });
    expect(el.querySelector('.dock-more')).toBeTruthy();
    await act(async () => { el.querySelector('.dock-backdrop').click(); });
    await settle();
    expect(el.querySelector('.dock-more')).toBeNull();
    await unmount();
  });

  it('closes when a destination is selected and marks it active', async () => {
    const { el, unmount } = await mount(NAV.student, 'student', '/settings');
    await act(async () => { moreButton(el).click(); });
    const settings = [...el.querySelectorAll('.dock-more-item')].find((a) => a.textContent.includes('Settings'));
    expect(settings.classList.contains('active')).toBe(true);
    await act(async () => { settings.click(); });
    await settle();
    expect(el.querySelector('.dock-more')).toBeNull();
    await unmount();
  });

  it('offers sign-out and invokes the callback', async () => {
    const onSignOut = vi.fn();
    const { el, unmount } = await mount(NAV.student, 'student', '/', { onSignOut });
    await act(async () => { moreButton(el).click(); });
    const signOut = [...el.querySelectorAll('.dock-more-signout')][0];
    expect(signOut.textContent).toContain('Sign out');
    await act(async () => { signOut.click(); });
    expect(onSignOut).toHaveBeenCalledOnce();
    await settle();
    expect(el.querySelector('.dock-more')).toBeNull();
    await unmount();
  });
});
