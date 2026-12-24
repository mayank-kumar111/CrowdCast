'use strict';

const { Router } = require('express');
const { param, query } = require('express-validator');
const controller = require('../controllers/notificationController');
const { requireAdminAccess } = require('../middleware/auth');

const router = Router();

router.get(
  '/',
  requireAdminAccess,
  [
    query('status').optional().isString().bail().isIn(['queued', 'sent', 'failed'])
      .withMessage('status must be queued, sent, or failed.'),
    query('limit').optional().isString().bail().isInt({ min: 1, max: 100 })
      .withMessage('limit must be between 1 and 100.'),
    query('page').optional().isString().bail().isInt({ min: 1, max: 100000 })
      .withMessage('page must be between 1 and 100000.'),
    query('providerMessageId').optional().isString().bail().trim()
      .isLength({ min: 1, max: 255 })
      .withMessage('providerMessageId must contain 1 to 255 characters.'),
  ],
  controller.listNotifications
);

router.get('/stats', requireAdminAccess, controller.getNotificationStats);
router.get('/reconciliation', requireAdminAccess, controller.getReconciliation);
router.get('/reconciliation/items', requireAdminAccess, [
  query('page').optional().isString().bail().isInt({min:1,max:100000}),
  query('limit').optional().isString().bail().isInt({min:1,max:100}),
], controller.listReconciliationItems);
router.get('/health', requireAdminAccess, controller.getNotificationHealth);

router.post(
  '/:notificationId/requeue',
  requireAdminAccess,
  [
    param('notificationId').matches(/^[1-9][0-9]{0,18}$/)
      .withMessage('notificationId must be a positive PostgreSQL bigint.').bail()
      .custom((id) => BigInt(id) <= 9223372036854775807n)
      .withMessage('notificationId must be a positive PostgreSQL bigint.'),
  ],
  controller.requeueNotification
);

module.exports = router;
