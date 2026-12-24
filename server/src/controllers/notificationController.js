'use strict';

const { validationResult } = require('express-validator');
const notificationService = require('../services/notificationService');
const db = require('../db/pool');
const { asyncHandler } = require('../utils/asyncHandler');
const { getNotificationWorkerHealth } = require('../services/notificationWorkerHeartbeat');
const { buildNotificationAlerts } = require('../services/notificationOperationalAlerts');

const listNotifications = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ success: false, errors: errors.array() });

  const { notifications, pagination } = await notificationService.listNotifications(db, {
    status: req.query.status,
    limit: req.query.limit,
    page: req.query.page,
    providerMessageId: req.query.providerMessageId,
    locationId: req.tenant?.locationId,
  });

  res.json({ success: true, data: notifications, pagination });
});

const getNotificationStats = asyncHandler(async (req, res) => {
  const stats = await notificationService.getNotificationStats(db, req.tenant?.locationId);
  res.json({ success: true, data: stats });
});

const getReconciliation = asyncHandler(async (req, res) => {
  const data = await notificationService.getReconciliationSummary(db, req.tenant?.locationId);
  res.set('Cache-Control', 'no-store').json({ success: true, data });
});

const listReconciliationItems = asyncHandler(async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(422).json({success:false,message:'Invalid pagination.'});
  const {items,pagination} = await notificationService.listReconciliationItems(db, {
    locationId:req.tenant?.locationId, page:Number(req.query.page ?? 1), limit:Number(req.query.limit ?? 50),
  });
  res.set('Cache-Control','no-store').json({success:true,data:items,pagination,release_clear:false});
});

const getNotificationHealth = asyncHandler(async (req, res) => {
  const queue = await notificationService.getNotificationOperationalHealth(db, req.tenant?.locationId);
  // Read persisted metrics from the dedicated worker process, not this API process.
  const worker = await getNotificationWorkerHealth(db, { locationId: req.tenant?.locationId });
  const alerts = buildNotificationAlerts(queue, worker);

  res.json({
    success: true,
    data: {
      queue,
      worker,
      alerts,
      process: {
        pid: process.pid,
        environment: process.env.NODE_ENV || 'development',
      },
    },
  });
});

const requeueNotification = asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(422).json({ success: false, errors: errors.array() });

  // BIGSERIAL IDs can exceed JavaScript's safe integer range.
  const notificationId = req.params.notificationId;
  const result = await notificationService.requeueFailedNotification(db, notificationId, req.tenant?.locationId);

  if (result.notFound) {
    return res.status(404).json({
      success: false,
      message: 'Notification not found.',
    });
  }

  if (result.reviewRequired) {
    return res.status(409).json({ success: false, message: 'Delivery outcome requires provider reconciliation; requeue is blocked.' });
  }

  if (result.invalidStatus) {
    return res.status(409).json({
      success: false,
      message: `Only failed notifications can be requeued. Current status is "${result.invalidStatus}".`,
    });
  }

  res.json({
    success: true,
    message: 'Notification requeued for delivery.',
    data: result.notification,
  });
});

module.exports = {
  listNotifications,
  getNotificationStats,
  getReconciliation,
  listReconciliationItems,
  getNotificationHealth,
  requeueNotification,
};
