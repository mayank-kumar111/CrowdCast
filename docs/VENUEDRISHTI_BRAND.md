# VenueDrishti — brand and controlled migration plan

Selected 2026-12-28. Product name: VenueDrishti. Descriptor: AI-Powered Venue Intelligence. Tagline: Predict Crowds. Empower Venues.

## Visual identity

- Wordmark: VenueDrishti (one word, capital V and D).
- Mark: an eye-shaped outline and upward check/stroke, representing insight and verified visitor planning; the original vector is `client/public/favicon.svg`.
- Keep the existing Module 8 slate/teal design: ink #102B3B, mint #A8E4CB, white #FFFFFF. Use the existing system typography and accessible contrast. The logo is decorative beside the accessible brand link.
- Science Express remains the currently published legacy venue, not the platform brand. Do not imply active additional venues or verified production forecasting accuracy.

## Scope

Frontend shell, metadata, staff-facing product copy, new CSV export names, README and templates for newly queued notifications. Persisted notification payloads, retry keys, venue names, subjects, booking references, URLs and delivery settings remain unchanged.

## Migration boundary

The repository remains `mayank-kumar111/CrowdCast`. Keep historical docs, code paths, package IDs, DBs and migration checksums, environment keys, staging slugs, storage keys, auth organizations, provider sender identities, Render/Neon resources and live URLs intact. No redirect, domain purchase or registration, deployment, production RLS change or tenant activation is authorized.

Before a separate rename/cutover: complete phonetic and similar trademark review, MCA and social/domain checks; inventory Git remotes, CI, integrations, provider callback/allowed origins, sender DNS, monitoring and rollback; obtain approval, then schedule tested migration. The preferred domain is venuedrishti.com; no ownership is asserted.

## Verification

Run the existing frontend UI suite, lint and build, notification service Jest tests, and safe local regression. Validate desktop/mobile header, actual favicon, existing booking/staff navigation, and sample messages without real delivery. CI is required before merge. Existing hosted release gates remain in force.
