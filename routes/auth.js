'use strict';
const express   = require('express');
const bcrypt    = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { query } = require('../database/db');

const router = express.Router();

// Rate limiter: Max 20 attempts per 15 minutes per IP
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts from this IP. Please try again after 15 minutes.' }
});

// POST /api/auth/login
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const cleanUsername = username.trim().toLowerCase();

    // 1. Check users table (Client / Admin)
    const userRows = await query(
      'SELECT id, username, password_hash, company_name, is_admin, is_active FROM users WHERE username = ?',
      [cleanUsername]
    );

    if (userRows.length > 0) {
      const user = userRows[0];

      if (!user.is_active) {
        return res.status(403).json({ error: 'Account is deactivated. Contact administrator.' });
      }

      const valid = await bcrypt.compare(password, user.password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      req.session.userId        = user.id;
      req.session.username      = user.username;
      req.session.companyName   = user.company_name;
      req.session.isAdmin       = !!user.is_admin;
      req.session.isSalesPerson = false;
      req.session.salesPersonId = null;

      const redirectTo = user.is_admin ? '/admin.html' : '/dashboard.html';
      return res.json({
        success:     true,
        redirectTo,
        user: {
          id:            user.id,
          username:      user.username,
          companyName:   user.company_name,
          isAdmin:       !!user.is_admin,
          isSalesPerson: false,
        },
      });
    }

    // 2. Check sales_persons table
    const spRows = await query(
      `SELECT sp.id, sp.user_id, sp.name, sp.username, sp.password_hash, sp.is_active, u.company_name
       FROM sales_persons sp
       JOIN users u ON u.id = sp.user_id
       WHERE sp.username = ?`,
      [cleanUsername]
    );

    if (spRows.length > 0) {
      const sp = spRows[0];
      if (!sp.is_active) {
        return res.status(403).json({ error: 'Sales person account is deactivated. Contact company administrator.' });
      }

      if (!sp.password_hash) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      const valid = await bcrypt.compare(password, sp.password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      req.session.userId        = sp.user_id;
      req.session.username      = sp.username;
      req.session.companyName   = sp.company_name;
      req.session.isAdmin       = false;
      req.session.isSalesPerson = true;
      req.session.salesPersonId = sp.id;
      req.session.salesPersonName = sp.name;

      return res.json({
        success:     true,
        redirectTo:  '/dashboard.html',
        user: {
          id:              sp.user_id,
          username:        sp.username,
          companyName:     sp.company_name,
          isAdmin:         false,
          isSalesPerson:   true,
          salesPersonId:   sp.id,
          salesPersonName: sp.name,
        },
      });
    }

    return res.status(401).json({ error: 'Invalid username or password.' });
  } catch (err) {
    console.error('[Auth] Login error:', err);
    return res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

const jwt      = require('jsonwebtoken');
const { requireAuth } = require('../middleware/auth');
const JWT_SECRET = process.env.JWT_SECRET || 'fallback-super-secret-key-123';

// POST /api/auth/token – mobile login returning JWT token
router.post('/token', loginLimiter, async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const cleanUsername = username.trim().toLowerCase();

    // 1. Check users table
    const userRows = await query(
      'SELECT id, username, password_hash, company_name, is_admin, is_active FROM users WHERE username = ?',
      [cleanUsername]
    );

    if (userRows.length > 0) {
      const user = userRows[0];
      if (!user.is_active) {
        return res.status(403).json({ error: 'Account is deactivated. Contact administrator.' });
      }

      const valid = await bcrypt.compare(password, user.password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      const token = jwt.sign(
        {
          userId: user.id,
          username: user.username,
          isAdmin: !!user.is_admin,
          isSalesPerson: false
        },
        JWT_SECRET,
        { expiresIn: '30d' }
      );

      return res.json({
        success: true,
        token,
        user: {
          id: user.id,
          username: user.username,
          companyName: user.company_name,
          isAdmin: !!user.is_admin,
          isSalesPerson: false
        },
      });
    }

    // 2. Check sales_persons table
    const spRows = await query(
      `SELECT sp.id, sp.user_id, sp.name, sp.username, sp.password_hash, sp.is_active, u.company_name
       FROM sales_persons sp
       JOIN users u ON u.id = sp.user_id
       WHERE sp.username = ?`,
      [cleanUsername]
    );

    if (spRows.length > 0) {
      const sp = spRows[0];
      if (!sp.is_active) {
        return res.status(403).json({ error: 'Sales person account is deactivated. Contact company administrator.' });
      }

      if (!sp.password_hash) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      const valid = await bcrypt.compare(password, sp.password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      const token = jwt.sign(
        {
          userId: sp.user_id,
          username: sp.username,
          isAdmin: false,
          isSalesPerson: true,
          salesPersonId: sp.id,
          salesPersonName: sp.name
        },
        JWT_SECRET,
        { expiresIn: '30d' }
      );

      return res.json({
        success: true,
        token,
        user: {
          id: sp.user_id,
          username: sp.username,
          companyName: sp.company_name,
          isAdmin: false,
          isSalesPerson: true,
          salesPersonId: sp.id,
          salesPersonName: sp.name
        },
      });
    }

    return res.status(401).json({ error: 'Invalid username or password.' });
  } catch (err) {
    console.error('[Auth] Token error:', err);
    return res.status(500).json({ error: 'Server error. Please try again.' });
  }
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  if (req.session) {
    req.session.destroy(() => {
      res.clearCookie('connect.sid');
      res.json({ success: true });
    });
  } else {
    res.json({ success: true });
  }
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res) => {
  try {
    if (req.session.isSalesPerson) {
      const spRows = await query(
        `SELECT sp.id, sp.name, sp.username, u.company_name, u.logo_url
         FROM sales_persons sp
         JOIN users u ON u.id = sp.user_id
         WHERE sp.id = ?`,
        [req.session.salesPersonId]
      );
      if (!spRows.length) {
        return res.status(404).json({ error: 'Sales person user not found.' });
      }
      const sp = spRows[0];
      return res.json({
        id:              req.session.userId,
        salesPersonId:   sp.id,
        salesPersonName: sp.name,
        username:        sp.username,
        companyName:     sp.company_name,
        isAdmin:         false,
        isSalesPerson:   true,
        logoUrl:         sp.logo_url,
        allowManual:     false
      });
    }

    const rows = await query(
      'SELECT id, username, company_name, is_admin, logo_url, allow_manual FROM users WHERE id = ?',
      [req.session.userId]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'User not found.' });
    }
    const user = rows[0];
    return res.json({
      id:            user.id,
      username:      user.username,
      companyName:   user.company_name,
      isAdmin:       !!user.is_admin,
      isSalesPerson: false,
      logoUrl:       user.logo_url,
      allowManual:   !!user.allow_manual,
    });
  } catch (err) {
    console.error('[Auth] GET /me error:', err);
    return res.status(500).json({ error: 'Failed to fetch user details.' });
  }
});

module.exports = router;
