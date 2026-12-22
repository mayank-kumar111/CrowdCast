import { useVenue, venuePath } from '../utils/venueContext';
import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { slotsApi, schoolGroupsApi } from '../api';
import { FormField, TextInput, Textarea } from '../components/ui/FormField';
import Button from '../components/ui/Button';
import Alert from '../components/ui/Alert';
import SlotCard from '../components/ui/SlotCard';
import { LoadingState, EmptyState, ErrorState } from '../components/ui/States';
import { todayString } from '../utils/formatters';
import { runValidations, validateEmail, validateMobile, validateRequired, validatePositiveInt, validateDate } from '../utils/validators';

const INITIAL = {
  coordinator_name: '', school_name: '',
  school_email: '', school_phone: '',
  city: '', student_count: '', staff_count: '1',
  notes: '', visit_date: todayString(),
};

export default function SchoolRegistration() {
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

  const totalVisitors =
    (parseInt(form.student_count, 10) || 0) +
    (parseInt(form.staff_count, 10) || 0);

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
    return runValidations({
      coordinator_name: () => validateRequired(form.coordinator_name, 'Coordinator name'),
      school_name: () => validateRequired(form.school_name, 'School name'),
      school_email: () => validateEmail(form.school_email),
      school_phone: () => validateMobile(form.school_phone),
      city: () => validateRequired(form.city, 'City'),
      student_count: () => validatePositiveInt(form.student_count, 'Student count'),
      staff_count: () => validatePositiveInt(form.staff_count, 'Staff/teacher count'),
      visit_date: () => validateDate(form.visit_date),
      slot: () => selectedSlot ? null : 'Please select a time slot.',
    });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (submitting || slotsLoading) return;
    setSubmitError(null);

    const errs = validate();
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      document.querySelector('.form-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await schoolGroupsApi.register({
        coordinator_name: form.coordinator_name.trim(),
        school_name: form.school_name.trim(),
        school_email: form.school_email.trim(),
        school_phone: form.school_phone.trim(),
        city: form.city.trim(),
        student_count: parseInt(form.student_count, 10),
        staff_count: parseInt(form.staff_count, 10),
        notes: form.notes.trim() || undefined,
        slot_id: selectedSlot.id,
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
          <h1 className="page-title">School Group Registration</h1>
          <p style={{ color: 'var(--color-text-muted)', marginTop: 'var(--space-2)' }}>
            Register your school for a group visit to {venueName}.
            This form is intended for teachers and coordinators organising a group trip.
          </p>
        </div>

        {submitError && (
          <Alert type="error" title="Registration could not be completed">
            {submitError}
          </Alert>
        )}

        {/* Group size summary — updates live */}
        {(form.student_count || form.staff_count) && (
          <Alert type="info">
            <strong>Total group size: {totalVisitors} person{totalVisitors !== 1 ? 's' : ''}</strong>
            {' '}({parseInt(form.student_count, 10) || 0} students + {parseInt(form.staff_count, 10) || 0} staff).
            The selected slot must have at least {totalVisitors} seat{totalVisitors !== 1 ? 's' : ''} remaining.
          </Alert>
        )}

        <form
          onSubmit={handleSubmit}
          noValidate
          aria-label="School group registration form"
          style={{ maxWidth: 'var(--form-width)', marginTop: 'var(--space-6)' }}
        >
          {/* ── Coordinator details ─── */}
          <div className="form-section">
            <p className="form-section-title">Coordinator &amp; School Details</p>

            <div className="form-row">
              <FormField label="Coordinator Name" required id="coordinator_name" error={errors.coordinator_name}>
                <TextInput
                  id="coordinator_name" name="coordinator_name" value={form.coordinator_name}
                  onChange={handleChange} error={errors.coordinator_name}
                  placeholder="Teacher or group coordinator" autoComplete="name"
                />
              </FormField>

              <FormField label="School / Institution Name" required id="school_name" error={errors.school_name}>
                <TextInput
                  id="school_name" name="school_name" value={form.school_name}
                  onChange={handleChange} error={errors.school_name}
                  placeholder="Full school name"
                />
              </FormField>
            </div>

            <div className="form-row">
              <FormField label="School Email" required id="school_email" error={errors.school_email}>
                <TextInput
                  id="school_email" name="school_email" type="email" value={form.school_email}
                  onChange={handleChange} error={errors.school_email}
                  placeholder="school@example.com" autoComplete="email"
                />
              </FormField>

              <FormField label="Contact Phone" required id="school_phone" error={errors.school_phone}
                hint="10-digit mobile number">
                <TextInput
                  id="school_phone" name="school_phone" type="tel" value={form.school_phone}
                  onChange={handleChange} error={errors.school_phone}
                  placeholder="9XXXXXXXXX" autoComplete="tel" maxLength={10}
                />
              </FormField>
            </div>

            <FormField label="City / District" required id="city" error={errors.city}>
              <TextInput
                id="city" name="city" value={form.city}
                onChange={handleChange} error={errors.city}
                placeholder="e.g. Jaipur" autoComplete="address-level2"
                style={{ maxWidth: '280px' }}
              />
            </FormField>
          </div>

          {/* ── Group size ─── */}
          <div className="form-section">
            <p className="form-section-title">Group Size</p>

            <div className="form-row">
              <FormField label="Number of Students" required id="student_count" error={errors.student_count}>
                <TextInput
                  id="student_count" name="student_count" type="number"
                  value={form.student_count} onChange={handleChange}
                  error={errors.student_count} min="1" placeholder="e.g. 45"
                />
              </FormField>

              <FormField label="Accompanying Staff / Teachers" required id="staff_count" error={errors.staff_count}
                hint="At least 1 staff member required.">
                <TextInput
                  id="staff_count" name="staff_count" type="number"
                  value={form.staff_count} onChange={handleChange}
                  error={errors.staff_count} min="1" placeholder="e.g. 3"
                />
              </FormField>
            </div>

            <FormField label="Additional Notes" id="notes">
              <Textarea
                id="notes" name="notes" value={form.notes}
                onChange={handleChange}
                placeholder="Special requirements, accessibility needs, etc."
                rows={3}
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

            <div>
              <p className="form-label" style={{ marginBottom: 'var(--space-2)' }}>
                Select a Time Slot <span className="form-label__required" aria-hidden="true">*</span>
              </p>
              <p className="form-hint" style={{ marginBottom: 'var(--space-3)' }}>
                Only slots with enough seats for your group size ({totalVisitors > 0 ? totalVisitors : '—'}) are highlighted as bookable.
              </p>

              {slotsLoading && <LoadingState text="Loading slots…" />}
              {slotsError && <ErrorState text={slotsError} />}

              {!slotsLoading && !slotsError && slots.length === 0 && (
                <EmptyState
                  icon="🗓"
                  title="No slots available"
                  text="There are no open slots for this date. Please try a different date."
                />
              )}

              {!slotsLoading && !slotsError && bookableSlots.length > 0 && (
                <div
                  role="radiogroup"
                  aria-label="Available time slots"
                  style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 'var(--space-3)' }}
                >
                  {slots.map((slot) => {
                    const remaining = slot.capacity - slot.booked_count;
                    const enoughCapacity = remaining >= totalVisitors;
                    return (
                      <SlotCard
                        key={slot.id}
                        slot={{
                          ...slot,
                          // Treat as unavailable if group is too large for remaining seats
                          status: !enoughCapacity && slot.status !== 'closed' ? 'full' : slot.status,
                        }}
                        selected={selectedSlot?.id === slot.id}
                        onSelect={() => enoughCapacity && setSelectedSlot(slot)}
                      />
                    );
                  })}
                </div>
              )}

              {errors.slot && <p className="form-error" role="alert">{errors.slot}</p>}
            </div>
          </div>

          {/* ── Actions ─── */}
          <div className="form-actions">
            <Button type="submit" variant="primary" size="lg" loading={submitting} disabled={slotsLoading}>
              {submitting ? 'Registering…' : 'Register School Group'}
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
