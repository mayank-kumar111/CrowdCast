'use strict';

jest.mock('@clerk/express', () => ({
  getAuth: jest.fn(),
  clerkMiddleware: () => (req, res, next) => next(),
}));
jest.mock('../src/services/notificationService', () => ({
  listNotifications: jest.fn().mockResolvedValue({ notifications: [], pagination: { page: 1, limit: 50, hasNext: false } }),
  getNotificationStats: jest.fn(),
  getReconciliationSummary: jest.fn().mockResolvedValue({release_clear:false}),
  listReconciliationItems: jest.fn().mockResolvedValue({items:[],pagination:{page:1,limit:50,hasNext:false}}),
  getNotificationOperationalHealth: jest.fn(),
  requeueFailedNotification: jest.fn(),
}));

const request = require('supertest');
const { getAuth } = require('@clerk/express');
const app = require('../server');
const service = require('../src/services/notificationService');

const originalSecret = process.env.CLERK_SECRET_KEY;
beforeEach(() => {
  process.env.CLERK_SECRET_KEY = 'test-only-key';
  jest.clearAllMocks();
});
afterAll(() => {
  if (originalSecret === undefined) delete process.env.CLERK_SECRET_KEY;
  else process.env.CLERK_SECRET_KEY = originalSecret;
});

const routes = [
  ['get', '/api/notifications'],
  ['get', '/api/notifications/stats'],
  ['get', '/api/notifications/reconciliation'],
  ['get', '/api/notifications/reconciliation/items'],
  ['get', '/api/notifications/health'],
  ['post', '/api/notifications/1/requeue'],
];

describe('Notification RBAC (real middleware, mocked Clerk identity)', () => {
  test.each([
    [401, { isAuthenticated: false }],
    [403, { isAuthenticated: true, userId: 'test-user', orgId: null, has: () => true }],
    [403, { isAuthenticated: true, userId: 'test-user', orgId: 'test-org', has: ({ role }) => role === 'org:member' }],
  ])('rejects all notification endpoints with %s for non-admin identity', async (status, identity) => {
    getAuth.mockReturnValue(identity);
    for (const [method, path] of routes) {
      expect((await request(app)[method](path)).status).toBe(status);
    }
    for (const fn of Object.values(service)) expect(fn).not.toHaveBeenCalled();
  });

  test('allows admin of active organization', async () => {
    getAuth.mockReturnValue({ isAuthenticated: true, userId: 'test-user', orgId: 'test-org', has: ({ role }) => role === 'org:admin' });
    expect((await request(app).get('/api/notifications')).status).toBe(200);
    expect(service.listNotifications).toHaveBeenCalledTimes(1);
    const res = await request(app).get('/api/notifications/reconciliation');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(service.getReconciliationSummary).toHaveBeenCalledTimes(1);
    const items=await request(app).get('/api/notifications/reconciliation/items?limit=1');
    expect(items.status).toBe(200);
    expect(items.headers['cache-control']).toBe('no-store');
    expect(items.body.release_clear).toBe(false);
    expect(service.listReconciliationItems).toHaveBeenCalledTimes(1);
    expect((await request(app).get('/api/notifications/reconciliation/items?limit=101')).status).toBe(422);
  });
});
