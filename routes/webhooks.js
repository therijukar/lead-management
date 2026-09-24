'use strict';
const express = require('express');
const { query } = require('../database/db');
const { getNextSalesPersonForUser } = require('../services/leadSync');

const router = express.Router();

/**
 * Format chat_history array or string into a clean transcript note
 */
function formatChatTranscript(chatHistory, handoffReason) {
  let transcript = `--- WhatsApp AI Handoff (${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}) ---\n`;
  if (handoffReason) {
    transcript += `Handoff Reason: ${handoffReason}\n`;
  }
  if (Array.isArray(chatHistory) && chatHistory.length > 0) {
    transcript += `Chat Transcript:\n`;
    chatHistory.forEach((msg) => {
      let dir = '[Msg]';
      if (msg.direction === 'inbound') dir = '[Customer]';
      else if (msg.direction === 'outbound') dir = '[AI Agent]';
      else if (msg.direction) dir = `[${msg.direction}]`;
      
      const content = msg.content || msg.text || msg.message || '';
      transcript += `  ${dir}: ${content}\n`;
    });
  } else if (typeof chatHistory === 'string' && chatHistory.trim()) {
    transcript += `Chat Transcript:\n${chatHistory.trim()}\n`;
  }
  return transcript.trim();
}

/**
 * Helper to normalize incoming status values to dashboard tab status standards ('new', 'open', 'closed')
 */
function normalizeLeadStatus(rawStatus, defaultStatus = 'new') {
  if (!rawStatus || typeof rawStatus !== 'string') return defaultStatus;
  const s = rawStatus.trim().toLowerCase();
  if (s === 'new' || s === 'new lead' || s === 'new_lead' || s === 'unread') return 'new';
  if (s === 'closed' || s === 'closed_lead' || s === 'completed' || s === 'done' || s === 'won' || s === 'lost') return 'closed';
  return 'open';
}

/**
 * Helper to resolve target Client User ID using flexible methods:
 * 1. Route path parameter (/whatsapp-lead/:client_identifier)
 * 2. Body/Header/Query client_id or user_id
 * 3. Client username or company_name / business_name
 * 4. Default fallback to primary active client
 */
async function resolveTargetUser(req) {
  const routeIdentifier = req.params.client_identifier || req.query.client_id || req.query.user_id;
  const bodyUser = req.body.user_id || req.body.client_id;
  const headerUser = req.headers['x-client-id'] || req.headers['x-user-id'];
  const clientUsername = req.body.client_username || req.body.username || req.query.username;
  const companyName = req.body.company_name || req.body.business_name || req.query.company_name || req.query.business_name;

  const candidateId = bodyUser || headerUser || routeIdentifier;

  if (candidateId) {
    if (/^\d+$/.test(String(candidateId))) {
      const rows = await query('SELECT id FROM users WHERE id = ? AND is_admin = 0 AND is_active = 1', [candidateId]);
      if (rows.length > 0) return rows[0].id;
    }
    const uRows = await query('SELECT id FROM users WHERE username = ? AND is_admin = 0 AND is_active = 1', [candidateId]);
    if (uRows.length > 0) return uRows[0].id;
  }

  if (clientUsername) {
    const uRows = await query('SELECT id FROM users WHERE username = ? AND is_admin = 0 AND is_active = 1', [clientUsername]);
    if (uRows.length > 0) return uRows[0].id;
  }

  if (companyName) {
    const cRows = await query('SELECT id FROM users WHERE LOWER(company_name) = ? AND is_admin = 0 AND is_active = 1', [companyName.toLowerCase().trim()]);
    if (cRows.length > 0) return cRows[0].id;
  }

  const activeUsers = await query('SELECT id FROM users WHERE is_admin = 0 AND is_active = 1 ORDER BY id ASC LIMIT 1');
  return activeUsers.length ? activeUsers[0].id : 1;
}

/**
 * Controller for incoming WhatsApp AI Agent lead handoffs
 */
async function handleWhatsappLeadWebhook(req, res) {
  console.log('[Webhook WhatsApp AI] Incoming payload:', JSON.stringify(req.body, null, 2));

  try {
    // 1. Authentication / Security Check
    const providedSecret = req.headers['x-webhook-secret'] || 
      (req.headers['authorization'] ? req.headers['authorization'].replace(/^Bearer\s+/i, '').trim() : null);

    const expectedSecret = process.env.WHATSAPP_AI_WEBHOOK_SECRET || 'royal300_ai_webhook_secret_key_2026';

    if (!providedSecret || providedSecret !== expectedSecret) {
      console.warn(`[Webhook WhatsApp AI] Unauthorized request. Provided secret: ${providedSecret || 'none'}`);
      return res.status(401).json({
        status: 'error',
        error: 'Unauthorized: Invalid or missing secret token.'
      });
    }

    // 2. Validate Body
    const {
      phone,
      name,
      source,
      status,
      handoff_reason,
      remarks,
      chat_history
    } = req.body || {};

    if (!phone || !String(phone).trim()) {
      return res.status(400).json({
        status: 'error',
        error: 'Phone number is required.'
      });
    }

    const rawPhone = String(phone).trim();
    const cleanDigits = rawPhone.replace(/\D/g, '');
    const tenDigits = cleanDigits.length === 12 && cleanDigits.startsWith('91') ? cleanDigits.slice(2) : cleanDigits;
    const twelveDigits = cleanDigits.length === 10 ? '91' + cleanDigits : cleanDigits;

    // 3. Resolve target Client User ID first
    const targetUserId = await resolveTargetUser(req);

    // 4. Search for existing lead by phone variants SCOPED strictly to targetUserId
    const existingLeads = await query(
      `SELECT id, user_id, notes, remarks, status, sales_person_id 
       FROM leads 
       WHERE user_id = ? AND (phone = ? OR phone = ? OR phone = ? OR phone = ? OR REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', '') = ?)
       LIMIT 1`,
      [targetUserId, rawPhone, cleanDigits, tenDigits, twelveDigits, cleanDigits]
    );

    let leadId = null;
    const transcriptNote = formatChatTranscript(chat_history, handoff_reason);
    const existing = existingLeads.length > 0 ? existingLeads[0] : null;

    if (existing) {
      // ─── LEAD EXISTS: Update & Re-open Record ─────────────────────
      leadId = existing.id;

      const newStatus = normalizeLeadStatus(status, 'open');
      const statusRemark = (status && status !== 'open' && status !== 'Handed Off / Requires Follow-up') ? `Status: ${status}` : null;
      const updatedRemarks = remarks ? remarks.trim() : (statusRemark || existing.remarks);
      const updatedNotes = existing.notes ? `${existing.notes}\n\n${transcriptNote}` : transcriptNote;

      let spId = existing.sales_person_id;
      if (!spId) {
        spId = await getNextSalesPersonForUser(targetUserId);
      }

      await query(
        `UPDATE leads 
         SET remarks = ?, 
             status = ?, 
             notes = ?, 
             closed_at = NULL, 
             closure_status = NULL, 
             interest_status = NULL, 
             sales_person_id = COALESCE(sales_person_id, ?), 
             updated_at = NOW() 
         WHERE id = ?`,
        [updatedRemarks || null, newStatus, updatedNotes, spId, leadId]
      );

      console.log(`[Webhook WhatsApp AI] Updated & re-opened lead ID ${leadId} for Client User ${targetUserId} (Phone: ${rawPhone}, Status: ${newStatus}, Assigned SP: ${spId || 'None'})`);
    } else {
      // ─── LEAD DOES NOT EXIST: Insert New Record ──────────────────
      const assignedSpId = await getNextSalesPersonForUser(targetUserId);
      const leadSource = source || 'WhatsApp AI Agent';
      const leadStatus = normalizeLeadStatus(status, 'new');
      const leadName = name ? name.trim() : 'WhatsApp AI Lead';
      const statusText = (status && status !== 'new' && status !== 'New Lead') ? `Status: ${status}` : null;
      const leadRemarks = remarks ? remarks.trim() : (handoff_reason ? `Handoff: ${handoff_reason}` : statusText);
      const sheetRowId = `wa_ai_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

      const insertResult = await query(
        `INSERT INTO leads 
           (user_id, sheet_config_id, sheet_row_id, name, phone, source, status, remarks, notes, sales_person_id, created_at, updated_at) 
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
        [
          targetUserId,
          sheetRowId,
          leadName,
          rawPhone,
          leadSource,
          leadStatus,
          leadRemarks,
          transcriptNote,
          assignedSpId
        ]
      );

      leadId = insertResult.insertId;
      console.log(`[Webhook WhatsApp AI] Created new lead ID ${leadId} for Client User ${targetUserId} (Phone: ${rawPhone}, Assigned SP: ${assignedSpId || 'None'})`);

      // Enqueue notification to assigned sales person or client owner
      try {
        const spRows = await query(
          `SELECT sp.phone as sp_phone, u.company_name, u.whatsapp_numbers 
           FROM users u 
           LEFT JOIN sales_persons sp ON sp.id = ?
           WHERE u.id = ?`,
          [assignedSpId, targetUserId]
        );
        if (spRows.length > 0) {
          const { sp_phone, company_name, whatsapp_numbers } = spRows[0];
          const targetPhone = (sp_phone && sp_phone.trim()) ? sp_phone.trim() : whatsapp_numbers;
          if (targetPhone) {
            const { queueNewLeadNotification } = require('../services/queueProcessor');
            await queueNewLeadNotification(targetUserId, leadId, company_name, targetPhone);
          }
        }
      } catch (notifErr) {
        console.error('[Webhook WhatsApp AI] Notification queueing error:', notifErr.message);
      }
    }

    // 4. Return Success Response
    return res.status(200).json({
      status: 'success',
      message: 'Lead received and saved successfully',
      client_id: targetUserId,
      lead_id: leadId
    });

  } catch (err) {
    console.error('[Webhook WhatsApp AI] Error processing webhook lead:', err);
    return res.status(500).json({
      status: 'error',
      message: 'Internal server error processing WhatsApp lead.',
      error: err.message
    });
  }
}

// Register both base and param routes explicitly
router.post('/whatsapp-lead', handleWhatsappLeadWebhook);
router.post('/whatsapp-lead/:client_identifier', handleWhatsappLeadWebhook);

module.exports = router;
