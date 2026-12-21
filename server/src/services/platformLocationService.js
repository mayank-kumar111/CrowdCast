'use strict';

async function isPlatformAdmin(db, clerkUserId) {
  const { rows } = await db.query(
    'SELECT 1 FROM platform_admins WHERE clerk_user_id = $1',
    [clerkUserId]
  );
  return rows.length > 0;
}

async function listLocations(db, { limit = 25, page = 1 } = {}) {
  const { rows } = await db.query(
    `SELECT id, slug, name, city, country_code, status, created_at
       FROM locations
      ORDER BY id ASC
      LIMIT $1 OFFSET $2`,
    [limit + 1, (page - 1) * limit]
  );
  return {
    locations: rows.slice(0, limit),
    pagination: { page, limit, hasNext: rows.length > limit && page < 100000 },
  };
}

async function createDraftLocation(db, { slug, name, city, countryCode }, actorId) {
  const { rows } = await db.query(
    `INSERT INTO locations (slug, name, city, country_code, created_by_clerk_user_id)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (slug) DO NOTHING
     RETURNING id, slug, name, city, country_code, status, created_at`,
    [slug, name, city, countryCode, actorId]
  );
  return rows[0] || null;
}

module.exports = { isPlatformAdmin, listLocations, createDraftLocation };
