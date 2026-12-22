import React from 'react';
import { Link } from 'react-router-dom';

export default function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="container">
        <div className="site-footer__inner">
          <div>
            <p className="site-footer__brand-name">Science Express</p>
            <p className="site-footer__desc">
              A mobile science exhibition by the Ministry of Science &amp; Technology,
              Government of India. Plan your visit and book your slot online.
            </p>
          </div>

          <div>
            <p className="site-footer__links-heading">Book a Visit</p>
            <ul className="site-footer__links">
              <li><Link to="/venues" className="site-footer__link">Explore Venues</Link></li>
              <li><Link to="/register" className="site-footer__link">Individual Booking</Link></li>
              <li><Link to="/school-register" className="site-footer__link">School Group Booking</Link></li>
              <li><Link to="/slots" className="site-footer__link">View Available Slots</Link></li>
              <li><Link to="/my-booking" className="site-footer__link">Find My Booking</Link></li>
            </ul>
          </div>

          <div>
            <p className="site-footer__links-heading">Project</p>
            <ul className="site-footer__links">
              <li><span className="site-footer__link">WD-02 &amp; AIML-01</span></li>
              <li><span className="site-footer__link">SKIT Jaipur</span></li>
              <li><Link to="/slots/manage" className="site-footer__link">Staff: Manage Slots</Link></li>
            </ul>
          </div>
        </div>

        <div className="site-footer__bottom">
          <p>© {year} Science Express Visitor Management System · B.Tech Final Year Project, SKIT Jaipur</p>
        </div>
      </div>
    </footer>
  );
}
