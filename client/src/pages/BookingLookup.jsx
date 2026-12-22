import { useVenue, venuePath } from '../utils/venueContext';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { bookingsApi, slotsApi } from '../api';
import { LoadingState, EmptyState } from '../components/ui/States';
import Alert from '../components/ui/Alert';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import Modal from '../components/ui/Modal';
import SlotCard from '../components/ui/SlotCard';
import { FormField, TextInput } from '../components/ui/FormField';
import { formatDate, formatSlotTime, bookingTypeLabel, todayString } from '../utils/formatters';
import { Link } from 'react-router-dom';

export default function BookingLookup() {
  const { slug } = useVenue();
  const [ref, setRef] = useState('');
  const [booking, setBooking] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [actionMsg, setActionMsg] = useState(null);
  const [managementToken, setManagementToken] = useState(null);
  const [managementTokenRef, setManagementTokenRef] = useState(null);

  // Cancel modal
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  // Reschedule modal
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [newDate, setNewDate] = useState(todayString());
  const slotRequest = useRef(null);
  useEffect(() => () => slotRequest.current?.abort(), []);
  const [newSlots, setNewSlots] = useState([]);
  const [newSlotsLoading, setNewSlotsLoading] = useState(false);
  const [newSelectedSlot, setNewSelectedSlot] = useState(null);
  const [rescheduling, setRescheduling] = useState(false);

  const lookupBooking = useCallback(async (bookingRef, token) => {
    setLoading(true);
    setError(null);
    setBooking(null);
    setActionMsg(null);

    try {
      if (!token) {
        setManagementToken(null);
        setManagementTokenRef(null);
        await bookingsApi.requestManagementLink(bookingRef, slug);
        setActionMsg({
          type: 'success',
          text: 'If a matching booking exists, a secure management link will be sent to its registered email address. Check your inbox and spam folder.',
        });
        return;
      }

      const res = await bookingsApi.get(bookingRef, token, slug);
      setManagementToken(token);
      setManagementTokenRef(bookingRef.toUpperCase());
      setBooking(res.data);
    } catch (err) {
      setError(err.message);
      if (err.status === 401 || err.status === 403) {
        setManagementToken(null);
        setManagementTokenRef(null);
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);
  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    if (!fragment) return;

    const params = new URLSearchParams(fragment);
    const linkToken = params.get('managementToken');
    const linkRef = params.get('bookingRef');

    // Remove bearer credentials from address bar/history before any network call.
    window.history.replaceState(null, '', window.location.pathname + window.location.search);

    if (linkToken && linkRef) {
      setRef(linkRef);
      setManagementToken(linkToken);
      void lookupBooking(linkRef, linkToken);
    }
  }, [lookupBooking]);

  async function handleLookup(e) {
    e.preventDefault();
    const bookingRef = ref.trim().toUpperCase();
    if (!bookingRef) return;
    const usableToken = managementTokenRef === bookingRef ? managementToken : null;
    await lookupBooking(bookingRef, usableToken);
  }
  async function handleCancel() {
    setCancelling(true);
    try {
      await bookingsApi.cancel(booking.booking_ref, managementToken, slug);
      setBooking((prev) => ({ ...prev, status: 'cancelled' }));
      setManagementToken(null);
      setManagementTokenRef(null);
      setActionMsg({ type: 'success', text: 'Your booking has been cancelled.' });
    } catch (err) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setCancelling(false);
      setShowCancelModal(false);
    }
  }

  async function loadNewSlots(date) {
    slotRequest.current?.abort();
    const controller = new AbortController();
    slotRequest.current = controller;
    setNewSlots([]);
    setNewSlotsLoading(true);
    setNewSelectedSlot(null);
    try {
      const res = await slotsApi.list(date, slug, controller.signal);
      if (!controller.signal.aborted) setNewSlots(res.data);
    } catch (err) {
      if (!controller.signal.aborted) setActionMsg({type: 'error', text: err.message});
    } finally {
      if (!controller.signal.aborted) setNewSlotsLoading(false);
    }
  }

  function openReschedule() {
    setShowRescheduleModal(true);
    setNewDate(todayString());
    loadNewSlots(todayString());
  }

  async function handleReschedule() {
    if (!newSelectedSlot || newSlotsLoading || rescheduling) return;
    setRescheduling(true);
    try {
      const res = await bookingsApi.reschedule(booking.booking_ref, newSelectedSlot.id, managementToken, slug);
      setBooking((prev) => ({
        ...prev,
        slot_id: res.data.slot_id,
        slot_date: newSelectedSlot.date,
        slot_start_time: newSelectedSlot.start_time,
        slot_end_time: newSelectedSlot.end_time,
        status: 'rescheduled',
      }));
      setManagementToken(null);
      setManagementTokenRef(null);
      setActionMsg({ type: 'success', text: 'Your booking has been rescheduled. Check the registered email for a fresh secure management link; it may take a few moments.' });
    } catch (err) {
      setActionMsg({ type: 'error', text: err.message });
    } finally {
      setRescheduling(false);
      setShowRescheduleModal(false);
    }
  }

  const canModify = booking && managementToken && managementTokenRef === booking.booking_ref && !['cancelled', 'completed'].includes(booking.status);

  return (
    <main className="page-main">
      <div className="container">
        <div className="page-header-section">
          <h1 className="page-title">Find My Booking</h1>
          <p style={{ color: 'var(--color-text-muted)', marginTop: 'var(--space-2)' }}>
            Open the secure management link in your confirmation email, or enter your booking reference to request a new link.
          </p>
        </div>

        {/* ── Lookup form ─── */}
        <form onSubmit={handleLookup} noValidate style={{ maxWidth: '420px', marginBottom: 'var(--space-8)' }}>
          <FormField label="Booking Reference" id="booking-ref"
            hint="Format: SE-YYMMDD-XXXX — we will email a secure link if the booking exists.">
            <div style={{ display: 'flex', gap: 'var(--space-3)' }}>
              <TextInput
                id="booking-ref"
                value={ref}
                onChange={(e) => setRef(e.target.value.toUpperCase())}
                placeholder="SE-250825-A3F7"
                style={{ fontFamily: 'monospace', textTransform: 'uppercase', flex: 1 }}
                maxLength={16}
                autoComplete="off"
              />
              <Button type="submit" variant="primary" loading={loading}>
                Find
              </Button>
            </div>
          </FormField>
        </form>

        {/* ── States ─── */}
        {loading && <LoadingState text="Looking up your booking…" />}
        {error && <Alert type="error">{error}</Alert>}
        {actionMsg && <Alert type={actionMsg.type}>{actionMsg.text}</Alert>}

        {/* ── Booking result ─── */}
        {booking && !loading && (
          <div style={{ maxWidth: '600px' }}>
            <div style={{
              border: '1px solid var(--color-border)',
              borderRadius: 'var(--radius-md)',
              overflow: 'hidden',
            }}>
              {/* Card header */}
              <div style={{
                padding: 'var(--space-5) var(--space-6)',
                background: 'var(--color-primary-faint)',
                borderBottom: '1px solid var(--color-border)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}>
                <div>
                  <p style={{ fontSize: 'var(--text-xs)', color: 'var(--color-text-muted)', marginBottom: 4 }}>Booking Reference</p>
                  <p style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 'var(--text-lg)', color: 'var(--color-text)' }}>
                    {booking.booking_ref}
                  </p>
                </div>
                <Badge status={booking.status} label={booking.status.charAt(0).toUpperCase() + booking.status.slice(1)} />
              </div>

              {/* Details */}
              <div style={{ padding: 'var(--space-6)', background: 'var(--color-surface)' }}>
                <div className="info-row">
                  <span className="info-row__label">Visitor / Group</span>
                  <span className="info-row__value">
                    {booking.visitor_name || booking.school_coordinator}
                    {booking.school_name && ` — ${booking.school_name}`}
                  </span>
                </div>
                <div className="info-row">
                  <span className="info-row__label">Booking Type</span>
                  <span className="info-row__value">
                    <Badge status={booking.booking_type} label={bookingTypeLabel(booking.booking_type)} />
                  </span>
                </div>
                <div className="info-row">
                  <span className="info-row__label">Visit Date</span>
                  <span className="info-row__value">{formatDate(booking.slot_date)}</span>
                </div>
                <div className="info-row">
                  <span className="info-row__label">Time Slot</span>
                  <span className="info-row__value">{formatSlotTime(booking.slot_start_time, booking.slot_end_time)}</span>
                </div>
                <div className="info-row">
                  <span className="info-row__label">Visitors</span>
                  <span className="info-row__value">{booking.visitor_count} person{booking.visitor_count !== 1 ? 's' : ''}</span>
                </div>
              </div>

              {/* Actions */}
              <div style={{
                padding: 'var(--space-4) var(--space-6)',
                borderTop: '1px solid var(--color-border)',
                background: 'var(--color-bg)',
                display: 'flex',
                gap: 'var(--space-3)',
                flexWrap: 'wrap',
              }}>
                <Link
                  to={venuePath(slug, `/ticket/${booking.confirmation_code}`)}
                  className="btn btn--primary btn--sm"
                >
                  View Ticket
                </Link>

                {canModify && (
                  <>
                    <Button variant="secondary" size="sm" onClick={openReschedule}>
                      Reschedule
                    </Button>
                    <Button variant="danger" size="sm" onClick={() => setShowCancelModal(true)}>
                      Cancel Booking
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* No result yet */}
        {!booking && !loading && !error && (
          <EmptyState
            icon="🔍"
            title="No booking found yet"
            text="Open the latest secure management link from your booking email, or enter a reference above to request one."
          />
        )}
      </div>

      {/* ── Cancel confirmation modal ─── */}
      <Modal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        title="Cancel Booking"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowCancelModal(false)}>Keep Booking</Button>
            <Button variant="danger" loading={cancelling} onClick={handleCancel}>
              Yes, Cancel
            </Button>
          </>
        }
      >
        <p>Are you sure you want to cancel your booking <strong>{booking?.booking_ref}</strong>?</p>
        <p style={{ marginTop: 'var(--space-3)', fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)' }}>
          This will release your reserved seats back to the slot. This action cannot be undone.
        </p>
      </Modal>

      {/* ── Reschedule modal ─── */}
      <Modal
        isOpen={showRescheduleModal}
        onClose={() => setShowRescheduleModal(false)}
        title="Reschedule Booking"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowRescheduleModal(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={rescheduling}
              disabled={!newSelectedSlot}
              onClick={handleReschedule}
            >
              Confirm Reschedule
            </Button>
          </>
        }
      >
        <p style={{ marginBottom: 'var(--space-4)', fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)' }}>
          Select a new date and time slot for your visit.
        </p>

        <FormField label="New Visit Date" id="new-date">
          <TextInput
            id="new-date" type="date" value={newDate} min={todayString()}
            onChange={(e) => { setNewDate(e.target.value); loadNewSlots(e.target.value); }}
          />
        </FormField>

        <div style={{ marginTop: 'var(--space-4)' }}>
          {newSlotsLoading && <LoadingState text="Loading slots…" />}
          {!newSlotsLoading && newSlots.length === 0 && (
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--color-text-muted)' }}>No available slots for this date.</p>
          )}
          {!newSlotsLoading && newSlots.map((slot) => (
            <div key={slot.id} style={{ marginBottom: 'var(--space-2)' }}>
              <SlotCard
                slot={slot}
                selected={newSelectedSlot?.id === slot.id}
                onSelect={setNewSelectedSlot}
              />
            </div>
          ))}
        </div>
      </Modal>
    </main>
  );
}
