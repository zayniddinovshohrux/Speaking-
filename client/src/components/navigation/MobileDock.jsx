import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { useT } from '../../i18n.jsx';
import { iconForPath, isPathActive, splitNav } from './dock.config.js';
import DockMoreMenu from './DockMoreMenu.jsx';

// How long the exit animation runs before the panel unmounts.
const CLOSE_ANIMATION_MS = 160;

/**
 * Floating bottom dock for small screens (≤960px; see styles.css). Exactly
 * five slots: the role's four primary destinations (icon + short label) plus
 * the More button. Rendered on desktop too but `display: none` there — the
 * desktop sidebar stays the navigation at that size.
 */
function MobileDock({ nav, role, teaches, onSignOut, hidden = false }) {
  const t = useT();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const moreButtonRef = useRef(null);
  const closeTimer = useRef(null);

  const { primary, more } = useMemo(
    () => splitNav(nav, role, teaches),
    [nav, role, teaches],
  );
  const moreActive = more.some(([to]) => isPathActive(pathname, to));

  const close = useCallback(() => {
    setClosing(true);
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => { setOpen(false); setClosing(false); }, CLOSE_ANIMATION_MS);
  }, []);

  const toggle = useCallback(() => {
    if (open) { close(); return; }
    clearTimeout(closeTimer.current);
    setClosing(false);
    setOpen(true);
  }, [open, close]);

  // Navigating (dock link, More link, back/forward) always dismisses the panel.
  useEffect(() => { setOpen(false); setClosing(false); }, [pathname]);

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  // Escape closes and returns focus to the More button.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        close();
        moreButtonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, close]);

  // Open conversations (and any other surface that asks) reclaim the bottom
  // of the screen: the dock unmounts and the composer takes its place.
  if (hidden) return null;

  return (
    <div className="mobile-dock-root">
      {open && (
        <>
          <button
            type="button"
            className="dock-backdrop"
            aria-label={t('common.close')}
            onClick={close}
          />
          <DockMoreMenu
            items={more}
            pathname={pathname}
            closing={closing}
            onSelect={close}
            onSignOut={onSignOut}
          />
        </>
      )}
      <nav className="mobile-dock" aria-label={t('nav.mobileNav')}>
        {primary.map(([to, label]) => {
          const Icon = iconForPath(to);
          const active = isPathActive(pathname, to);
          return (
            <NavLink
              key={to}
              to={to}
              aria-label={t(label)}
              title={t(label)}
              aria-current={active ? 'page' : undefined}
              // Function form so React Router does not append its own
              // prefix-based `active` class on top of ours.
              className={() => `dock-item${active ? ' active' : ''}`}
            >
              <Icon size={21} strokeWidth={active ? 2.2 : 1.9} aria-hidden="true" />
              <span className="dock-label">{t(label)}</span>
            </NavLink>
          );
        })}
        <button
          type="button"
          ref={moreButtonRef}
          className={`dock-item dock-more-btn${open || moreActive ? ' active' : ''}`}
          aria-label={t('nav.more')}
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={toggle}
        >
          <Menu size={21} strokeWidth={open ? 2.4 : 1.9} aria-hidden="true" />
          <span className="dock-label">{t('nav.more')}</span>
        </button>
      </nav>
    </div>
  );
}

export default memo(MobileDock);
