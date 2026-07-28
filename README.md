# Scatter Mind

Scatter Mind is an AI scheduling assistant. You write your tasks for the day the way they actually
exist in your head — a loose, unordered dump of to-dos, sometimes with rough times attached and
sometimes with none — and Scatter Mind uses Google's Gemini API to turn that into a realistic,
time-blocked schedule that you can then edit, check off, or delete.

Built for Project 2: AI Full Stack Web App.

---

## Features

- **Account system**: sign up, sign in with either username or email, sign out, and persistent
  sessions backed by PostgreSQL (sessions survive a server restart, unlike in-memory session stores).
- **Password security**: passwords are hashed with bcrypt (12 salt rounds) before being stored;
  plaintext passwords are never persisted or logged. Sign-in uses a timing-safe comparison even
  when the account doesn't exist, to avoid leaking which accounts are registered.
- **AI schedule generation**: the main authenticated page lets a user type a free-text task list
  into a form. That text is sent to the Gemini API with instructions to return a validated,
  time-blocked JSON schedule (day, start time, end time, task, priority, notes), which is then
  parsed, sanitized, and stored.
- **Full CRUD on schedules**:
  - Create a plan (generates a new AI schedule from a task dump)
  - Read: list all of your plans, or open one to see its full schedule
  - Update: edit any schedule item's time, task text, or priority inline, or toggle it done/not done
  - Delete: remove a single schedule item, or an entire plan (cascades to its items)
- **Ownership enforcement**: every plan/item route checks that the resource belongs to the
  signed-in user before reading, editing, or deleting it — one user can never see or touch another
  user's data, even by guessing an ID.
- **Responsive, distinctive UI**: a custom dark "study desk" design system (deep ink background,
  warm paper text, brass and teal accents, Newsreader/IBM Plex typography) that adapts from mobile
  to desktop, with visible keyboard focus states throughout.
- **Error handling**: client-side and server-side validation on all forms; Gemini API failures (bad
  API key, malformed response, empty task list) are caught and surfaced as a readable message
  instead of crashing the request.

---

## Tech stack

| Layer     | Choice |
|-----------|--------|
| Frontend  | Plain HTML / CSS / vanilla JavaScript (no build step, no framework) |
| Backend   | Node.js + Express |
| Database  | PostgreSQL (via the `pg` driver) |
| Sessions  | `express-session` with `connect-pg-simple` (sessions stored in Postgres, not memory) |
| Auth      | `bcrypt` password hashing |
| AI model  | Google Gemini API (`gemini-2.0-flash` by default) |
| Hosting   | Render (Node web service + Render-managed PostgreSQL) |

---

## Project structure

```
scatter-mind/
├── server.js              # Express app entry point (sessions, static files, routes, DB init)
├── package.json
├── .env.example            # Template for required environment variables
├── db/
│   ├── schema.sql           # Full SQL schema (users, plans, schedule_items, session store)
│   ├── pool.js               # PostgreSQL connection pool
│   └── init.js                # Applies schema.sql on every server start
├── middleware/
│   └── requireAuth.js       # Blocks API routes unless req.session.userId is set
├── routes/
│   ├── auth.js               # /api/auth/signup, /signin, /signout, /me
│   └── plans.js               # /api/plans CRUD + schedule_items CRUD
├── services/
│   └── gemini.js             # Calls the Gemini API and validates/sanitizes its JSON response
└── public/                  # Static frontend
    ├── index.html             # Landing page
    ├── signup.html
    ├── signin.html
    ├── dashboard.html          # Main page (protected) — create/view/edit/delete plans
    ├── css/style.css
    └── js/
        ├── auth.js             # Shared signup/signin form handler
        └── dashboard.js         # Dashboard logic: plan list, schedule rendering, item CRUD
```

---

## Database schema

```sql
users
  id             SERIAL PRIMARY KEY
  username       VARCHAR(50)  UNIQUE NOT NULL
  email          VARCHAR(255) UNIQUE NOT NULL
  password_hash  VARCHAR(255) NOT NULL
  created_at     TIMESTAMPTZ  NOT NULL DEFAULT NOW()

plans                                   -- one AI planning session
  id           SERIAL PRIMARY KEY
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE
  title        VARCHAR(120) NOT NULL
  raw_input    TEXT NOT NULL             -- the original task dump the user typed
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()

schedule_items                          -- individual time-blocked tasks within a plan
  id           SERIAL PRIMARY KEY
  plan_id      INTEGER NOT NULL REFERENCES plans(id) ON DELETE CASCADE
  day_label    VARCHAR(40)  NOT NULL DEFAULT 'Today'
  start_time   VARCHAR(10)  NOT NULL     -- "HH:MM"
  end_time     VARCHAR(10)  NOT NULL     -- "HH:MM"
  task         VARCHAR(255) NOT NULL
  priority     VARCHAR(10)  NOT NULL DEFAULT 'medium'   -- low | medium | high
  notes        TEXT
  is_done      BOOLEAN NOT NULL DEFAULT FALSE
  sort_order   INTEGER NOT NULL DEFAULT 0

session                                 -- managed by connect-pg-simple, not hand-written
  sid          VARCHAR PRIMARY KEY
  sess         JSON NOT NULL
  expire       TIMESTAMP(6) NOT NULL
```

The full, exact DDL (including indexes) lives in `db/schema.sql` and is applied automatically
every time the server starts (`CREATE TABLE IF NOT EXISTS`, so it's safe to run repeatedly).

---

## API reference

All routes are prefixed with `/api`. All `/api/plans*` routes require an active session
(`requireAuth` middleware) and are scoped to the signed-in user.

| Method | Route | Description |
|--------|-------|-------------|
| POST   | `/api/auth/signup` | Create an account. Body: `{ username, email, password }` |
| POST   | `/api/auth/signin` | Sign in. Body: `{ identifier, password }` — `identifier` can be either the username or the email |
| POST   | `/api/auth/signout` | Destroy the current session |
| GET    | `/api/auth/me` | Returns the signed-in user, or 401 |
| POST   | `/api/plans` | Generate a new plan from a task dump. Body: `{ title, raw_input }` — calls Gemini, stores the plan + items |
| GET    | `/api/plans` | List all of the current user's plans |
| GET    | `/api/plans/:id` | Get one plan with all of its schedule items |
| DELETE | `/api/plans/:id` | Delete a plan (cascades to its items) |
| PUT    | `/api/plans/:planId/items/:itemId` | Update one schedule item (any of `day_label`, `start_time`, `end_time`, `task`, `priority`, `notes`, `is_done`) |
| DELETE | `/api/plans/:planId/items/:itemId` | Delete one schedule item |

---

## Running locally

**Prerequisites**: Node.js 18+, a PostgreSQL instance (local or hosted), and a free Gemini API key
from [Google AI Studio](https://aistudio.google.com/app/apikey).

```bash
git clone <your-repo-url>
cd scatter-mind
npm install

cp .env.example .env
# then edit .env and fill in:
#   DATABASE_URL     - e.g. postgresql://user:password@localhost:5432/scatter_mind
#   SESSION_SECRET    - any long random string
#   GEMINI_API_KEY      - your free Gemini API key

npm start
```

The server applies `db/schema.sql` automatically on startup, so there's no separate migration
step — just make sure `DATABASE_URL` points at a database the app user can create tables in.

Visit `http://localhost:3000`.

---

## Deploying on Render (no credit card required for the free tier)

1. Push this repository to GitHub.
2. In Render, **New + → PostgreSQL**. Create a free instance and copy its **Internal Database
   URL** once it's provisioned.
3. In Render, **New + → Web Service**, and connect your GitHub repo.
   - **Build command**: `npm install`
   - **Start command**: `npm start`
4. Under the web service's **Environment** tab, add:
   - `DATABASE_URL` → the Internal Database URL from step 2
   - `SESSION_SECRET` → any long random string
   - `GEMINI_API_KEY` → your free Gemini API key
   - `NODE_ENV` → `production`
5. Deploy. Render will build, run `db/schema.sql` automatically on first boot, and give you a
   public `https://your-app.onrender.com` URL.

Note: on Render's free tier, the web service spins down after inactivity, so the first request
after a period of idleness can take up to ~30-60 seconds to respond while it wakes back up.

---

## Notes on scope / known limitations

- Sessions are stored in Postgres (not memory), so restarting the server doesn't log anyone out —
  this matters for the free-tier "spin down on idle" behavior described above.
- The AI is instructed to only schedule tasks the user actually mentioned, but like any LLM
  integration it can occasionally misjudge timing; every generated item is fully editable and
  deletable after the fact, which is the intended safety net rather than trying to make the model
  perfect.
- There's no password-reset flow (out of scope for this project); a user who forgets their
  password would need a new account.
