import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import PwaStatus from './components/PwaStatus.jsx';
import Header from './components/layout/Header';
import Footer from './components/layout/Footer';
import ProtectedRoute from './components/auth/ProtectedRoute';
import AdminRoute from './components/auth/AdminRoute';
import { PlatformAccessProvider, PlatformRoute } from './components/auth/PlatformAccess';

// Route-level lazy loading keeps page-specific dependencies out of the initial bundle.
// In particular, the camera scanner's QR decoding code is loaded only when needed.
const VenueDirectory = lazy(() => import('./pages/VenueDirectory.jsx'));
const VenueLayout = lazy(() => import('./pages/VenueLayout.jsx'));
const Home = lazy(() => import('./pages/Home.jsx'));
const SlotBrowser = lazy(() => import('./pages/SlotBrowser.jsx'));
const VisitorRegistration = lazy(() => import('./pages/VisitorRegistration.jsx'));
const SchoolRegistration = lazy(() => import('./pages/SchoolRegistration.jsx'));
const BookingLookup = lazy(() => import('./pages/BookingLookup.jsx'));
const TicketView = lazy(() => import('./pages/TicketView.jsx'));
const SlotManage = lazy(() => import('./pages/SlotManage.jsx'));
const EntryExitScanner = lazy(() => import('./pages/EntryExitScanner.jsx'));
const PredictionDashboard = lazy(() => import('./pages/PredictionDashboard.jsx'));
const Login = lazy(() => import('./pages/Login.jsx'));
const StaffDashboard = lazy(() => import('./pages/StaffDashboard.jsx'));
const AnalyticsDashboard = lazy(() => import('./pages/AnalyticsDashboard.jsx'));
const PlatformDashboard = lazy(() => import('./pages/PlatformDashboard.jsx'));
const NotificationDashboard = lazy(() => import('./pages/NotificationDashboard.jsx'));

function RouteLoading() {
  return (
    <main className="page-main">
      <div
        className="container"
        role="status"
        aria-live="polite"
        style={{ textAlign: 'center', paddingTop: 'var(--space-16)' }}
      >
        Loading page…
      </div>
    </main>
  );
}

function NotFound() {
  return (
    <main className="page-main">
      <div
        className="container"
        style={{ textAlign: 'center', paddingTop: 'var(--space-16)' }}
      >
        <h1 className="page-title">404 — Page Not Found</h1>
        <p style={{ color: 'var(--color-text-muted)', marginTop: 'var(--space-4)' }}>
          The page you are looking for does not exist.
        </p>
        <a
          href="/"
          className="btn btn--primary"
          style={{ display: 'inline-flex', marginTop: 'var(--space-6)' }}
        >
          Return Home
        </a>
      </div>
    </main>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <PlatformAccessProvider>
        <div className="page-shell">
          <a className="skip-link" href="#main-content">Skip to main content</a>
          <Header />
          <PwaStatus />
          <div className="page-content" id="main-content" tabIndex={-1}>
          <Suspense fallback={<RouteLoading />}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/venues" element={<VenueDirectory />} />
              <Route path="/venues/:slug" element={<VenueLayout />}>
                <Route index element={<SlotBrowser />} />
                <Route path="register" element={<VisitorRegistration />} />
                <Route path="school-register" element={<SchoolRegistration />} />
                <Route path="my-booking" element={<BookingLookup />} />
                <Route path="ticket/:confirmationCode" element={<TicketView />} />
              </Route>
              <Route path="/slots" element={<SlotBrowser />} />
              <Route path="/slots/manage" element={<AdminRoute><SlotManage /></AdminRoute>} />
              <Route path="/register" element={<VisitorRegistration />} />
              <Route path="/school-register" element={<SchoolRegistration />} />
              <Route path="/my-booking" element={<BookingLookup />} />
              <Route path="/ticket/:confirmationCode" element={<TicketView />} />
              <Route path="/login" element={<Login />} />
              <Route path="/staff/dashboard" element={<ProtectedRoute><StaffDashboard /></ProtectedRoute>} />
              <Route path="/staff/scanner" element={<ProtectedRoute><EntryExitScanner /></ProtectedRoute>} />
              <Route path="/staff/predictions" element={<ProtectedRoute><PredictionDashboard /></ProtectedRoute>} />
              <Route path="/admin/analytics" element={<AdminRoute><AnalyticsDashboard /></AdminRoute>} />
              <Route path="/admin/notifications" element={<AdminRoute><NotificationDashboard /></AdminRoute>} />
              <Route path="/platform" element={<PlatformRoute><PlatformDashboard /></PlatformRoute>} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
          </div>
          <Footer />
        </div>
      </PlatformAccessProvider>
    </BrowserRouter>
  );
}
