// ============================================================================
// server.js — application entry point
//
// This file wires together everything the app needs to run:
//   1. Environment variables
//   2. Express app + JSON body parsing
//   3. Session middleware (login state, stored in Postgres)
//   4. API routes (auth + plans)
//   5. Static frontend files (the public/ folder)
//   6. Database initialization, then finally starting the server
// ============================================================================

// Loads variables from a local .env file into process.env (DATABASE_URL,
// SESSION_SECRET, GEMINI_API_KEY, etc). In production (Render), these are
// set directly in the hosting dashboard instead, and this call is a no-op.
require('dotenv').config();

const path = require('path');
const express = require('express');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session); // stores sessions in Postgres, not memory

const pool = require('./db/pool');
const initDb = require('./db/init');
const authRoutes = require('./routes/auth');
const planRoutes = require('./routes/plans');

const app = express();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Parses incoming JSON request bodies (e.g. { "email": "...", "password": "..." })
// into req.body, so route handlers can read them directly.
app.use(express.json());

// Render (and most hosts) put the app behind a reverse proxy. Without this,
// Express can't tell the original request was HTTPS, which would break
// secure cookies below.
app.set('trust proxy', 1);

// ---------------------------------------------------------------------------
// Session setup: this is what makes "being signed in" persist across
// requests. connect-pg-simple stores each session as a row in a "session"
// table in Postgres (created automatically), rather than in server memory —
// important because Render's free tier can restart/sleep the server, and an
// in-memory session store would log everyone out every time that happens.
// ---------------------------------------------------------------------------
app.use(session({
  store: new pgSession({ pool, tableName: 'session', createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,             // don't re-save a session that wasn't modified
  saveUninitialized: false,  // don't create a session until something is stored in it
  cookie: {
    httpOnly: true,                 // JS in the browser can't read this cookie (XSS protection)
    secure: isProd,                 // only send the cookie over HTTPS in production
    sameSite: 'lax',                // basic CSRF protection
    maxAge: 7 * 24 * 60 * 60 * 1000 // sessions expire after 7 days
  }
}));

// ---------------------------------------------------------------------------
// API routes. Everything under /api/auth handles signup/signin/signout.
// Everything under /api/plans is protected (see middleware/requireAuth.js)
// and handles the AI schedule generation + CRUD on plans/items.
// ---------------------------------------------------------------------------
app.use('/api/auth', authRoutes);
app.use('/api/plans', planRoutes);

// ---------------------------------------------------------------------------
// Static frontend: serves everything in public/ (HTML, CSS, client JS) as
// plain files. This is what makes GET / return index.html, GET /css/style.css
// return the stylesheet, etc.
// ---------------------------------------------------------------------------
app.use(express.static(path.join(__dirname, 'public')));
app.get('/signup', (req, res) => res.sendFile(path.join(__dirname, 'public', 'signup.html')));
app.get('/signin', (req, res) => res.sendFile(path.join(__dirname, 'public', 'signin.html')));
app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'public', 'dashboard.html')));

// Catch-all for any /api/* route that didn't match one of the routers above,
// so unknown API calls get a clean JSON 404 instead of an HTML error page.
// Must stay after the routes and static middleware above.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// ---------------------------------------------------------------------------
// Startup sequence: make sure the database schema exists *before* accepting
// any traffic. If the database can't be reached or initialized, the process
// exits rather than serving a broken app.
// ---------------------------------------------------------------------------
async function start() {
  try {
    await initDb();
  } catch (err) {
    console.error('Could not initialize database on startup:', err);
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log(`Scatter Mind server listening on port ${PORT}`);
  });
}

start();
