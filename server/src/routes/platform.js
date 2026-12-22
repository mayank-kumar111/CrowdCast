'use strict';

const { Router } = require('express');
const { body, query, param } = require('express-validator');
const { requireClerkAuth } = require('../middleware/auth');
const { requirePlatformAdmin } = require('../middleware/platformAuth');
const controller = require('../controllers/platformLocationController');
const { asyncHandler } = require('../utils/asyncHandler');
const { getActivationReadiness } = require('../services/platformReadinessService');
const db = require('../db/pool');

const router = Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.use(requireClerkAuth, requirePlatformAdmin);

router.get('/me', controller.getPlatformIdentity);
const pagination = () => [
  query('page').optional().isString().bail().isInt({ min: 1, max: 100000 }),
  query('limit').optional().isString().bail().isInt({ min: 1, max: 100 }),
];
router.get('/summary', controller.getSummary);
router.get('/readiness', asyncHandler(async (_req, res) => {
  const data = await getActivationReadiness(db);
  res.json({ success: true, data });
}));
router.get('/audit', pagination(), controller.listAudit);
router.get('/locations', [
  ...pagination(),
  query('state').optional().isString().bail().isIn(['legacy', 'draft', 'verified', 'suspended']),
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

const locationId = () => param('id').isString().bail()
  .matches(/^[1-9][0-9]{0,18}$/).bail().custom(value => BigInt(value) <= 9223372036854775807n);
const exactBody = allowed => body().custom(value => {
  // An absent body is valid only for no-input actions.
  if (value === undefined) return allowed.length === 0;
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === allowed.length && Object.keys(value).every(key => allowed.includes(key));
});
router.post('/locations/:id/organization', [
  locationId(), exactBody(['organizationId']),
  body('organizationId').isString().bail().matches(/^org_[A-Za-z0-9_-]{1,251}$/),
], controller.verifyOrganization);
router.post('/locations/:id/suspend', [locationId(), exactBody([])], controller.suspend);
router.post('/locations/:id/resume', [locationId(), exactBody([])], controller.resume);
router.post('/locations/:id/invitation-preview', [locationId(), exactBody([])], controller.previewStaffInvitation);

// Dangerous provider operations are disabled by default and require exact
// confirmation, fixed endpoint roles and a server-side test-instance gate.
const operationId = () => param('operationId').isUUID(4);
const confirm = value => body('confirm').isString().bail().equals(value);
const invitation = () => [
  locationId(), exactBody(['email','confirm']), confirm('send-test-invitation'),
  body('email').isString().bail().trim().isLength({min:3,max:254}).bail().isEmail(),
];
router.get('/locations/:id/provider-operations', [locationId(), ...pagination()], controller.listProviderOperations);
router.post('/locations/:id/provision-organization', [locationId(), exactBody(['confirm']), confirm('create-test-organization')], controller.startProviderOperation('organization'));
router.post('/locations/:id/admin-invitation', invitation(), controller.startProviderOperation('admin_invitation'));
router.post('/locations/:id/staff-invitation', invitation(), controller.startProviderOperation('staff_invitation'));
router.post('/locations/:id/provider-operations/:operationId/reconcile', [
  locationId(), operationId(), body().custom(value => value === undefined || (value !== null && typeof value === 'object' &&
    !Array.isArray(value) && Object.keys(value).every(key=>key==='providerId'))),
  body('providerId').optional().isString().bail().matches(/^orginv_[A-Za-z0-9_-]{1,248}$/),
], controller.reconcileProviderOperation);
router.post('/locations/:id/provider-operations/:operationId/revoke', [
  locationId(), operationId(), exactBody(['confirm']), confirm('revoke-test-invitation'),
], controller.revokeProviderInvitation);

module.exports = router;
