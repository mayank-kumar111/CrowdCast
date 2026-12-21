'use strict';

jest.mock('../src/middleware/auth', () => ({
  requireStaffAccess: (req, res, next) => next(),
  requireAdminAccess: (req, res, next) => next(),
  requireClerkAuth: (req, res, next) => next(),
}));

jest.mock('../src/services/notificationService', () => ({
  listNotifications: jest.fn(),
  getNotificationStats: jest.fn(),
  getNotificationOperationalHealth: jest.fn(),
  requeueFailedNotification: jest.fn(),
}));

jest.mock('../src/services/notificationWorkerHeartbeat', () => ({
  getNotificationWorkerHealth: jest.fn(),
  persistNotificationWorkerMetrics: jest.fn(),
}));

jest.mock('../src/services/notificationOperationalAlerts', () => ({
  buildNotificationAlerts: jest.fn().mockReturnValue([]),
}));

const request = require('supertest');
const app = require('../server');
const notificationService = require('../src/services/notificationService');
const workerHeartbeat = require('../src/services/notificationWorkerHeartbeat');
const operationalAlerts = require('../src/services/notificationOperationalAlerts');

describe('Notifications API', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    workerHeartbeat.getNotificationWorkerHealth.mockResolvedValue({
      workerName: 'notification',
      status: 'running',
      reportedStatus: 'running',
      stale: false,
      heartbeatAt: '2026-10-09T10:00:10.000Z',
      heartbeatAgeMs: 1000,
      staleAfterMs: 120000,
      startedAt: '2026-10-09T10:00:00.000Z',
      stoppedAt: null,
      lastRunAt: '2026-10-09T10:00:10.000Z',
      lastRunStatus: 'success',
      lastRunDurationMs: 210,
      lastRunProcessed: 2,
      lastRunSummary: { sent: 2 },
      consecutiveFailures: 0,
      totalRuns: 4,
      totalProcessed: 8,
      totalSent: 8,
      totalQueued: 0,
      totalFailed: 0,
      totalSkipped: 0,
      processId: 1234,
      intervalMs: 15000,
    });
  });

  test('lists queued notifications', async () => {
    notificationService.listNotifications.mockResolvedValue({
      notifications: [{ id: 1, booking_ref: 'SE-261006-ABCD', event_type: 'booking_confirmed', status: 'queued' }],
      pagination: { page: 1, limit: 20, hasNext: false },
    });

    const res = await request(app).get('/api/notifications?status=queued&limit=20');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
    expect(notificationService.listNotifications).toHaveBeenCalledWith(expect.anything(), {
      status: 'queued',
      limit: '20',
      page: undefined,
      providerMessageId: undefined, locationId: undefined,
    });
  });

  test('returns additive pagination metadata and forwards provider filter', async () => {
    notificationService.listNotifications.mockResolvedValue({
      notifications: [{ id: '1', provider_message_id: 'resend-test' }],
      pagination: { page: 2, limit: 10, hasNext: true },
    });
    const res = await request(app).get('/api/notifications?status=sent&page=2&limit=10&providerMessageId=resend-test');
    expect(res.status).toBe(200);
    expect(res.body.pagination).toEqual({ page: 2, limit: 10, hasNext: true });
    expect(res.body.data).toEqual([{ id: '1', provider_message_id: 'resend-test' }]);
    expect(notificationService.listNotifications).toHaveBeenCalledWith(expect.anything(), {
      status: 'sent', page: '2', limit: '10', providerMessageId: 'resend-test', locationId: undefined,
    });
  });

  test.each([
    'page=0', 'page=1.5', 'page=100001', 'page=1&page=2',
    'limit=1&limit=2', 'status=queued&status=sent', 'providerMessageId=',
    'providerMessageId=a&providerMessageId=b', 'providerMessageId=' + 'x'.repeat(256),
  ])('rejects malformed list query %s', async (query) => {
    const res = await request(app).get('/api/notifications?' + query);
    expect(res.status).toBe(422);
    expect(notificationService.listNotifications).not.toHaveBeenCalled();
  });

  test('returns notification stats', async () => {
    notificationService.getNotificationStats.mockResolvedValue({
      total: 5, queued: 2, sent: 2, failed: 1,
    });

    const res = await request(app).get('/api/notifications/stats');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.failed).toBe(1);
  });

  test('returns notification operational health', async () => {
    notificationService.getNotificationOperationalHealth.mockResolvedValue({
      total: 10,
      queued: 1,
      sent: 8,
      failed: 1,
      oldest_queued_at: '2026-10-09T09:59:00.000Z',
      latest_sent_at: '2026-10-09T10:00:10.000Z',
      latest_updated_at: '2026-10-09T10:00:10.000Z',
    });

    const res = await request(app).get('/api/notifications/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.queue.queued).toBe(1);
    expect(res.body.data.worker.lastRunStatus).toBe('success');
    expect(res.body.data.process.pid).toBe(process.pid);
    expect(notificationService.getNotificationOperationalHealth).toHaveBeenCalledWith(expect.anything(), undefined);
    expect(workerHeartbeat.getNotificationWorkerHealth).toHaveBeenCalledTimes(1);
    expect(res.body.data.alerts).toEqual([]);
    expect(operationalAlerts.buildNotificationAlerts).toHaveBeenCalledWith(
      expect.objectContaining({ queued: 1 }),
      expect.objectContaining({ status: 'running', stale: false })
    );
  });

  test('requeues a failed notification', async () => {
    notificationService.requeueFailedNotification.mockResolvedValue({
      notification: {
        id: 17,
        status: 'queued',
        attempts: 0,
        event_type: 'booking_confirmed',
      },
    });

    const res = await request(app).post('/api/notifications/17/requeue');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('queued');
    expect(res.body.data.attempts).toBe(0);
    expect(notificationService.requeueFailedNotification).toHaveBeenCalledWith(
      expect.anything(),
      '17', undefined
    );
  });

  test('returns 404 when requeue target does not exist', async () => {
    notificationService.requeueFailedNotification.mockResolvedValue({ notFound: true });

    const res = await request(app).post('/api/notifications/999999/requeue');

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(notificationService.requeueFailedNotification).toHaveBeenCalledWith(
      expect.anything(),
      '999999', undefined
    );
  });

  test('rejects requeueing a notification that is not failed', async () => {
    notificationService.requeueFailedNotification.mockResolvedValue({
      invalidStatus: 'sent',
    });

    const res = await request(app).post('/api/notifications/18/requeue');

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain('Only failed notifications can be requeued');
  });

  test('rejects an invalid requeue notification id', async () => {
    const res = await request(app).post('/api/notifications/not-a-number/requeue');

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(notificationService.requeueFailedNotification).not.toHaveBeenCalled();
  });

  test('preserves a notification ID beyond the JavaScript safe integer limit', async () => {
    notificationService.requeueFailedNotification.mockResolvedValue({ notification: { id: '9007199254740993', status: 'queued' } });
    const res = await request(app).post('/api/notifications/9007199254740993/requeue');
    expect(res.status).toBe(200);
    expect(notificationService.requeueFailedNotification).toHaveBeenCalledWith(expect.anything(), '9007199254740993', undefined);
  });

  test.each(['0', '-1', '1.5', '9223372036854775808'])('rejects out-of-range or malformed bigint %s', async (id) => {
    const res = await request(app).post('/api/notifications/' + id + '/requeue');
    expect(res.status).toBe(422);
    expect(notificationService.requeueFailedNotification).not.toHaveBeenCalled();
  });

  test('rejects invalid filters', async () => {
    const res = await request(app).get('/api/notifications?status=unknown&limit=999');

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(notificationService.listNotifications).not.toHaveBeenCalled();
  });
});
