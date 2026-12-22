import { useVenue, venuePath } from '../utils/venueContext';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { slotsApi, visitorsApi } from '../api';
import { FormField, TextInput, SelectInput } from '../components/ui/FormField';
import Button from '../components/ui/Button';
import Alert from '../components/ui/Alert';
import SlotCard from '../components/ui/SlotCard';
import { LoadingState, EmptyState, ErrorState } from '../components/ui/States';
import { todayString } from '../utils/formatters';
import { runValidations, validateEmail, validateMobile, validateRequired, validatePositiveInt, validateDate } from '../utils/validators';

const INITIAL = {
  full_name: '', email: '', mobile: '',
  age_group: 'adult', city: '',
  visitor_count: '1', visit_date: todayString(),
};

export default function VisitorRegistration() {
  const { slug, name: venueName } = useVenue();
  const navigate = useNavigate();

  const [form, setForm] = useState(INITIAL);
  const [errors, setErrors] = useState({});
  const [slots, setSlots] = useState([]);
  const [selectedSlot, setSelectedSlot] = useState(null);
  const [slotsLoading, setSlotsLoading] = useState(true);
  const [slotsError, setSlotsError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);

  // Load slots when visit_date changes
  useEffect(() => {
    const controller = new AbortController();
    if (form.visit_date) {
      slotsApi.list(form.visit_date, slug, controller.signal)
        .then(res => { if (!controller.signal.aborted) setSlots(res.data); })
        .catch(err => { if (!controller.signal.aborted) setSlotsError(err.message); })
        .finally(() => { if (!controller.signal.aborted) setSlotsLoading(false); });
    }
    return () => controller.abort();
  }, [form.visit_date, slug]);

  function handleChange(e) {
    const { name, value } = e.target;
    if (name === 'visit_date') { setSlots([]); setSelectedSlot(null); setSlotsError(null); setSlotsLoading(Boolean(value)); }
    setForm((prev) => ({ ...prev, [name]: value }));
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: null }));
  }

  function validate() {
    const errs = runValidations({
      full_name: () => validateRequired(form.full_name, 'Full name'),
      email: () => validateEmail(form.email),
      mobile: () => validateMobile(form.mobile),
      city: () => validateRequired(form.city, 'City'),
      visitor_count: () => validatePositiveInt(form.visitor_count, 'Visitor count', 50),
      visit_date: () => validateDate(form.visit_date),
      slot: () => selectedSlot ? null : 'Please select a time slot.',
    });
    return errs;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting || slotsLoading) return;
    setSubmitError(null);

    const errs = validate();
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      // Scroll to first error
      document.querySelector('.form-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await visitorsApi.register({
        full_name: form.full_name.trim(),
        email: form.email.trim(),
        mobile: form.mobile.trim(),
        age_group: form.age_group,
        city: form.city.trim(),
        slot_id: selectedSlot.id,
        visitor_count: parseInt(form.visitor_count, 10),
      }, slug);

      navigate(venuePath(slug, `/ticket/${res.data.booking.confirmation_code}`));
    } catch (err) {
      setSubmitError(err.message);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  }

  const bookableSlots = slots.filter(s => s.status === 'available' || s.status === 'almost_full');

  return (
    <main className="page-main">
      <div className="container">
        <div className="page-header-section">
          <h1 className="page-title">Individual Visitor Registration</h1>
          <p style={{ color: 'var(--color-text-muted)', marginTop: 'var(--space-2)' }}>
            Register to visit {venueName}. All fields marked <span aria-hidden="true" style={{ color: 'var(--color-error)' }}>*</span> are required.
          </p>
        </div>

        {submitError && (
          <Alert type="error" title="Booking could not be completed">
            {submitError}
          </Alert>
        )}

        <form
          onSubmit={handleSubmit}
          noValidate
          aria-label="Visitor registration form"
          style={{ maxWidth: 'var(--form-width)', marginTop: 'var(--space-6)' }}
        >
          {/* ── Personal details ─── */}
          <div className="form-section">
            <p className="form-section-title">Personal Details</p>

            <FormField label="Full Name" required id="full_name" error={errors.full_name}>
              <TextInput
                id="full_name" name="full_name" value={form.full_name}
                onChange={handleChange} error={errors.full_name}
                placeholder="As per your ID" autoComplete="name"
              />
            </FormField>

            <div className="form-row">
              <FormField label="Email Address" required id="email" error={errors.email}>
                <TextInput
                  id="email" name="email" type="email" value={form.email}
                  onChange={handleChange} error={errors.email}
                  placeholder="you@example.com" autoComplete="email"
                />
              </FormField>

              <FormField label="Mobile Number" required id="mobile" error={errors.mobile}
                hint="10-digit Indian mobile number">
                <TextInput
                  id="mobile" name="mobile" type="tel" value={form.mobile}
                  onChange={handleChange} error={errors.mobile}
                  placeholder="9XXXXXXXXX" autoComplete="tel" maxLength={10}
                />
              </FormField>
            </div>

            <div className="form-row">
              <FormField label="Age Group" id="age_group">
                <SelectInput id="age_group" name="age_group" value={form.age_group} onChange={handleChange}>
                  <option value="child">Child (under 12)</option>
                  <option value="adult">Adult</option>
                  <option value="senior">Senior (60+)</option>
                </SelectInput>
              </FormField>

              <FormField label="City / Town" required id="city" error={errors.city}>
                <TextInput
                  id="city" name="city" value={form.city}
                  onChange={handleChange} error={errors.city}
                  placeholder="e.g. Jaipur" autoComplete="address-level2"
                />
              </FormField>
            </div>

            <FormField label="Number of Visitors" required id="visitor_count" error={errors.visitor_count}
              hint="Include yourself. Maximum 50 per booking.">
              <TextInput
                id="visitor_count" name="visitor_count" type="number"
                value={form.visitor_count} onChange={handleChange}
                error={errors.visitor_count} min="1" max="50"
                style={{ maxWidth: '160px' }}
              />
            </FormField>
          </div>

          {/* ── Visit date & slot ─── */}
          <div className="form-section">
            <p className="form-section-title">Visit Date &amp; Time Slot</p>

            <FormField label="Preferred Visit Date" required id="visit_date" error={errors.visit_date}>
              <TextInput
                id="visit_date" name="visit_date" type="date"
                value={form.visit_date} onChange={handleChange}
                error={errors.visit_date} min={todayString()}
                style={{ maxWidth: '220px' }}
              />
            </FormField>

            {/* Slot selection */}
            <div>
              <p className="form-label" style={{ marginBottom: 'var(--space-2)' }}>
                Select a Time Slot <span className="form-label__required" aria-hidden="true">*</span>
              </p>

              {slotsLoading && <LoadingState text="Loading available slots…" />}
              {slotsError && <ErrorState text={slotsError} />}

              {!slotsLoading && !slotsError && slots.length === 0 && (
                <EmptyState
                  icon="🗓"
                  title="No slots available"
                  text="There are no open slots for this date. Please try a different date."
                />
              )}

              {!slotsLoading && !slotsError && slots.length > 0 && bookableSlots.length === 0 && (
                <Alert type="warning" title="All slots are full">
                  All slots for this date are full or closed. Please select a different date.
                </Alert>
              )}

              {!slotsLoading && !slotsError && bookableSlots.length > 0 && (
                <div
                  role="radiogroup"
                  aria-label="Available time slots"
                  style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 'var(--space-3)' }}
                >
                  {slots.map((slot) => (
                    <SlotCard
                      key={slot.id}
                      slot={slot}
                      selected={selectedSlot?.id === slot.id}
                      onSelect={setSelectedSlot}
                    />
                  ))}
                </div>
              )}

              {errors.slot && <p className="form-error" role="alert">{errors.slot}</p>}
            </div>
          </div>

          {/* ── Actions ─── */}
          <div className="form-actions">
            <Button type="submit" variant="primary" size="lg" loading={submitting} disabled={slotsLoading}>
              {submitting ? 'Booking…' : 'Confirm Booking'}
            </Button>
            <Button type="button" variant="secondary" onClick={() => navigate(venuePath(slug))}>
              Cancel
            </Button>
          </div>
        </form>
      </div>
    </main>
  );
}
