-- ============================================================================
-- Scatter Mind database schema
--
-- Applied automatically by db/init.js every time the server starts.
-- Can also be run manually:  psql "$DATABASE_URL" -f db/schema.sql
--
-- Relationships:
--   users (1) ──< plans (many)   — a user can have many plans
--   plans (1) ──< schedule_items (many) — a plan can have many schedule items
--
-- Both foreign keys use ON DELETE CASCADE, so deleting a user automatically
-- deletes their plans, and deleting a plan automatically deletes its items —
-- no orphaned rows, no manual cleanup needed in the application code.
-- ============================================================================

-- One row per registered account. password_hash stores a bcrypt hash,
-- never the plaintext password (see routes/auth.js).
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  email         VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

-- One "plan" = one AI planning session: a single raw task dump the user
-- typed in, plus the metadata around it. The actual schedule lives in
-- schedule_items below, one plan can have many of them.
CREATE TABLE IF NOT EXISTS plans (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       VARCHAR(120) NOT NULL,
  raw_input   TEXT NOT NULL,   -- the original free-text the user typed, kept for reference
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Individual time-blocked tasks that belong to a plan. This is what the
-- dashboard actually renders as "the schedule", and what gets edited/
-- deleted/marked done by the user after the AI generates it.
CREATE TABLE IF NOT EXISTS schedule_items (
  id          SERIAL PRIMARY KEY,
  plan_id     INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  day_label   VARCHAR(40)  NOT NULL DEFAULT 'Today',  -- e.g. "Today", "Monday"
  start_time  VARCHAR(10)  NOT NULL,   -- 24-hour "HH:MM", e.g. "09:00"
  end_time    VARCHAR(10)  NOT NULL,   -- 24-hour "HH:MM", e.g. "10:30"
  task        VARCHAR(255) NOT NULL,
  priority    VARCHAR(10)  NOT NULL DEFAULT 'medium', -- low | medium | high
  notes       TEXT,
  is_done     BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order  INTEGER NOT NULL DEFAULT 0  -- preserves the AI's original ordering within a day
);

-- Session store table, managed by the connect-pg-simple library (see
-- server.js). Not something we query directly — express-session reads and
-- writes to it automatically to keep users signed in across requests,
-- backed by Postgres instead of server memory so sessions survive restarts.
CREATE TABLE IF NOT EXISTS "session" (
  "sid"    VARCHAR NOT NULL COLLATE "default",
  "sess"   JSON NOT NULL,
  "expire" TIMESTAMP(6) NOT NULL
)
WITH (OIDS=FALSE);

ALTER TABLE "session" DROP CONSTRAINT IF EXISTS "session_pkey";
ALTER TABLE "session" ADD CONSTRAINT "session_pkey" PRIMARY KEY ("sid") NOT DEFERRABLE INITIALLY IMMEDIATE;

-- Indexes: speed up the lookups this app actually does often —
-- finding a session by expiry (cleanup), a user's plans, and a plan's items.
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session" ("expire");
CREATE INDEX IF NOT EXISTS idx_plans_user_id ON plans(user_id);
CREATE INDEX IF NOT EXISTS idx_items_plan_id ON schedule_items(plan_id);
