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
    query('status').optional().isIn(['queued', 'sent', 'failed'])
      .withMessage('status must be queued, sent, or failed.'),
    query('limit').optional().isInt({ min: 1, max: 100 })
      .withMessage('limit must be between 1 and 100.'),
  ],
  controller.listNotifications
);

router.get('/stats', requireAdminAccess, controller.getNotificationStats);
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
