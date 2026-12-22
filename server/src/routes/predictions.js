'use strict';

const { Router } = require('express');
const { param, query } = require('express-validator');
const controller = require('../controllers/predictionController');
const { requireStaffAccess } = require('../middleware/auth');

const router = Router();

router.get(
  '/peak-periods',
  requireStaffAccess,
  [
    query('date').optional().isDate({ format: 'YYYY-MM-DD' }).withMessage('date must be YYYY-MM-DD.'),
    query('limit').optional().isInt({ min: 1, max: 20 }).withMessage('limit must be an integer between 1 and 20.'),
  ],
  controller.getPeakPeriods
);

router.get(
  '/slots/:slotId',
  requireStaffAccess,
  [param('slotId').isInt({ min: 1 }).withMessage('Slot ID must be a positive integer.')],
  controller.getSlotPrediction
);

router.post('/slots/:slotId/snapshot', requireStaffAccess,
  [param('slotId').isInt({ min: 1, max: 2147483647 })], controller.captureSnapshot);
router.get('/accuracy', requireStaffAccess, [
  query('from').isDate({ format: 'YYYY-MM-DD', strictMode: true }),
  query('to').isDate({ format: 'YYYY-MM-DD', strictMode: true }),
], controller.getAccuracy);

module.exports = router;
