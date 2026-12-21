'use strict';

const { Router } = require('express');
const { body, query } = require('express-validator');
const { requireClerkAuth } = require('../middleware/auth');
const { requirePlatformAdmin } = require('../middleware/platformAuth');
const controller = require('../controllers/platformLocationController');

const router = Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.use(requireClerkAuth, requirePlatformAdmin);

router.get('/me', controller.getPlatformIdentity);
router.get('/locations', [
  query('page').optional().isString().bail().isInt({ min: 1, max: 100000 }),
  query('limit').optional().isString().bail().isInt({ min: 1, max: 100 }),
], controller.listLocations);

router.post('/locations', [
  body().custom((value) => {
    const allowed = ['slug', 'name', 'city', 'countryCode'];
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !allowed.includes(key))) {
      throw new Error('Only slug, name, city and countryCode are accepted.');
    }
    return true;
  }).bail(),
  body('slug').isString().bail().trim().isLength({ min: 1, max: 80 }).bail()
    .matches(/^[a-z0-9]+(-[a-z0-9]+)*$/).withMessage('Use a lowercase hyphen-separated slug.'),
  body('name').isString().bail().trim().isLength({ min: 1, max: 160 }),
  body('city').isString().bail().trim().isLength({ min: 1, max: 100 }),
  body('countryCode').isString().bail().matches(/^[A-Z]{2}$/)
    .withMessage('Use a two-letter uppercase country code.'),
], controller.createLocation);

module.exports = router;
