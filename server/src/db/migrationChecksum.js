'use strict';

const { createHash } = require('node:crypto');

function migrationChecksum(sql) {
  return createHash('sha256').update(sql, 'utf8').digest('hex');
}

// Preserve historic raw hashes. Only accept the alternate representation of
// a uniformly LF or uniformly CRLF file, not arbitrary whitespace edits.
function matchesMigrationChecksum(sql, stored) {
  if (typeof stored !== 'string' || !/^[0-9a-f]{64}$/.test(stored)) return false;
  if (migrationChecksum(sql) === stored) return true;
  if (/\r(?!\n)/.test(sql)) return false;
  if (sql.includes('\r\n')) {
    if (/(?<!\r)\n/.test(sql)) return false;
    return migrationChecksum(sql.replace(/\r\n/g, '\n')) === stored;
  }
  return migrationChecksum(sql.replace(/\n/g, '\r\n')) === stored;
}

module.exports = { migrationChecksum, matchesMigrationChecksum };
