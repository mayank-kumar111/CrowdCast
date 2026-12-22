import React, { useState } from 'react';
import { NavLink, Link } from 'react-router-dom';
import { usePlatformAccess } from '../auth/platformAccessContext';

const NAV_LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/venues', label: 'Explore Venues' },
  { to: '/slots', label: 'View Slots' },
  { to: '/register', label: 'Book a Visit' },
  { to: '/school-register', label: 'School Group' },
  { to: '/my-booking', label: 'My Booking' },
  { to: '/staff/dashboard', label: 'Staff Dashboard' },
  { to: '/staff/scanner', label: 'Staff Scanner' },
];

export default function Header() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { state } = usePlatformAccess();
  const links = state === 'allowed' ? [...NAV_LINKS, { to: '/platform', label: 'Platform Admin' }] : NAV_LINKS;
  return <header className="site-header"><div className="container"><div className="site-header__inner">
    <Link to="/" className="site-header__brand" aria-label="Science Express home"><div className="site-header__logo-mark" aria-hidden="true">SE</div><div><div className="site-header__name">Science Express</div><div className="site-header__tagline">Visitor Booking Portal</div></div></Link>
    <nav id="main-nav" className={`site-nav ${menuOpen ? 'open' : ''}`} aria-label="Main navigation">{links.map(({ to, label, end }) => <NavLink key={to} to={to} end={end} className={({ isActive }) => `site-nav__link ${isActive ? 'active' : ''}`} onClick={() => setMenuOpen(false)}>{label}</NavLink>)}</nav>
    <button className="site-header__menu-toggle" onClick={() => setMenuOpen(!menuOpen)} aria-expanded={menuOpen} aria-controls="main-nav" aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}>{menuOpen ? '✕' : '☰'}</button>
  </div></div></header>;
}
