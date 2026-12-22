-- REVIEW ONLY: apply to an explicitly disposable PostgreSQL database first.
-- Run in a single transaction as the schema owner. Deliberately fails if
-- any group already exists; never grant these roles to a migration owner.
-- No login, password, role membership, RLS switch, or tenant activation.
CREATE ROLE crowdcast_api_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE crowdcast_worker_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE crowdcast_ml_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
CREATE ROLE crowdcast_platform_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;

GRANT USAGE ON SCHEMA public TO crowdcast_api_runtime, crowdcast_worker_runtime, crowdcast_ml_runtime, crowdcast_platform_runtime;
GRANT SELECT ON public.locations TO crowdcast_api_runtime;
GRANT SELECT, INSERT ON public.slots, public.visitors, public.school_groups, public.bookings, public.visit_events, public.notifications TO crowdcast_api_runtime;
GRANT UPDATE (booked_count, status) ON public.slots TO crowdcast_api_runtime;
-- Existing owner row locks require an UPDATE privilege on at least one column.
GRANT UPDATE (city) ON public.visitors, public.school_groups TO crowdcast_api_runtime;
GRANT UPDATE (slot_id, status, management_version) ON public.bookings TO crowdcast_api_runtime;
GRANT UPDATE (status, attempts, last_error, provider_message_id, sent_at) ON public.notifications TO crowdcast_api_runtime;
GRANT USAGE ON SEQUENCE public.slots_id_seq, public.visitors_id_seq, public.school_groups_id_seq, public.bookings_id_seq, public.visit_events_id_seq, public.notifications_id_seq TO crowdcast_api_runtime;
GRANT SELECT ON public.notification_worker_heartbeat TO crowdcast_api_runtime;

GRANT SELECT (id, slug, status) ON public.locations TO crowdcast_worker_runtime;
GRANT SELECT (id, location_id, booking_ref, management_version, status, slot_id) ON public.bookings TO crowdcast_worker_runtime;
GRANT SELECT (id, location_id, date, end_time) ON public.slots TO crowdcast_worker_runtime;
GRANT SELECT ON public.notifications TO crowdcast_worker_runtime;
GRANT UPDATE (delivery_claim_token, delivery_claimed_at, delivery_review_required, attempts, last_error, status, provider_message_id, sent_at) ON public.notifications TO crowdcast_worker_runtime;
GRANT SELECT, INSERT, UPDATE ON public.notification_worker_heartbeat TO crowdcast_worker_runtime;

GRANT SELECT (id, slug, status) ON public.locations TO crowdcast_ml_runtime;
GRANT SELECT (id, location_id, date, start_time, end_time, capacity, status) ON public.slots TO crowdcast_ml_runtime;
GRANT SELECT (id, location_id, slot_id, status, visitor_count) ON public.bookings TO crowdcast_ml_runtime;
GRANT SELECT (location_id, booking_id, event_type, visitor_count) ON public.visit_events TO crowdcast_ml_runtime;

GRANT SELECT ON public.platform_admins, public.locations, public.platform_audit_events, public.platform_provider_operations TO crowdcast_platform_runtime;
-- FOR KEY SHARE requires UPDATE privilege on at least one column.
-- Use an innocuous column rather than the allowlisted identity.
-- Existing platform_admins has only clerk_user_id/granted_at; do not grant
-- identity modification. The table-level policy remains an operator gate.
GRANT UPDATE (granted_at) ON public.platform_admins TO crowdcast_platform_runtime;
GRANT INSERT (slug, name, city, country_code, created_by_clerk_user_id),
      UPDATE (organization_candidate_id, organization_verified_at, onboarding_suspended_at)
      ON public.locations TO crowdcast_platform_runtime;
GRANT INSERT ON public.platform_audit_events TO crowdcast_platform_runtime;
GRANT INSERT, UPDATE ON public.platform_provider_operations TO crowdcast_platform_runtime;
GRANT USAGE ON SEQUENCE public.locations_id_seq, public.platform_audit_events_id_seq TO crowdcast_platform_runtime;

-- Module 7E.4: capture/read only; no mutation of historical forecasts.
GRANT SELECT, INSERT ON public.forecast_snapshots TO crowdcast_api_runtime;
