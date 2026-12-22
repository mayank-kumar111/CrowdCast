'use strict';

jest.mock('../src/db/pool', () => ({ query: jest.fn() }));

const { refreshSlotStatus } = require('../src/services/slotService');

describe('closed-slot status preservation', () => {
  test('does not reopen an administratively closed slot during occupancy refresh', async () => {
    const client = {
      query: jest.fn().mockResolvedValueOnce({
        rows: [{ booked_count: 0, capacity: 20, status: 'closed' }],
      }),
    };

    await refreshSlotStatus(client, 77);

    expect(client.query).toHaveBeenCalledTimes(1);
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE id = $1 AND location_id = CASE WHEN COALESCE($2::bigint'),
      [77, null],
    );
  });

  test('recalculates status for slots that are not explicitly closed', async () => {
    const client = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ booked_count: 8, capacity: 10, status: 'almost_full' }] })
        .mockResolvedValueOnce({ rows: [] }),
    };

    await refreshSlotStatus(client, 78);

    expect(client.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('WHERE id = $2 AND location_id = CASE WHEN COALESCE($3::bigint'),
      ['almost_full', 78, null],
    );
  });
});
