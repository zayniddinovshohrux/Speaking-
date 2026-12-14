import { useEffect, useRef } from 'react';
import { NavLink } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { useT } from '../../i18n.jsx';
import { iconForPath, isPathActive } from './dock.config.js';

/**
 * Floating panel above the dock holding every authorised destination that
 * is not one of the dock's four primary slots, plus sign-out (the desktop
 * sidebar footer that holds it is hidden on mobile). Labels are shown here
 * on purpose — unlike the icon-only dock, this is where users identify
 * secondary destinations.
 */
export default function DockMoreMenu({ items, pathname, closing, onSelect, onSignOut }) {
  const t = useT();
  const firstRef = useRef(null);

  useEffect(() => { firstRef.current?.focus(); }, []);

  return (
    <div
      className={`dock-more${closing ? ' closing' : ''}`}
      role="menu"
      aria-label={t('nav.more')}
    >
      <nav className="dock-more-list" aria-label={t('nav.more')}>
        {items.map(([to, label], index) => {
          const Icon = iconForPath(to);
          const active = isPathActive(pathname, to);
          return (
            <NavLink
              key={to}
              ref={index === 0 ? firstRef : undefined}
              to={to}
              role="menuitem"
              aria-current={active ? 'page' : undefined}
              // Function form: stop React Router appending its own `active`.
              className={() => `dock-more-item${active ? ' active' : ''}`}
              onClick={onSelect}
            >
              <Icon size={20} aria-hidden="true" />
              <span>{t(label)}</span>
            </NavLink>
          );
        })}
      </nav>
      {onSignOut && (
        <button
          type="button"
          className="dock-more-item dock-more-signout"
          onClick={() => { onSelect(); onSignOut(); }}
        >
          <LogOut size={20} aria-hidden="true" />
          <span>{t('common.signOut')}</span>
        </button>
      )}
    </div>
  );
}
