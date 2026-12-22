'use strict';

jest.mock('../src/db/pool', () => ({
  getClient: jest.fn(),
}));

jest.mock('../src/services/slotService', () => ({
  refreshSlotStatus: jest.fn(),
}));

jest.mock('../src/services/notificationService', () => ({
  queueBookingNotification: jest.fn(),
}));

const db = require('../src/db/pool');
const bookingService = require('../src/services/bookingService');

function makeClient({ managementVersion = 2 } = {}) {
  return {
    query: jest.fn(async (sql) => {
      if (sql.startsWith('SELECT id::text AS id FROM locations')) return {rows:[{id:'1'}]};
      if (sql.startsWith('SELECT set_config')) return {rows:[]};
      if (sql === 'BEGIN' || sql === 'ROLLBACK' || sql === 'COMMIT') return { rows: [] };
      if (String(sql).includes('SELECT id, slot_id, visitor_count, status, management_version')) {
        return {
          rows: [{
            id: 42,
            slot_id: 10,
            visitor_count: 2,
            status: 'confirmed',
            management_version: managementVersion,
          }],
        };
      }
      throw new Error('Unexpected query in stale-version test: ' + sql);
    }),
    release: jest.fn(),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Booking mutation checks the management version under lock', () => {
  test('cancellation rejects a token that became stale after middleware validation', async () => {
    const client = makeClient({ managementVersion: 2 });
    db.getClient.mockResolvedValue(client);

    await expect(bookingService.cancelBooking('SE-261017-A1B2', 1))
      .rejects.toMatchObject({ statusCode: 403 });

    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes('UPDATE bookings SET status = \'cancelled\''))).toBe(false);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('rescheduling rejects a token that became stale after middleware validation', async () => {
    const client = makeClient({ managementVersion: 2 });
    db.getClient.mockResolvedValue(client);

    await expect(bookingService.rescheduleBooking('SE-261017-A1B2', 11, 1))
      .rejects.toMatchObject({ statusCode: 403 });

    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.query.mock.calls.some(([sql]) => String(sql).includes("SET slot_id = $1, status = 'rescheduled'"))).toBe(false);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('mutation fails closed when no verified version is supplied', async () => {
    const client = makeClient({ managementVersion: 1 });
    db.getClient.mockResolvedValue(client);

    await expect(bookingService.cancelBooking('SE-261017-A1B2'))
      .rejects.toMatchObject({ statusCode: 403 });
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
  });
});
