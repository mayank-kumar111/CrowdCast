'use strict';

const { Router } = require('express');
const { body, param, query } = require('express-validator');
const controller = require('../controllers/visitEventController');
const { requireStaffAccess } = require('../middleware/auth');

const router = Router();

const confirmationCodeRule = () => body('confirmation_code').isString().trim().matches(/^[A-Z0-9]{6,30}$/i)
  .withMessage('Invalid ticket confirmation code.');

const eventRules = [
  confirmationCodeRule().optional(),
  body('booking_ref').isString().trim().notEmpty().withMessage('booking_ref is required.'),
  body('event_type').isIn(['entry', 'exit']).withMessage('event_type must be entry or exit.'),
  body('source').optional().isIn(['staff', 'gate', 'scanner']).withMessage('source must be staff, gate, or scanner.'),
];

router.post('/verify-ticket', requireStaffAccess, [
  confirmationCodeRule(),
  body('venue_slug').optional().isString().matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).isLength({ max: 80 }),
], controller.verifyTicket);

router.post('/',  requireStaffAccess, eventRules, controller.recordEvent);

router.get('/crowd', requireStaffAccess, [
  query('date').optional().isDate({ format: 'YYYY-MM-DD' }).withMessage('date must be YYYY-MM-DD.'),
], controller.getLiveCrowd);

router.get('/:ref', requireStaffAccess, [
  param('ref').isString().trim().notEmpty().withMessage('Booking reference is required.'),
], controller.getBookingVisitStatus);

module.exports = router;
