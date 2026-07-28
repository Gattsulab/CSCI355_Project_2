// ============================================================================
// middleware/requireAuth.js — protects routes that require a signed-in user
//
// Attached to the /api/plans router (see routes/plans.js). Every request to
// a protected route passes through here first: if the session has a
// userId on it (set during signin, see routes/auth.js), the request is
// allowed to continue via next(); otherwise it's rejected with 401 before
// ever touching the database.
// ============================================================================

function requireAuth(req, res, next) {
  if (req.session && req.session.userId) {
    return next();
  }
  return res.status(401).json({ error: 'You must be signed in to do that.' });
}

module.exports = requireAuth;
