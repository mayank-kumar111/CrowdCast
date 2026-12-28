import { Link } from 'react-router-dom';

const bookingOptions = [
  { to: '/register', type: 'Individual / family', title: 'Book an individual visit', description: 'Choose a date and time for yourself or a group of up to 50 visitors.', action: 'Book an individual visit' },
  { to: '/school-register', type: 'Schools / institutions', title: 'Organize a school visit', description: 'Reserve a group slot with student and accompanying staff details.', action: 'Book a school group' },
  { to: '/my-booking', type: 'Existing reservations', title: 'Manage your booking', description: 'Find your booking, view your ticket, or check cancellation and rescheduling options.', action: 'Find my booking' },
];

export default function Home() {
  return (
    <main className="page-main home-page">
      <div className="container">
        <section className="visit-hero" aria-labelledby="visit-heading">
          <div className="visit-hero__content">
            <p className="visit-hero__venue">Science Express · Visitor booking</p>
            <h1 id="visit-heading">Plan your next<br className="hero-break" /> science adventure.</h1>
            <p className="visit-hero__description">
              Discover interactive science exhibits and hands-on learning aboard Science Express.
              Find a venue, choose an available time, and book your visit in advance.
            </p>
            <div className="visit-hero__actions">
              <Link to="/venues" className="btn btn--lg hero-primary">Explore venues <span aria-hidden="true">→</span></Link>
              <Link to="/slots" className="btn btn--lg hero-secondary">Check availability</Link>
            </div>
          </div>
          <aside className="visit-guide" aria-labelledby="visit-guide-heading">
            <h2 id="visit-guide-heading">Before you visit</h2>
            <dl className="visit-guide__facts">
              <div><dt>Admission</dt><dd>Free entry</dd></div>
              <div><dt>Who can visit</dt><dd>All ages</dd></div>
              <div><dt>Entry ticket</dt><dd>Digital QR code</dd></div>
            </dl>
            <p>Advance slot booking is required. Bring your digital ticket when you arrive.</p>
          </aside>
        </section>
        <section className="home-booking" aria-labelledby="booking-heading">
          <div className="booking-heading">
            <div>
              <h2 className="home-booking__heading" id="booking-heading">Choose how to visit</h2>
              <p>Book a Science Express visit or return to an existing reservation.</p>
            </div>
            <Link to="/slots" className="text-link">Browse all slots <span aria-hidden="true">→</span></Link>
          </div>
          <div className="booking-option-grid">
            {bookingOptions.map(option => (
              <article key={option.to} className="booking-option">
                <p className="booking-option__tag">{option.type}</p>
                <h3 className="booking-option__title">{option.title}</h3>
                <p className="booking-option__desc">{option.description}</p>
                <Link className="booking-option__cta" to={option.to}>{option.action} <span aria-hidden="true">→</span></Link>
              </article>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
