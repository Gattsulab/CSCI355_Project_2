// ============================================================================
// db/pool.js — shared PostgreSQL connection pool
//
// Every query in this app (in routes/auth.js, routes/plans.js, db/init.js)
// goes through this single pool instead of opening a new connection each
// time. A pool keeps a small number of connections open and reuses them,
// which is both faster and avoids hitting Postgres's connection limit.
// ============================================================================

const { Pool } = require('pg');

// --- SSL detection -----------------------------------------------------
// Hosted Postgres providers (Neon, Render) require an SSL connection.
// A local Postgres install usually does NOT have SSL configured at all,
// so forcing SSL on for local dev would break the connection.
//
// Rather than relying only on NODE_ENV (which wouldn't help if you point
// a local dev server at a hosted database before deploying), we also
// check the connection string itself: Neon's connection strings include
// "?sslmode=require", and any non-localhost host is assumed to need SSL.
const connectionString = process.env.DATABASE_URL || '';
const needsSsl =
  process.env.NODE_ENV === 'production' ||
  connectionString.includes('sslmode=require') ||
  (connectionString.length > 0 &&
    !connectionString.includes('localhost') &&
    !connectionString.includes('127.0.0.1'));

const pool = new Pool({
  connectionString,
  // rejectUnauthorized: false relaxes certificate-chain verification, which
  // is commonly needed when connecting to managed Postgres from within the
  // same hosting platform (the cert chain isn't always fully verifiable).
  ssl: needsSsl ? { rejectUnauthorized: false } : false
});

// Without this handler, an unexpected error on an idle connection in the
// pool (e.g. the database briefly restarting) would crash the whole
// Node process. Logging it instead lets the pool recover on its own.
pool.on('error', (err) => {
  console.error('Unexpected error on idle Postgres client', err);
});

module.exports = pool;
