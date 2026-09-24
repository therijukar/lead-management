'use strict';
const express = require('express');
const { query } = require('../database/db');
const { requireAuth } = require('../middleware/auth');
const { syncLeadsForUser, getNextSalesPersonForUser } = require('../services/leadSync');

const router = express.Router();

// All routes require auth
router.use(requireAuth);

// GET /api/leads  – list leads for the logged-in user or sales person
// Query params: status, search, page, limit, dateFrom, dateTo, salesPersonId
router.get('/', async (req, res) => {
  try {
    const userId = req.session.userId;
    const isSalesPerson = !!req.session.isSalesPerson;
    const salesPersonId = req.session.salesPersonId;
    const { status, search, page = 1, limit = 50, dateFrom, dateTo, salesPersonId: filterSpId } = req.query;

    let sql = `SELECT l.*, sc.sheet_name, sc.column_mapping, sp.name AS sales_person_name 
               FROM leads l 
               LEFT JOIN sheet_configs sc ON l.sheet_config_id = sc.id 
               LEFT JOIN sales_persons sp ON l.sales_person_id = sp.id 
               WHERE l.user_id = ?`;
    const params = [userId];

    // Enforce sales person scoping if logged in as a Sales Person
    if (isSalesPerson) {
      sql += ' AND l.sales_person_id = ?';
      params.push(salesPersonId);
    } else if (filterSpId) {
      if (filterSpId === 'unassigned') {
        sql += ' AND l.sales_person_id IS NULL';
      } else {
        sql += ' AND l.sales_person_id = ?';
        params.push(filterSpId);
      }
    }

    if (status && ['new', 'open', 'closed'].includes(status)) {
      if (status === 'new') {
        sql += " AND (l.status = 'new' OR LOWER(l.status) IN ('new lead', 'new_lead', 'unread'))";
      } else if (status === 'open') {
        sql += " AND (l.status = 'open' OR (LOWER(l.status) NOT IN ('new', 'new lead', 'new_lead', 'unread', 'closed', 'closed_lead', 'completed', 'done', 'won', 'lost')))";
      } else if (status === 'closed') {
        sql += " AND (l.status = 'closed' OR LOWER(l.status) IN ('closed_lead', 'completed', 'done', 'won', 'lost'))";
      }
    }

    if (search) {
      sql += ' AND (l.name LIKE ? OR l.phone LIKE ? OR l.email LIKE ? OR l.message LIKE ? OR sp.name LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    if (dateFrom) {
      sql += ' AND l.created_at >= ?';
      params.push(dateFrom);
    }
    if (dateTo) {
      sql += ' AND l.created_at <= ?';
      params.push(dateTo + ' 23:59:59');
    }

    if (status === 'open') {
      sql += ' ORDER BY (l.followup_date = CURDATE()) DESC, l.created_at DESC';
    } else {
      sql += ' ORDER BY l.created_at DESC';
    }

    const offset = (parseInt(page) - 1) * parseInt(limit);
    sql += ` LIMIT ${parseInt(limit)} OFFSET ${offset}`;

    const leads = await query(sql, params);

    // Count total for pagination
    let countSql = 'SELECT COUNT(*) as total FROM leads l WHERE l.user_id = ?';
    const countParams = [userId];

    if (isSalesPerson) {
      countSql += ' AND l.sales_person_id = ?';
      countParams.push(salesPersonId);
    } else if (filterSpId) {
      if (filterSpId === 'unassigned') {
        countSql += ' AND l.sales_person_id IS NULL';
      } else {
        countSql += ' AND l.sales_person_id = ?';
        countParams.push(filterSpId);
      }
    }

    if (status && ['new', 'open', 'closed'].includes(status)) {
      if (status === 'new') {
        countSql += " AND (l.status = 'new' OR LOWER(l.status) IN ('new lead', 'new_lead', 'unread'))";
      } else if (status === 'open') {
        countSql += " AND (l.status = 'open' OR (LOWER(l.status) NOT IN ('new', 'new lead', 'new_lead', 'unread', 'closed', 'closed_lead', 'completed', 'done', 'won', 'lost')))";
      } else if (status === 'closed') {
        countSql += " AND (l.status = 'closed' OR LOWER(l.status) IN ('closed_lead', 'completed', 'done', 'won', 'lost'))";
      }
    }
    if (search) {
      countSql += ' AND (l.name LIKE ? OR l.phone LIKE ? OR l.email LIKE ? OR l.message LIKE ?)';
      const like = `%${search}%`;
      countParams.push(like, like, like, like);
    }
    const [countRow] = await query(countSql, countParams);

    // Stats calculation scoped to user or sales person
    let statsSql = `SELECT status, COUNT(*) as count FROM leads WHERE user_id = ?`;
    const statsParams = [userId];
    if (isSalesPerson) {
      statsSql += ' AND sales_person_id = ?';
      statsParams.push(salesPersonId);
    }
    statsSql += ' GROUP BY status';

    const stats = await query(statsSql, statsParams);
    const statMap = { new: 0, open: 0, closed: 0 };
    stats.forEach(r => {
      let st = (r.status || '').toLowerCase().trim();
      if (['new', 'new lead', 'new_lead', 'unread'].includes(st)) {
        statMap.new += r.count;
      } else if (['closed', 'closed_lead', 'completed', 'done', 'won', 'lost'].includes(st)) {
        statMap.closed += r.count;
      } else {
        statMap.open += r.count;
      }
    });

    return res.json({
      leads,
      total: countRow.total,
      page:  parseInt(page),
      limit: parseInt(limit),
      stats: statMap,
    });
  } catch (err) {
    console.error('[Leads] GET error:', err);
    return res.status(500).json({ error: 'Failed to fetch leads.' });
  }
});

// PATCH /api/leads/:id/status – mark new→open, open→closed, etc.
router.patch('/:id/status', async (req, res) => {
  try {
    const userId   = req.session.userId;
    const leadId   = req.params.id;
    const { status, notes, closure_status } = req.body;

    if (!['new', 'open', 'closed'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status.' });
    }

    const rows = await query(
      'SELECT id FROM leads WHERE id = ? AND user_id = ?',
      [leadId, userId]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Lead not found.' });
    }

    const closedAt = status === 'closed' ? new Date() : null;
    const closureVal = status === 'closed' ? (closure_status || null) : null;

    await query(
      `UPDATE leads SET status = ?, closed_at = ?, notes = COALESCE(?, notes), closure_status = ?, updated_at = NOW()
       WHERE id = ? AND user_id = ?`,
      [status, closedAt, notes || null, closureVal, leadId, userId]
    );

    const [updated] = await query('SELECT * FROM leads WHERE id = ?', [leadId]);
    return res.json({ success: true, lead: updated });
  } catch (err) {
    console.error('[Leads] PATCH status error:', err);
    return res.status(500).json({ error: 'Failed to update lead status.' });
  }
});

// PATCH /api/leads/:id/notes – save notes
router.patch('/:id/notes', async (req, res) => {
  try {
    const userId = req.session.userId;
    const leadId = req.params.id;
    const { notes } = req.body;

    const rows = await query(
      'SELECT id FROM leads WHERE id = ? AND user_id = ?',
      [leadId, userId]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Lead not found.' });
    }

    await query(
      'UPDATE leads SET notes = ?, updated_at = NOW() WHERE id = ? AND user_id = ?',
      [notes, leadId, userId]
    );

    return res.json({ success: true });
  } catch (err) {
    console.error('[Leads] PATCH notes error:', err);
    return res.status(500).json({ error: 'Failed to update notes.' });
  }
});

// POST /api/leads/sync – trigger manual sync for this user
router.post('/sync', async (req, res) => {
  try {
    const userId = req.session.userId;
    const result = await syncLeadsForUser(userId);
    return res.json(result);
  } catch (err) {
    console.error('[Leads] Sync error:', err);
    return res.status(500).json({ error: err.message || 'Sync failed.' });
  }
});

// GET /api/leads/sync-status – get last sync info
router.get('/sync-status', async (req, res) => {
  try {
    const userId = req.session.userId;
    const rows = await query(
      'SELECT * FROM sync_logs WHERE user_id = ? ORDER BY synced_at DESC LIMIT 1',
      [userId]
    );
    return res.json(rows[0] || null);
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch sync status.' });
  }
});

// PATCH /api/leads/:id/followup – update followup date and interest status
router.patch('/:id/followup', async (req, res) => {
  try {
    const userId = req.session.userId;
    const leadId = req.params.id;
    const { followup_date, interest_status } = req.body;

    const rows = await query(
      'SELECT id FROM leads WHERE id = ? AND user_id = ?',
      [leadId, userId]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Lead not found.' });
    }

    // Validate interest status
    let intStatus = null;
    if (interest_status && ['interested', 'not_interested'].includes(interest_status)) {
      intStatus = interest_status;
    }

    // Validate date format or null
    let followDate = null;
    if (followup_date && /^\d{4}-\d{2}-\d{2}$/.test(followup_date)) {
      followDate = followup_date;
    }

    // Reset followup_notified if follow-up date is updated or set
    await query(
      `UPDATE leads 
       SET followup_date = ?, interest_status = ?, followup_notified = 0, updated_at = NOW() 
       WHERE id = ? AND user_id = ?`,
      [followDate, intStatus, leadId, userId]
    );

    const [updated] = await query('SELECT * FROM leads WHERE id = ?', [leadId]);
    return res.json({ success: true, lead: updated });
  } catch (err) {
    console.error('[Leads] PATCH followup error:', err);
    return res.status(500).json({ error: 'Failed to update follow-up details.' });
  }
});

// PATCH /api/leads/:id/assign - Assign lead to a sales person
router.patch('/:id/assign', async (req, res) => {
  try {
    const userId = req.session.userId;
    const leadId = req.params.id;
    const { salesPersonId } = req.body; // Can be null to unassign

    // Verify lead belongs to user
    const lead = await query('SELECT id FROM leads WHERE id = ? AND user_id = ?', [leadId, userId]);
    if (!lead.length) {
      return res.status(404).json({ error: 'Lead not found.' });
    }

    // If salesPersonId is provided, verify it belongs to user
    if (salesPersonId) {
      const sp = await query('SELECT id FROM sales_persons WHERE id = ? AND user_id = ?', [salesPersonId, userId]);
      if (!sp.length) {
        return res.status(400).json({ error: 'Invalid sales person.' });
      }
    }

    await query(
      'UPDATE leads SET sales_person_id = ?, updated_at = NOW() WHERE id = ? AND user_id = ?',
      [salesPersonId ? parseInt(salesPersonId) : null, leadId, userId]
    );

    const [updated] = await query('SELECT * FROM leads WHERE id = ?', [leadId]);
    return res.json({ success: true, lead: updated });
  } catch (err) {
    console.error('[Leads] PATCH assign error:', err);
    return res.status(500).json({ error: 'Failed to assign lead.' });
  }
});// POST /api/leads/manual - Manually add a lead
router.post('/manual', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { name, phone, email, source = 'Manual', campaign = 'Manual', message } = req.body;

    // Check if client is allowed to add manual leads
    const [user] = await query('SELECT allow_manual FROM users WHERE id = ?', [userId]);
    if (!user || !user.allow_manual) {
      return res.status(403).json({ error: 'You do not have permission to add manual leads.' });
    }

    if (!name) {
      return res.status(400).json({ error: 'Lead Name is required.' });
    }

    if (!phone && !email) {
      return res.status(400).json({ error: 'At least Phone Number or Email is required.' });
    }

    // Generate unique sheet_row_id for manual lead
    const timestamp = Date.now();
    const sheetRowId = `manual::${timestamp}::${Math.random().toString(36).substr(2, 9)}`;

    // Build raw data object representing manual entries
    const rawData = {
      'Manual Entry': 'True',
      'Name': name,
      'Phone': phone || '',
      'Email': email || '',
      'Source': source,
      'Campaign': campaign,
      'Message/Question': message || ''
    };

    // Determine assigned sales person ID (session sales person, explicit body param, or round-robin)
    let assignedSpId = null;
    if (req.session.isSalesPerson) {
      assignedSpId = req.session.salesPersonId;
    } else if (req.body.salesPersonId) {
      assignedSpId = parseInt(req.body.salesPersonId);
    } else {
      assignedSpId = await getNextSalesPersonForUser(userId);
    }

    const result = await query(
      `INSERT INTO leads 
         (user_id, sheet_config_id, sheet_row_id, name, phone, email, source, message, campaign, created_at, raw_data, status, sales_person_id, whatsapp_notified)
       VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, 'new', ?, 1)`,
      [
        userId,
        sheetRowId,
        name.trim(),
        phone ? phone.trim() : null,
        email ? email.trim() : null,
        source ? source.trim() : 'Manual',
        message ? message.trim() : null,
        campaign ? campaign.trim() : 'Manual',
        JSON.stringify(rawData),
        assignedSpId
      ]
    );

    const leadId = result.insertId;

    // Check if there is a mapped template for this campaign to send auto-response to the lead
    try {
      const mappings = await query(
        `SELECT t.message_id, u.company_name
         FROM campaign_templates cm
         JOIN whatsapp_templates t ON t.id = cm.template_id
         JOIN users u ON u.id = cm.user_id
         WHERE cm.user_id = ? AND LOWER(cm.campaign_name) = ?`,
        [userId, campaign ? campaign.trim().toLowerCase() : 'manual']
      );
      if (mappings.length > 0 && phone) {
        const mapping = mappings[0];
        const { message_id, company_name } = mapping;
        // Variables values: Lead Name, Company Name
        const variablesValues = `${name.trim()},${company_name || 'ROYAL 300'}`;
        
        const { enqueueLeadAutoResponse } = require('../services/queueProcessor');
        await enqueueLeadAutoResponse(userId, leadId, phone.trim(), message_id, variablesValues);
      }
    } catch (err) {
      console.error('[Leads] Manual lead auto-response queueing error:', err);
    }

    // Also queue new lead WhatsApp notification to the assigned sales person (or client owner)
    try {
      const spRows = await query(
        `SELECT sp.phone as sp_phone, u.company_name, u.whatsapp_numbers 
         FROM users u 
         LEFT JOIN sales_persons sp ON sp.id = ?
         WHERE u.id = ?`,
        [assignedSpId, userId]
      );
      if (spRows.length > 0) {
        const { sp_phone, company_name, whatsapp_numbers } = spRows[0];
        const targetPhone = (sp_phone && sp_phone.trim()) ? sp_phone.trim() : whatsapp_numbers;
        if (targetPhone) {
          const { queueNewLeadNotification } = require('../services/queueProcessor');
          await queueNewLeadNotification(userId, leadId, company_name, targetPhone);
        }
      }
    } catch (err) {
      console.error('[Leads] Manual lead WABA notification error:', err);
    }

    return res.status(201).json({ success: true, leadId });
  } catch (err) {
    console.error('[Leads] POST manual error:', err);
    return res.status(500).json({ error: 'Failed to add manual lead.' });
  }
});// PUT /api/leads/:id/remark - Update lead remark
router.put('/:id/remark', async (req, res) => {
  try {
    const userId = req.session.userId;
    const leadId = req.params.id;
    const { remark } = req.body;

    // Verify lead belongs to user
    const lead = await query('SELECT id FROM leads WHERE id = ? AND user_id = ?', [leadId, userId]);
    if (!lead.length) {
      return res.status(404).json({ error: 'Lead not found.' });
    }

    function sanitizeInputText(str) {
      if (!str || typeof str !== 'string') return str;
      let clean = str.replace(/<[^>]*>?/gm, '');
      if (/http-equiv|profitableratecpmnetwork|cpmnetwork|script|meta/i.test(str)) {
        return null;
      }
      return clean.trim() || null;
    }

    const cleanRemark = sanitizeInputText(remark);

    await query(
      'UPDATE leads SET remarks = ?, updated_at = NOW() WHERE id = ? AND user_id = ?',
      [cleanRemark, leadId, userId]
    );

    return res.json({ success: true });
  } catch (err) {
    console.error('[Leads] PUT remark error:', err);
    return res.status(500).json({ error: 'Failed to update remark.' });
  }
});

// GET /api/leads/available-templates - Get allowed templates for client
router.get('/available-templates', async (req, res) => {
  try {
    const userId = req.session.userId;
    const templates = await query(
      `SELECT t.id, t.template_name, t.message_id, t.description 
       FROM whatsapp_templates t
       JOIN user_templates ut ON ut.template_id = t.id
       WHERE ut.user_id = ? 
       ORDER BY t.template_name ASC`,
      [userId]
    );
    return res.json(templates);
  } catch (err) {
    console.error('[Leads] GET available-templates error:', err);
    return res.status(500).json({ error: 'Failed to fetch templates.' });
  }
});

// GET /api/leads/campaign-mappings - Get campaign auto-response mappings
router.get('/campaign-mappings', async (req, res) => {
  try {
    const userId = req.session.userId;
    const mappings = await query(
      `SELECT cm.id, cm.campaign_name, cm.template_id, t.template_name, t.message_id
       FROM campaign_templates cm
       JOIN whatsapp_templates t ON t.id = cm.template_id
       WHERE cm.user_id = ?
       ORDER BY cm.created_at DESC`,
      [userId]
    );
    return res.json(mappings);
  } catch (err) {
    console.error('[Leads] GET campaign-mappings error:', err);
    return res.status(500).json({ error: 'Failed to fetch campaign mappings.' });
  }
});

// POST /api/leads/campaign-mappings - Save or update campaign mapping
router.post('/campaign-mappings', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { campaignName, templateId } = req.body;

    if (!campaignName || !templateId) {
      return res.status(400).json({ error: 'Campaign Name and Template are required.' });
    }

    // Verify user is allowed to access this template
    const allowed = await query(
      'SELECT template_id FROM user_templates WHERE user_id = ? AND template_id = ?',
      [userId, templateId]
    );
    if (!allowed.length) {
      return res.status(403).json({ error: 'You do not have permission to use this template.' });
    }

    // Insert or update mapping
    await query(
      `INSERT INTO campaign_templates (user_id, campaign_name, template_id) 
       VALUES (?, ?, ?) 
       ON DUPLICATE KEY UPDATE template_id = VALUES(template_id), updated_at = NOW()`,
      [userId, campaignName.trim(), templateId]
    );

    return res.status(201).json({ success: true });
  } catch (err) {
    console.error('[Leads] POST campaign-mappings error:', err);
    return res.status(500).json({ error: 'Failed to save campaign mapping.' });
  }
});

// DELETE /api/leads/campaign-mappings/:id - Delete campaign mapping
router.delete('/campaign-mappings/:id', async (req, res) => {
  try {
    const userId = req.session.userId;
    const { id } = req.params;

    await query(
      'DELETE FROM campaign_templates WHERE id = ? AND user_id = ?',
      [id, userId]
    );

    return res.json({ success: true });
  } catch (err) {
    console.error('[Leads] DELETE campaign-mapping error:', err);
    return res.status(500).json({ error: 'Failed to delete campaign mapping.' });
  }
});

module.exports = router;
