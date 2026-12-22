'use strict';

const { Router } = require('express');
const { query, param, validationResult } = require('express-validator');
const db = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');
const { getSlots, getSlot } = require('../controllers/slotController');

const router = Router();
const eligibility = `public_booking_enabled AND onboarding_suspended_at IS NULL
  AND ((slug = 'science-express' AND status = 'legacy') OR status = 'active')`;
const fields = 'slug, name, city, country_code';
const notFound = res => res.status(404).json({ success: false, message: 'Venue not found.' });

router.get('/', asyncHandler(async (_req, res) => {
  const { rows } = await db.query(`SELECT ${fields} FROM locations WHERE ${eligibility} ORDER BY name, slug`);
  res.json({ success: true, data: rows });
}));

const resolveVenue = asyncHandler(async (req, res, next) => {
  const slug = req.params.slug;
  if (slug.length > 80 || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return notFound(res);
  const { rows } = await db.query(
    `SELECT id::text AS location_id, ${fields} FROM locations WHERE slug = $1 AND ${eligibility}`, [slug]
  );
  if (!rows.length) return notFound(res);
  const { location_id, ...venue } = rows[0];
  req.publicVenue = Object.freeze({ locationId: location_id, venue: Object.freeze(venue) });
  next();
});

function validate(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ success: false, errors: errors.array() });
  next();
}

router.get('/:slug', resolveVenue, (req, res) => res.json({ success: true, data: req.publicVenue.venue }));
router.get('/:slug/slots', resolveVenue, query('date').optional().isDate({format: 'YYYY-MM-DD', strictMode: true}), validate, getSlots);
router.get('/:slug/slots/:id', resolveVenue, param('id').isInt({ min: 1, max: 2147483647 }), validate, getSlot);
// Reuse only public routes; never mount the administrative slots router.
for (const [path, routes] of [
  ['visitors', require('./visitors')], ['school-groups', require('./schoolGroups')],
  ['bookings', require('./bookings')], ['tickets', require('./tickets')],
]) {
  router.use(`/:slug/${path}`, resolveVenue, routes);
}

module.exports = router;
