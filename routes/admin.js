'use strict';
const express = require('express');
const bcrypt  = require('bcryptjs');
const { query } = require('../database/db');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { syncLeadsForUser } = require('../services/leadSync');
const { testSheetConnection, getSheetHeaders, parseSheetInput } = require('../services/googleSheets');

const router = express.Router();
router.use(requireAuth, requireAdmin);

// GET /api/admin/users – list all clients
router.get('/users', async (req, res) => {
  try {
    const users = await query(
      `SELECT u.id, u.username, u.company_name, u.is_admin, u.is_active, u.logo_url, u.created_at,
              u.whatsapp_numbers, u.reminder_interval_hours, u.reminder_quiet_start, u.reminder_quiet_end,
              u.allow_manual,
              COUNT(sc.id) as connected_sheets,
              MAX(sc.last_synced_at) as last_synced_at,
              (SELECT COUNT(*) FROM leads l WHERE l.user_id = u.id) as total_leads,
              (SELECT COUNT(*) FROM leads l WHERE l.user_id = u.id AND l.status = 'new') as new_leads,
              (SELECT GROUP_CONCAT(template_id) FROM user_templates WHERE user_id = u.id) as allowed_templates
       FROM users u
       LEFT JOIN sheet_configs sc ON sc.user_id = u.id AND sc.is_active = 1
       GROUP BY u.id
       ORDER BY u.created_at DESC`
    );
    users.forEach(u => {
      u.allowedTemplates = u.allowed_templates ? u.allowed_templates.split(',').map(Number) : [];
      delete u.allowed_templates;
    });
    return res.json(users);
  } catch (err) {
    console.error('[Admin] List users error:', err);
    return res.status(500).json({ error: 'Failed to fetch users.' });
  }
});

// POST /api/admin/users – create new client
router.post('/users', async (req, res) => {
  try {
    const { 
      username, 
      password, 
      companyName, 
      isAdmin = 0, 
      logoUrl = null,
      whatsappNumbers = null,
      reminderIntervalHours = 0,
      reminderQuietStart = 22,
      reminderQuietEnd = 8,
      allowManual = 0,
      allowedTemplates = []
    } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const existing = await query(
      'SELECT id FROM users WHERE username = ?',
      [username.trim().toLowerCase()]
    );
    if (existing.length) {
      return res.status(409).json({ error: 'Username already exists.' });
    }

    const hash = await bcrypt.hash(password, 12);
    const result = await query(
      `INSERT INTO users (username, password_hash, company_name, is_admin, logo_url, whatsapp_numbers, reminder_interval_hours, reminder_quiet_start, reminder_quiet_end, allow_manual) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        username.trim().toLowerCase(), 
        hash, 
        companyName || '', 
        isAdmin ? 1 : 0, 
        logoUrl,
        whatsappNumbers || null,
        parseInt(reminderIntervalHours) || 0,
        parseInt(reminderQuietStart) ?? 22,
        parseInt(reminderQuietEnd) ?? 8,
        allowManual ? 1 : 0
      ]
    );

    const userId = result.insertId;
    if (allowedTemplates && allowedTemplates.length > 0) {
      for (const tid of allowedTemplates) {
        await query('INSERT IGNORE INTO user_templates (user_id, template_id) VALUES (?, ?)', [userId, tid]);
      }
    }

    return res.status(201).json({ success: true, userId });
  } catch (err) {
    console.error('[Admin] Create user error:', err);
    return res.status(500).json({ error: 'Failed to create user.' });
  }
});

// PUT /api/admin/users/:id – update client
router.put('/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { 
      password, 
      companyName, 
      isActive, 
      isAdmin, 
      logoUrl,
      whatsappNumbers,
      reminderIntervalHours,
      reminderQuietStart,
      reminderQuietEnd,
      allowManual,
      allowedTemplates
    } = req.body;

    let sql = 'UPDATE users SET company_name = ?, is_active = ?, is_admin = ?';
    const params = [companyName || '', isActive ? 1 : 0, isAdmin ? 1 : 0];

    if (logoUrl !== undefined) {
      sql += ', logo_url = ?';
      params.push(logoUrl);
    }

    if (whatsappNumbers !== undefined) {
      sql += ', whatsapp_numbers = ?';
      params.push(whatsappNumbers || null);
    }

    if (reminderIntervalHours !== undefined) {
      sql += ', reminder_interval_hours = ?';
      params.push(parseInt(reminderIntervalHours) || 0);
    }

    if (reminderQuietStart !== undefined) {
      sql += ', reminder_quiet_start = ?';
      params.push(parseInt(reminderQuietStart) ?? 22);
    }

    if (reminderQuietEnd !== undefined) {
      sql += ', reminder_quiet_end = ?';
      params.push(parseInt(reminderQuietEnd) ?? 8);
    }

    if (allowManual !== undefined) {
      sql += ', allow_manual = ?';
      params.push(allowManual ? 1 : 0);
    }

    if (password) {
      const hash = await bcrypt.hash(password, 12);
      sql += ', password_hash = ?';
      params.push(hash);
    }

    sql += ', updated_at = NOW() WHERE id = ?';
    params.push(id);

    await query(sql, params);

    if (allowedTemplates !== undefined) {
      await query('DELETE FROM user_templates WHERE user_id = ?', [id]);
      if (allowedTemplates.length > 0) {
        for (const tid of allowedTemplates) {
          await query('INSERT IGNORE INTO user_templates (user_id, template_id) VALUES (?, ?)', [id, tid]);
        }
      }
    }

    return res.json({ success: true });
  } catch (err) {
    console.error('[Admin] Update user error:', err);
    return res.status(500).json({ error: 'Failed to update user.' });
  }
});

// DELETE /api/admin/users/:id – delete client
router.delete('/users/:id', async (req, res) => {
  try {
    const { id } = req.params;
    if (parseInt(id) === req.session.userId) {
      return res.status(400).json({ error: 'Cannot delete your own account.' });
    }
    await query('DELETE FROM users WHERE id = ?', [id]);
    return res.json({ success: true });
  } catch (err) {
    console.error('[Admin] Delete user error:', err);
    return res.status(500).json({ error: 'Failed to delete user.' });
  }
});

// POST /api/admin/users/:id/sync – force sync for a user
router.post('/users/:id/sync', async (req, res) => {
  try {
    const { id } = req.params;
    const result = await syncLeadsForUser(parseInt(id));
    return res.json(result);
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Sync failed.' });
  }
});

// GET /api/admin/stats – dashboard stats
router.get('/stats', async (req, res) => {
  try {
    const [totals] = await query(
      `SELECT
        (SELECT COUNT(*) FROM users WHERE is_admin = 0) as total_clients,
        (SELECT COUNT(*) FROM leads) as total_leads,
        (SELECT COUNT(*) FROM leads WHERE status = 'new') as new_leads,
        (SELECT COUNT(*) FROM leads WHERE status = 'open') as open_leads,
        (SELECT COUNT(*) FROM leads WHERE status = 'closed') as closed_leads,
        (SELECT COUNT(*) FROM sheet_configs WHERE is_active = 1) as connected_sheets`
    );
    return res.json(totals);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch stats.' });
  }
});

// GET /api/admin/users/:id/sheet – get sheet config for client
router.get('/users/:id/sheet', async (req, res) => {
  try {
    const { id } = req.params;
    const rows = await query(
      'SELECT * FROM sheet_configs WHERE user_id = ? AND is_active = 1 LIMIT 1',
      [id]
    );
    return res.json(rows[0] || null);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch sheet config.' });
  }
});

// POST /api/admin/users/:id/sheet – save sheet config for client
router.post('/users/:id/sheet', async (req, res) => {
  try {
    const { id } = req.params;
    const { sheetUrl, sheetName = 'Sheet1', headerRow = 1, columnMapping } = req.body;

    if (!sheetUrl) {
      return res.status(400).json({ error: 'Google Sheet URL is required.' });
    }

    const parsed = parseSheetInput(sheetUrl, sheetName);
    if (!parsed) {
      return res.status(400).json({ error: 'Invalid Google Sheet URL or ID.' });
    }
    const sheetId = parsed.sheetId;

    const existing = await query(
      'SELECT id FROM sheet_configs WHERE user_id = ?',
      [id]
    );

    if (existing.length) {
      await query(
        `UPDATE sheet_configs SET sheet_id = ?, sheet_name = ?, header_row = ?,
         column_mapping = ?, is_active = 1, updated_at = NOW()
         WHERE user_id = ?`,
        [sheetId, sheetName, headerRow, JSON.stringify(columnMapping || {}), id]
      );
    } else {
      await query(
        `INSERT INTO sheet_configs (user_id, sheet_id, sheet_name, header_row, column_mapping)
         VALUES (?, ?, ?, ?, ?)`,
        [id, sheetId, sheetName, headerRow, JSON.stringify(columnMapping || {})]
      );
    }

    // Trigger sync for this user immediately after saving
    try {
      await syncLeadsForUser(parseInt(id));
    } catch (syncErr) {
      console.error('[Admin] Sync after save error:', syncErr.message);
    }

    return res.json({ success: true, sheetId });
  } catch (err) {
    console.error('[Admin] Save sheet error:', err);
    return res.status(500).json({ error: 'Failed to save sheet config.' });
  }
});

// POST /api/admin/users/:id/test-connection – test sheet connection for client
router.post('/users/:id/test-connection', async (req, res) => {
  try {
    const { sheetUrl, sheetName = 'Sheet1' } = req.body;
    const result = await testSheetConnection(sheetUrl, sheetName);
    return res.json(result);
  } catch (err) {
    console.error('[Admin] Test connection error:', err);
    return res.status(500).json({ error: err.message || 'Connection test failed.' });
  }
});
// GET /api/admin/users/:id/columns – get available columns from connected sheet for client
router.get('/users/:id/columns', async (req, res) => {
  try {
    const { id } = req.params;
    const rows = await query(
      'SELECT sheet_id, sheet_name, header_row FROM sheet_configs WHERE user_id = ? AND is_active = 1 LIMIT 1',
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'No sheet configured.' });
    }
    const { sheet_id, sheet_name, header_row } = rows[0];
    const headers = await getSheetHeaders(sheet_id, sheet_name, header_row);
    return res.json({ headers });
  } catch (err) {
    console.error('[Admin] Get columns error:', err);
    return res.status(500).json({ error: err.message || 'Failed to get columns.' });
  }
});

// GET /api/admin/users/:id/sheets – list all client sheets
router.get('/users/:id/sheets', async (req, res) => {
  try {
    const { id } = req.params;
    const rows = await query(
      'SELECT * FROM sheet_configs WHERE user_id = ? AND is_active = 1',
      [id]
    );
    return res.json(rows);
  } catch (err) {
    console.error('[Admin] Get user sheets error:', err);
    return res.status(500).json({ error: 'Failed to fetch user sheets.' });
  }
});

// POST /api/admin/users/:id/sheets – add client sheet
router.post('/users/:id/sheets', async (req, res) => {
  try {
    const userId = req.params.id;
    const { sheetUrl, sheetName = 'Sheet1', headerRow = 1, columnMapping } = req.body;

    if (!sheetUrl) {
      return res.status(400).json({ error: 'Google Sheet URL is required.' });
    }

    const parsed = parseSheetInput(sheetUrl, sheetName);
    if (!parsed) {
      return res.status(400).json({ error: 'Invalid Google Sheet URL or ID.' });
    }
    const sheetId = parsed.sheetId;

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

    // Trigger sync for this user immediately after saving
    try {
      await syncLeadsForUser(parseInt(userId));
    } catch (syncErr) {
      console.error('[Admin] Sync after save error:', syncErr.message);
    }

    return res.json({ success: true, sheetId, configId });
  } catch (err) {
    console.error('[Admin] Save sheet error:', err);
    return res.status(500).json({ error: 'Failed to save sheet config.' });
  }
});

// DELETE /api/admin/users/:id/sheets/:sheetConfigId – disconnect client sheet
router.delete('/users/:id/sheets/:sheetConfigId', async (req, res) => {
  try {
    const userId = req.params.id;
    const { sheetConfigId } = req.params;

    await query('DELETE FROM sheet_configs WHERE id = ? AND user_id = ?', [sheetConfigId, userId]);
    await query('DELETE FROM leads WHERE sheet_config_id = ?', [sheetConfigId]);

    return res.json({ success: true });
  } catch (err) {
    console.error('[Admin] Delete user sheet error:', err);
    return res.status(500).json({ error: 'Failed to delete sheet config.' });
  }
});

// GET /api/admin/users/:id/sheets/:sheetConfigId/columns – get client columns from specific sheet config
router.get('/users/:id/sheets/:sheetConfigId/columns', async (req, res) => {
  try {
    const userId = req.params.id;
    const { sheetConfigId } = req.params;
    const rows = await query(
      'SELECT sheet_id, sheet_name, header_row FROM sheet_configs WHERE id = ? AND user_id = ? AND is_active = 1',
      [sheetConfigId, userId]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Sheet config not found.' });
    }
    const { sheet_id, sheet_name, header_row } = rows[0];
    const headers = await getSheetHeaders(sheet_id, sheet_name, header_row);
    return res.json({ headers });
  } catch (err) {
    console.error('[Admin] Get user columns error:', err);
    return res.status(500).json({ error: err.message || 'Failed to get columns.' });
  }
});

// GET /api/admin/whatsapp-templates – list all templates
router.get('/whatsapp-templates', async (req, res) => {
  try {
    const templates = await query('SELECT * FROM whatsapp_templates ORDER BY created_at DESC');
    return res.json(templates);
  } catch (err) {
    console.error('[Admin] GET templates error:', err);
    return res.status(500).json({ error: 'Failed to fetch templates.' });
  }
});

// POST /api/admin/whatsapp-templates – create template
router.post('/whatsapp-templates', async (req, res) => {
  try {
    const { templateName, messageId, description } = req.body;
    if (!templateName || !messageId) {
      return res.status(400).json({ error: 'Template Name and Message ID are required.' });
    }

    const existing = await query('SELECT id FROM whatsapp_templates WHERE template_name = ?', [templateName.trim()]);
    if (existing.length) {
      return res.status(409).json({ error: 'Template Name already exists.' });
    }

    const result = await query(
      'INSERT INTO whatsapp_templates (template_name, message_id, description) VALUES (?, ?, ?)',
      [templateName.trim(), messageId.trim(), description || null]
    );

    return res.status(201).json({ success: true, templateId: result.insertId });
  } catch (err) {
    console.error('[Admin] POST template error:', err);
    return res.status(500).json({ error: 'Failed to create template.' });
  }
});

// PUT /api/admin/whatsapp-templates/:id – update template
router.put('/whatsapp-templates/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { templateName, messageId, description } = req.body;

    if (!templateName || !messageId) {
      return res.status(400).json({ error: 'Template Name and Message ID are required.' });
    }

    const existing = await query(
      'SELECT id FROM whatsapp_templates WHERE template_name = ? AND id != ?',
      [templateName.trim(), id]
    );
    if (existing.length) {
      return res.status(409).json({ error: 'Template Name already exists.' });
    }

    await query(
      'UPDATE whatsapp_templates SET template_name = ?, message_id = ?, description = ? WHERE id = ?',
      [templateName.trim(), messageId.trim(), description || null, id]
    );

    return res.json({ success: true });
  } catch (err) {
    console.error('[Admin] PUT template error:', err);
    return res.status(500).json({ error: 'Failed to update template.' });
  }
});

// DELETE /api/admin/whatsapp-templates/:id – delete template
router.delete('/whatsapp-templates/:id', async (req, res) => {
  try {
    const { id } = req.params;
    await query('DELETE FROM whatsapp_templates WHERE id = ?', [id]);
    return res.json({ success: true });
  } catch (err) {
    console.error('[Admin] DELETE template error:', err);
    return res.status(500).json({ error: 'Failed to delete template.' });
  }
});

module.exports = router;
