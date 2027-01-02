'use strict';

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { requestLogger } = require('./src/middleware/requestLogger');
const { httpResponsePolicy, notFound } = require('./src/middleware/httpResponsePolicy');
const logger = require('./src/utils/logger');
const { clerkMiddleware } = require('@clerk/express');
const { arcjetRateLimit } = require('./src/middleware/arcjet');
const authRouter = require('./src/routes/auth');
const dashboardRouter = require('./src/routes/dashboard');
const platformRouter = require('./src/routes/platform');
const analyticsRouter = require('./src/routes/analytics');
const notificationsRouter = require('./src/routes/notifications');
const {
  shouldStartEmbeddedNotificationWorker,
  startNotificationWorker,
} = require('./src/workers/notificationWorker');

const slotsRouter = require('./src/routes/slots');
const visitorsRouter = require('./src/routes/visitors');
const schoolGroupsRouter = require('./src/routes/schoolGroups');
const bookingsRouter = require('./src/routes/bookings');
const ticketsRouter = require('./src/routes/tickets');
const visitEventsRouter = require('./src/routes/visitEvents');
const predictionsRouter = require('./src/routes/predictions');
const errorHandler = require('./src/middleware/errorHandler');
const { pool } = require('./src/db/pool');
const { closePlatformPool, db: platformDb } = require('./src/db/platformPool');
const { enabled: cloudEnabled } = require('./src/db/cloudStagingConfig');

const app = express();
const PORT = process.env.PORT || 5000;
const clerkAuthMiddleware = process.env.NODE_ENV === 'test'
  ? (req, res, next) => next()
  : cloudEnabled() ? clerkMiddleware({ authorizedParties: [process.env.CLIENT_URL] }) : clerkMiddleware();

app.disable('etag');
app.use(requestLogger);
app.use(httpResponsePolicy);
app.use(helmet());
app.use(cors({
  origin: process.env.CLIENT_URL || 'http://localhost:5173',
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Booking-Management-Token'],
  exposedHeaders: ['X-Request-Id', 'Retry-After'],
}));
app.use(express.json());

// Liveness check: confirms that the API process can respond.
// Keep health checks ahead of authentication and rate limiting so load balancers
// can probe the service without credentials or Arcjet rate-limit interference.
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'Science Express API is running.',
    timestamp: new Date().toISOString(),
  });
});

// Readiness check: confirms that the API can reach PostgreSQL.
app.get('/api/ready', async (req, res) => {
  const startedAt = process.hrtime.bigint();
  try {
    await pool.query('SELECT 1');
    if (cloudEnabled()) await platformDb.query('SELECT 1');
    logger.info('api.readiness.database_ok', {
      requestId: req.requestId || null,
      durationMs: Math.round(Number(process.hrtime.bigint() - startedAt) / 1e4) / 100,
    });

    return res.status(200).json({
      success: true,
      status: 'ready',
      checks: {
        database: 'ok',
      },
      timestamp: new Date().toISOString(),
    });
  } catch {
    logger.error('api.readiness.database_unavailable', {
      requestId: req.requestId || null,
      message: 'Database unavailable.',
      durationMs: Math.round(Number(process.hrtime.bigint() - startedAt) / 1e4) / 100,
    });

    return res.status(503).json({
      success: false,
      status: 'not_ready',
      checks: {
        database: 'unavailable',
      },
      timestamp: new Date().toISOString(),
    });
  }
});

app.use(clerkAuthMiddleware);
app.use(arcjetRateLimit);

app.use('/api/auth', authRouter);
app.use('/api/platform', platformRouter);
app.use('/api/dashboard', dashboardRouter);
app.use('/api/analytics', analyticsRouter);
app.use('/api/notifications', notificationsRouter);

app.use('/api/venues', require('./src/routes/venues'));
app.use('/api/slots', slotsRouter);
app.use('/api/visitors', visitorsRouter);
app.use('/api/school-groups', schoolGroupsRouter);
app.use('/api/bookings', bookingsRouter);
app.use('/api/tickets', ticketsRouter);
app.use('/api/visit-events', visitEventsRouter);
app.use('/api/predictions', predictionsRouter);

app.use(notFound);

app.use(errorHandler);

if (require.main === module) {
  if (process.env.CROWDCAST_STAGING_SPLIT_POOLS === '1') {
    throw new Error('Use scripts/run-staging-api.mjs for split-pool rehearsal.');
  }
  const embeddedWorkerEnabled = shouldStartEmbeddedNotificationWorker();
  const worker = embeddedWorkerEnabled ? startNotificationWorker() : null;

  if (!embeddedWorkerEnabled) {
    logger.info('api.notification_worker.disabled', {
      instruction: 'Start the dedicated worker with npm run worker.',
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    logger.info('api.server.started', {
      port: Number(PORT),
      host: '0.0.0.0',
    });
  });

  let shuttingDown = false;

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;

    logger.info('api.server.shutdown_requested', { signal });

    try {
      // Stop accepting new HTTP requests first so in-flight requests can
      // finish before the shared PostgreSQL pool is closed.
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });

      await worker?.stop();
      await closePlatformPool();
      await pool.end();

      logger.info('api.server.shutdown_completed', { signal });
      process.exit(0);
    } catch (error) {
      logger.error('api.server.shutdown_failed', {
        signal,
        message: error.message,
      });
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

module.exports = app;
