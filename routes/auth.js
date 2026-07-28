// ============================================================================
// routes/auth.js — signup, signin, signout, and "who am I" endpoints
//
// Mounted at /api/auth in server.js, so the full paths are:
//   POST /api/auth/signup
//   POST /api/auth/signin
//   POST /api/auth/signout
//   GET  /api/auth/me
//
// None of these routes require requireAuth — signup/signin are how a
// session gets created in the first place, and /me is used by the frontend
// to check "is anyone signed in?" before showing the dashboard.
// ============================================================================

const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db/pool');

const router = express.Router();
const SALT_ROUNDS = 12; // bcrypt cost factor — higher = slower to hash/verify but more secure

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------------------------------------------------------------------------
// POST /api/auth/signup
// Creates a new account: validates input, checks for duplicate username/
// email, hashes the password, inserts the user, then immediately signs
// them in by writing to req.session.
// ---------------------------------------------------------------------------
router.post('/signup', async (req, res) => {
  try {
    const { username, email, password } = req.body || {};

    // --- Input validation ---
    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Username, email, and password are all required.' });
    }
    if (username.length < 3 || username.length > 50) {
      return res.status(400).json({ error: 'Username must be between 3 and 50 characters.' });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ error: 'Please enter a valid email address.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }

    // --- Duplicate check ---
    const existing = await pool.query(
      'SELECT id FROM users WHERE email = $1 OR username = $2',
      [email.toLowerCase(), username]
    );
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'An account with that username or email already exists.' });
    }

    // --- Hash the password and create the account ---
    // Never store the plaintext password — only the bcrypt hash goes in the DB.
    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

    const result = await pool.query(
      `INSERT INTO users (username, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, username, email, created_at`,
      [username, email.toLowerCase(), passwordHash]
    );

    // --- Sign the new user in immediately ---
    // Writing to req.session here is what creates the session cookie the
    // browser will send on future requests.
    const user = result.rows[0];
    req.session.userId = user.id;
    req.session.username = user.username;

    return res.status(201).json({ user });
  } catch (err) {
    console.error('Signup error:', err);
    return res.status(500).json({ error: 'Something went wrong creating your account.' });
  }
});

// ---------------------------------------------------------------------------
// POST /api/auth/signin
// Verifies email + password against the stored hash, then writes the
// session if they match.
// ---------------------------------------------------------------------------
// POST /api/auth/signin
// Accepts either the user's email OR username in a single "identifier"
// field, along with their password.
// ---------------------------------------------------------------------------
router.post('/signin', async (req, res) => {
  try {
    const { identifier, password } = req.body || {};
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Username/email and password are required.' });
    }

    // Match against either column. Emails are stored lowercased (see
    // signup), so lowercase the identifier only for that comparison —
    // usernames are matched case-sensitively as originally entered.
    const result = await pool.query(
      'SELECT id, username, email, password_hash FROM users WHERE email = $1 OR username = $2',
      [identifier.toLowerCase(), identifier]
    );
    const user = result.rows[0];

    // Security note: even if no user was found, we still run bcrypt.compare
    // against a dummy hash. This keeps the response time roughly the same
    // whether the identifier exists or not, so an attacker can't use
    // response timing to figure out which accounts are registered.
    const hashToCheck = user ? user.password_hash : '$2b$12$invalidsaltinvalidsaltinvalidsalt.hash';
    const passwordMatches = await bcrypt.compare(password, hashToCheck);

    if (!user || !passwordMatches) {
      return res.status(401).json({ error: 'Incorrect username/email or password.' });
    }

    // Same session write as signup — this is what "logs the user in".
    req.session.userId = user.id;
    req.session.username = user.username;

    return res.json({ user: { id: user.id, username: user.username, email: user.email } });
  } catch (err) {
    console.error('Signin error:', err);
    return res.status(500).json({ error: 'Something went wrong signing you in.' });
  }
});

// ---------------------------------------------------------------------------
// POST /api/auth/signout
// Destroys the session server-side and clears the cookie client-side.
// ---------------------------------------------------------------------------
router.post('/signout', (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      console.error('Signout error:', err);
      return res.status(500).json({ error: 'Could not sign out cleanly.' });
    }
    res.clearCookie('connect.sid');
    return res.json({ ok: true });
  });
});

// ---------------------------------------------------------------------------
// GET /api/auth/me
// Lets the frontend check "is someone signed in right now?" — used by
// dashboard.js on page load to redirect to /signin.html if not.
// ---------------------------------------------------------------------------
router.get('/me', (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Not signed in.' });
  }
  return res.json({ user: { id: req.session.userId, username: req.session.username } });
});

module.exports = router;
