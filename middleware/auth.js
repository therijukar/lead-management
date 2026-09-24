'use strict';

const jwt = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET || 'fallback-super-secret-key-123';

/**
 * Middleware: require an authenticated session or JWT.
 * Redirects HTML requests to / and returns 401 for API calls.
 */
function requireAuth(req, res, next) {
  // 1. Check for JWT bearer token
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      req.session = req.session || {};
      req.session.userId = decoded.userId;
      req.session.username = decoded.username;
      req.session.isAdmin = decoded.isAdmin;
      req.session.isSalesPerson = !!decoded.isSalesPerson;
      req.session.salesPersonId = decoded.salesPersonId || null;
      req.session.salesPersonName = decoded.salesPersonName || null;
      return next();
    } catch (err) {
      return res.status(401).json({ error: 'Invalid or expired authentication token.' });
    }
  }

  // 2. Fall back to standard session check
  if (req.session && req.session.userId) {
    return next();
  }
  if (req.path.startsWith('/api/')) {
    return res.status(401).json({ error: 'Unauthorised. Please log in.' });
  }
  return res.redirect('/');
}

/**
 * Middleware: require admin role (session or JWT).
 */
function requireAdmin(req, res, next) {
  // 1. Parse JWT if not already decoded
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ') && (!req.session || !req.session.userId)) {
    const token = authHeader.substring(7);
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      req.session = req.session || {};
      req.session.userId = decoded.userId;
      req.session.username = decoded.username;
      req.session.isAdmin = decoded.isAdmin;
      req.session.isSalesPerson = !!decoded.isSalesPerson;
      req.session.salesPersonId = decoded.salesPersonId || null;
      req.session.salesPersonName = decoded.salesPersonName || null;
    } catch (err) {
      return res.status(401).json({ error: 'Invalid or expired authentication token.' });
    }
  }

  if (req.session && req.session.isAdmin) {
    return next();
  }
  if (req.path.startsWith('/api/')) {
    return res.status(403).json({ error: 'Forbidden. Admin access required.' });
  }
  return res.redirect('/');
}

module.exports = { requireAuth, requireAdmin };
