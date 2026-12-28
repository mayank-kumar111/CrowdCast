import { useRef, useState } from 'react';
import { NavLink, Link } from 'react-router-dom';
import { usePlatformAccess } from '../auth/platformAccessContext';

const PUBLIC_LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/venues', label: 'Explore venues' },
  { to: '/slots', label: 'View slots' },
  { to: '/school-register', label: 'School groups' },
  { to: '/my-booking', label: 'My booking' },
];
const STAFF_LINKS = [
  { to: '/staff/dashboard', label: 'Staff dashboard' },
  { to: '/staff/scanner', label: 'Staff scanner' },
  { to: '/staff/predictions', label: 'Crowd forecasting' },
];

export default function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const toggle = useRef(null);
  const staffMenu = useRef(null);
  const { state } = usePlatformAccess();
  const staffLinks = state === 'allowed' ? [...STAFF_LINKS, { to: '/platform', label: 'Platform admin' }] : STAFF_LINKS;
  function closeMenus() {
    setMenuOpen(false);
    if (staffMenu.current) staffMenu.current.open = false;
  }
  function onEscape(event) {
    if (event.key !== 'Escape') return;
    if (staffMenu.current?.open) {
      staffMenu.current.open = false;
      staffMenu.current.querySelector('summary')?.focus();
    } else if (menuOpen) {
      setMenuOpen(false);
      toggle.current?.focus();
    }
  }
  const navClass = ({ isActive }) => `site-nav__link ${isActive ? 'active' : ''}`;
  return (
    <header className="site-header" onKeyDown={onEscape}>
      <div className="container site-header__inner">
        <Link to="/" onClick={closeMenus} className="site-header__brand" aria-label="VenueDrishti home">
          <img className="site-header__logo-mark" src="/favicon.svg" alt="" width="42" height="42" />
          <span>
            <span className="site-header__name">VenueDrishti</span>
            <span className="site-header__tagline">Science Express</span>
          </span>
        </Link>
        <button type="button" ref={toggle} className="site-header__menu-toggle"
          onClick={() => menuOpen ? closeMenus() : setMenuOpen(true)}
          aria-expanded={menuOpen} aria-controls="main-nav">
          <span aria-hidden="true">{menuOpen ? '×' : '☰'}</span>
          {menuOpen ? 'Close' : 'Menu'}
        </button>
        <nav id="main-nav" className={`site-nav ${menuOpen ? 'open' : ''}`} aria-label="Main navigation">
          <div className="site-nav__public">
            {PUBLIC_LINKS.map(({ to, label, end }) =>
              <NavLink key={to} to={to} end={end} className={navClass} onClick={closeMenus}>{label}</NavLink>)}
          </div>
          <div className="site-nav__actions">
            <details className="staff-menu" ref={staffMenu}>
              <summary className="site-nav__link">Staff <span aria-hidden="true">⌄</span></summary>
              <div className="staff-menu__links">
                {staffLinks.map(({ to, label }) =>
                  <NavLink key={to} to={to} className={navClass} onClick={closeMenus}>{label}</NavLink>)}
              </div>
            </details>
            <NavLink to="/register" onClick={closeMenus} className="btn btn--primary">Book a visit <span aria-hidden="true">→</span></NavLink>
          </div>
        </nav>
      </div>
    </header>
  );
}
