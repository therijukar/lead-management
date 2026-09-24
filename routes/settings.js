'use strict';
const express = require('express');
const { query } = require('../database/db');
const { requireAuth } = require('../middleware/auth');
const { getSheetHeaders, testSheetConnection, parseSheetInput } = require('../services/googleSheets');

const router = express.Router();
router.use(requireAuth);

// GET /api/settings/sheet – get current sheet config
router.get('/sheet', async (req, res) => {
  try {
    const userId = req.session.userId;
    const rows = await query(
      'SELECT * FROM sheet_configs WHERE user_id = ? AND is_active = 1 LIMIT 1',
      [userId]
    );
    return res.json(rows[0] || null);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch sheet config.' });
  }
});

// POST /api/settings/sheet – save sheet config
router.post('/sheet', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { sheetUrl, sheetName = 'Sheet1', headerRow = 1, columnMapping } = req.body;

    if (!sheetUrl) {
      return res.status(400).json({ error: 'Google Sheet URL is required.' });
    }

    const parsed = parseSheetInput(sheetUrl, sheetName);
    if (!parsed) {
      return res.status(400).json({ error: 'Invalid Google Sheet URL or ID.' });
    }
    const sheetId = parsed.sheetId;

    // Upsert config
    const existing = await query(
      'SELECT id FROM sheet_configs WHERE user_id = ?',
      [userId]
    );

    if (existing.length) {
      await query(
        `UPDATE sheet_configs SET sheet_id = ?, sheet_name = ?, header_row = ?,
         column_mapping = ?, is_active = 1, updated_at = NOW()
         WHERE user_id = ?`,
        [sheetId, sheetName, headerRow, JSON.stringify(columnMapping || {}), userId]
      );
    } else {
      await query(
        `INSERT INTO sheet_configs (user_id, sheet_id, sheet_name, header_row, column_mapping)
         VALUES (?, ?, ?, ?, ?)`,
        [userId, sheetId, sheetName, headerRow, JSON.stringify(columnMapping || {})]
      );
    }

    return res.json({ success: true, sheetId });
  } catch (err) {
    console.error('[Settings] Save sheet error:', err);
    return res.status(500).json({ error: 'Failed to save sheet config.' });
  }
});

// POST /api/settings/test-connection – test sheet access and return headers
router.post('/test-connection', async (req, res) => {
  try {
    const { sheetUrl, sheetName = 'Sheet1' } = req.body;
    const result = await testSheetConnection(sheetUrl, sheetName);
    return res.json(result);
  } catch (err) {
    console.error('[Settings] Test connection error:', err);
    return res.status(500).json({ error: err.message || 'Connection test failed.' });
  }
});

// GET /api/settings/columns – get available columns from connected sheet
router.get('/columns', async (req, res) => {
  try {
    const userId = req.session.userId;
    const rows = await query(
      'SELECT sheet_id, sheet_name, header_row FROM sheet_configs WHERE user_id = ? AND is_active = 1 LIMIT 1',
      [userId]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'No sheet configured.' });
    }
    const { sheet_id, sheet_name, header_row } = rows[0];
    const headers = await getSheetHeaders(sheet_id, sheet_name, header_row);
    return res.json({ headers });
  } catch (err) {
    console.error('[Settings] Get columns error:', err);
    return res.status(500).json({ error: err.message || 'Failed to get columns.' });
  }
});

// POST /api/settings/push-token – register or update mobile push token
router.post('/push-token', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { token } = req.body;

    if (!token) {
      return res.status(400).json({ error: 'Push token is required.' });
    }

    await query(
      `INSERT INTO push_tokens (user_id, token) 
       VALUES (?, ?) 
       ON DUPLICATE KEY UPDATE user_id = user_id`,
      [userId, token]
    );

    return res.json({ success: true, message: 'Push token registered successfully.' });
  } catch (err) {
    console.error('[Settings] Register push token error:', err);
    return res.status(500).json({ error: 'Failed to register push token.' });
  }
});

// DELETE /api/settings/push-token – unregister mobile push token
router.delete('/push-token', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { token } = req.body;

    if (!token) {
      return res.status(400).json({ error: 'Push token is required.' });
    }

    await query(
      'DELETE FROM push_tokens WHERE user_id = ? AND token = ?',
      [userId, token]
    );

    return res.json({ success: true, message: 'Push token unregistered successfully.' });
  } catch (err) {
    console.error('[Settings] Unregister push token error:', err);
    return res.status(500).json({ error: 'Failed to unregister push token.' });
  }
});

// GET /api/settings/sheets – list all active sheets
router.get('/sheets', async (req, res) => {
  try {
    const userId = req.session.userId;
    const rows = await query(
      'SELECT * FROM sheet_configs WHERE user_id = ? AND is_active = 1',
      [userId]
    );
    return res.json(rows);
  } catch (err) {
    console.error('[Settings] Get sheets error:', err);
    return res.status(500).json({ error: 'Failed to fetch sheets.' });
  }
});

// POST /api/settings/sheets – save/add a sheet config
router.post('/sheets', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { sheetUrl, sheetName = 'Sheet1', headerRow = 1, columnMapping } = req.body;

    if (!sheetUrl) {
      return res.status(400).json({ error: 'Google Sheet URL is required.' });
    }

    const parsed = parseSheetInput(sheetUrl, sheetName);
    if (!parsed) {
      return res.status(400).json({ error: 'Invalid Google Sheet URL or ID.' });
    }
    const sheetId = parsed.sheetId;

    // Check if already exists for this user + sheetName + sheetId
    const existing = await query(
      'SELECT id FROM sheet_configs WHERE user_id = ? AND sheet_id = ? AND sheet_name = ?',
      [userId, sheetId, sheetName]
    );

    let configId;
    if (existing.length) {
      configId = existing[0].id;
      await query(
        `UPDATE sheet_configs SET header_row = ?, column_mapping = ?, is_active = 1, updated_at = NOW()
         WHERE id = ?`,
        [headerRow, JSON.stringify(columnMapping || {}), configId]
      );
    } else {
      const insertResult = await query(
        `INSERT INTO sheet_configs (user_id, sheet_id, sheet_name, header_row, column_mapping)
         VALUES (?, ?, ?, ?, ?)`,
        [userId, sheetId, sheetName, headerRow, JSON.stringify(columnMapping || {})]
      );
      configId = insertResult.insertId;
    }

    return res.json({ success: true, sheetId, configId });
  } catch (err) {
    console.error('[Settings] Save sheets error:', err);
    return res.status(500).json({ error: 'Failed to save sheet config.' });
  }
});

// DELETE /api/settings/sheets/:id – disconnect/delete a sheet config and its leads
router.delete('/sheets/:id', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { id } = req.params;

    const existing = await query(
      'SELECT id FROM sheet_configs WHERE id = ? AND user_id = ?',
      [id, userId]
    );
    if (!existing.length) {
      return res.status(404).json({ error: 'Sheet config not found.' });
    }

    await query('DELETE FROM sheet_configs WHERE id = ?', [id]);
    await query('DELETE FROM leads WHERE sheet_config_id = ?', [id]);

    return res.json({ success: true, message: 'Google Sheet disconnected successfully.' });
  } catch (err) {
    console.error('[Settings] Delete sheet error:', err);
    return res.status(500).json({ error: 'Failed to disconnect Google Sheet.' });
  }
});

// PUT /api/settings/sheets/:id/mapping – update column mapping for a sheet
router.put('/sheets/:id/mapping', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { id } = req.params;
    const { columnMapping } = req.body;

    const existing = await query(
      'SELECT id FROM sheet_configs WHERE id = ? AND user_id = ?',
      [id, userId]
    );
    if (!existing.length) {
      return res.status(404).json({ error: 'Sheet config not found.' });
    }

    await query(
      'UPDATE sheet_configs SET column_mapping = ?, updated_at = NOW() WHERE id = ?',
      [JSON.stringify(columnMapping || {}), id]
    );

    return res.json({ success: true });
  } catch (err) {
    console.error('[Settings] Update mapping error:', err);
    return res.status(500).json({ error: 'Failed to update column mapping.' });
  }
});

// GET /api/settings/sheets/:id/columns – get available columns from connected sheet config
router.get('/sheets/:id/columns', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { id } = req.params;
    const rows = await query(
      'SELECT sheet_id, sheet_name, header_row FROM sheet_configs WHERE id = ? AND user_id = ? AND is_active = 1',
      [id, userId]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Sheet config not found.' });
    }
    const { sheet_id, sheet_name, header_row } = rows[0];
    const headers = await getSheetHeaders(sheet_id, sheet_name, header_row);
    return res.json({ headers });
  } catch (err) {
    console.error('[Settings] Get sheet columns error:', err);
    return res.status(500).json({ error: err.message || 'Failed to get columns.' });
  }
});

// GET /api/settings/webhook-info – get unique WhatsApp AI Webhook URL for current client
router.get('/webhook-info', async (req, res) => {
  try {
    const userId = req.session.userId;
    const [user] = await query('SELECT id, username, company_name FROM users WHERE id = ?', [userId]);
    const host = req.get('host') || 'leadmanage.royal300.com';
    const protocol = req.secure || req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    const baseUrl = `${protocol}://${host}`;

    const clientIdentifier = (user && user.username) ? user.username : userId;
    const webhookUrl = `${baseUrl}/api/webhooks/whatsapp-lead/${clientIdentifier}`;
    const secretKey = process.env.WHATSAPP_AI_WEBHOOK_SECRET || 'royal300_ai_webhook_secret_key_2026';

    return res.json({
      success: true,
      userId: userId,
      username: user ? user.username : null,
      companyName: user ? user.company_name : null,
      webhookUrl: webhookUrl,
      secretKey: secretKey
    });
  } catch (err) {
    console.error('[Settings] Get webhook info error:', err);
    return res.status(500).json({ error: 'Failed to fetch webhook information.' });
  }
});

module.exports = router;
