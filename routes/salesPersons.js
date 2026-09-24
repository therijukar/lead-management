'use strict';
const express = require('express');
const bcrypt  = require('bcryptjs');
const { query } = require('../database/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// All routes require auth
router.use(requireAuth);

/**
 * Generate a random password string
 */
function generateRandomPassword(length = 8) {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789@#$';
  let pass = '';
  for (let i = 0; i < length; i++) {
    pass += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return pass;
}

/**
 * Generate a clean unique username for a sales person
 */
async function generateUniqueUsername(name) {
  const base = 'sp_' + name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10);
  let candidate = base || 'sp_user';
  let counter = 1;

  while (true) {
    // Check both users and sales_persons tables
    const inUsers = await query('SELECT id FROM users WHERE username = ?', [candidate]);
    const inSales = await query('SELECT id FROM sales_persons WHERE username = ?', [candidate]);
    
    if (!inUsers.length && !inSales.length) {
      return candidate;
    }
    candidate = `${base}${counter}`;
    counter++;
  }
}

// GET /api/sales-persons - List all sales persons for the logged-in client with assigned lead counts
router.get('/', async (req, res) => {
  try {
    const userId = req.session.userId;
    const rows = await query(
      `SELECT sp.id, sp.name, sp.phone, sp.email, sp.username, sp.plain_password, sp.is_active, sp.created_at,
              COUNT(l.id) AS total_leads,
              SUM(CASE WHEN l.status = 'new' THEN 1 ELSE 0 END) AS new_leads,
              SUM(CASE WHEN l.status = 'open' THEN 1 ELSE 0 END) AS open_leads,
              SUM(CASE WHEN l.status = 'closed' THEN 1 ELSE 0 END) AS closed_leads
       FROM sales_persons sp
       LEFT JOIN leads l ON l.sales_person_id = sp.id
       WHERE sp.user_id = ?
       GROUP BY sp.id
       ORDER BY sp.name ASC`,
      [userId]
    );
    return res.json(rows);
  } catch (err) {
    console.error('[Sales Persons] GET error:', err);
    return res.status(500).json({ error: 'Failed to fetch sales persons.' });
  }
});

// POST /api/sales-persons - Add a new sales person with login ID & password
router.post('/', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { name, phone, email, username, password } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Sales person Name is required.' });
    }

    let finalUsername = username ? username.trim().toLowerCase() : null;
    if (finalUsername) {
      // Check if username is available
      const inUsers = await query('SELECT id FROM users WHERE username = ?', [finalUsername]);
      const inSales = await query('SELECT id FROM sales_persons WHERE username = ?', [finalUsername]);
      if (inUsers.length || inSales.length) {
        return res.status(400).json({ error: 'Username is already taken. Please choose another.' });
      }
    } else {
      finalUsername = await generateUniqueUsername(name.trim());
    }

    const plainPass = password && password.trim() ? password.trim() : generateRandomPassword(8);
    const hash = await bcrypt.hash(plainPass, 10);

    const result = await query(
      `INSERT INTO sales_persons (user_id, name, phone, email, username, password_hash, plain_password, is_active) 
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        userId,
        name.trim(),
        phone ? phone.trim() : null,
        email ? email.trim() : null,
        finalUsername,
        hash,
        plainPass
      ]
    );

    const [newPerson] = await query('SELECT id, user_id, name, phone, email, username, plain_password, is_active, created_at FROM sales_persons WHERE id = ?', [result.insertId]);
    return res.json({ success: true, salesPerson: newPerson });
  } catch (err) {
    console.error('[Sales Persons] POST error:', err);
    return res.status(500).json({ error: 'Failed to create sales person.' });
  }
});

// PATCH /api/sales-persons/:id/reset-password - Reset password for a sales person
router.patch('/:id/reset-password', async (req, res) => {
  try {
    const userId = req.session.userId;
    const spId = req.params.id;
    const { newPassword } = req.body;

    const rows = await query('SELECT id FROM sales_persons WHERE id = ? AND user_id = ?', [spId, userId]);
    if (!rows.length) {
      return res.status(404).json({ error: 'Sales person not found.' });
    }

    const plainPass = newPassword && newPassword.trim() ? newPassword.trim() : generateRandomPassword(8);
    const hash = await bcrypt.hash(plainPass, 10);

    await query(
      'UPDATE sales_persons SET password_hash = ?, plain_password = ?, updated_at = NOW() WHERE id = ? AND user_id = ?',
      [hash, plainPass, spId, userId]
    );

    return res.json({ success: true, newPassword: plainPass });
  } catch (err) {
    console.error('[Sales Persons] RESET PASSWORD error:', err);
    return res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// PATCH /api/sales-persons/:id/toggle-status - Activate/Deactivate sales person
router.patch('/:id/toggle-status', async (req, res) => {
  try {
    const userId = req.session.userId;
    const spId = req.params.id;

    const rows = await query('SELECT id, is_active FROM sales_persons WHERE id = ? AND user_id = ?', [spId, userId]);
    if (!rows.length) {
      return res.status(404).json({ error: 'Sales person not found.' });
    }

    const newStatus = rows[0].is_active ? 0 : 1;
    await query(
      'UPDATE sales_persons SET is_active = ?, updated_at = NOW() WHERE id = ? AND user_id = ?',
      [newStatus, spId, userId]
    );

    return res.json({ success: true, isActive: !!newStatus });
  } catch (err) {
    console.error('[Sales Persons] TOGGLE STATUS error:', err);
    return res.status(500).json({ error: 'Failed to update status.' });
  }
});

// PUT /api/sales-persons/:id - Edit an existing sales person details (name, phone, email, username, password)
router.put('/:id', async (req, res) => {
  try {
    const userId = req.session.userId;
    const spId = req.params.id;
    const { name, phone, email, username, password } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Sales person Name is required.' });
    }

    const rows = await query('SELECT id, username, password_hash, plain_password FROM sales_persons WHERE id = ? AND user_id = ?', [spId, userId]);
    if (!rows.length) {
      return res.status(404).json({ error: 'Sales person not found.' });
    }
    const current = rows[0];

    let finalUsername = username ? username.trim().toLowerCase() : current.username;
    if (finalUsername && finalUsername !== current.username) {
      const inUsers = await query('SELECT id FROM users WHERE username = ?', [finalUsername]);
      const inSales = await query('SELECT id FROM sales_persons WHERE username = ? AND id != ?', [finalUsername, spId]);
      if (inUsers.length || inSales.length) {
        return res.status(400).json({ error: 'Username is already taken. Please choose another.' });
      }
    }

    let finalPassHash = current.password_hash;
    let finalPlainPass = current.plain_password;

    if (password && password.trim()) {
      finalPlainPass = password.trim();
      finalPassHash = await bcrypt.hash(finalPlainPass, 10);
    }

    await query(
      `UPDATE sales_persons 
       SET name = ?, phone = ?, email = ?, username = ?, password_hash = ?, plain_password = ?, updated_at = NOW() 
       WHERE id = ? AND user_id = ?`,
      [
        name.trim(),
        phone ? phone.trim() : null,
        email ? email.trim() : null,
        finalUsername,
        finalPassHash,
        finalPlainPass,
        spId,
        userId
      ]
    );

    const [updated] = await query('SELECT id, user_id, name, phone, email, username, plain_password, is_active, created_at FROM sales_persons WHERE id = ?', [spId]);
    return res.json({ success: true, salesPerson: updated });
  } catch (err) {
    console.error('[Sales Persons] PUT error:', err);
    return res.status(500).json({ error: 'Failed to update sales person details.' });
  }
});

// DELETE /api/sales-persons/:id - Remove a sales person
router.delete('/:id', async (req, res) => {
  try {
    const userId = req.session.userId;
    const spId = req.params.id;

    // Verify it belongs to the user
    const rows = await query('SELECT id FROM sales_persons WHERE id = ? AND user_id = ?', [spId, userId]);
    if (!rows.length) {
      return res.status(404).json({ error: 'Sales person not found.' });
    }

    await query('DELETE FROM sales_persons WHERE id = ? AND user_id = ?', [spId, userId]);
    return res.json({ success: true });
  } catch (err) {
    console.error('[Sales Persons] DELETE error:', err);
    return res.status(500).json({ error: 'Failed to delete sales person.' });
  }
});

module.exports = router;

