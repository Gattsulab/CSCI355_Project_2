// ============================================================================
// db/init.js — applies db/schema.sql to whatever database DATABASE_URL points
// to. Called automatically by server.js on every server startup.
//
// Because every statement in schema.sql is "CREATE TABLE IF NOT EXISTS", this
// is safe to run every single time the app boots:
//   - First run against a fresh database → creates all 4 tables
//   - Every run after that → does nothing, since the tables already exist
//
// This is what makes deployment simple: there's no separate "run migrations"
// step. Point DATABASE_URL at a brand new Neon/Render/local database, start
// the server, and the schema builds itself.
// ============================================================================

// Only load .env here when this file is run directly (node db/init.js),
// e.g. to manually re-apply the schema without starting the whole server.
// When called from server.js, dotenv has already been loaded there.
if (require.main === module) {
  require('dotenv').config();
}

const fs = require('fs');
const path = require('path');
const pool = require('./pool');

async function initDb() {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(schema);
  console.log('Database schema is up to date.');
}

module.exports = initDb;

// Allows running this file standalone: `node db/init.js`
// (useful for manually re-checking/creating the schema without starting the server)
if (require.main === module) {
  initDb()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Failed to initialize database:', err);
      process.exit(1);
    });
}
