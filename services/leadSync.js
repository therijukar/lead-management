'use strict';
const { query } = require('../database/db');
const { getSheetRows } = require('./googleSheets');
const { triggerNewLeadNotification, checkAndSendReminders, checkAndSendFollowups } = require('./whatsapp');
const { queueNewLeadNotification } = require('./queueProcessor');
const { sendPushNotification } = require('./pushNotification');

/**
 * Get the next active sales person ID for a given client user in a Round-Robin order.
 * @param {number} userId - Client owner user ID
 * @returns {Promise<number|null>} - Returns next sales_person_id or null if no active sales persons
 */
async function getNextSalesPersonForUser(userId) {
  try {
    const activeSps = await query(
      'SELECT id FROM sales_persons WHERE user_id = ? AND is_active = 1 ORDER BY id ASC',
      [userId]
    );

    if (!activeSps.length) {
      return null;
    }

    const [userRow] = await query(
      'SELECT last_assigned_sp_id FROM users WHERE id = ?',
      [userId]
    );
    const lastSpId = userRow ? userRow.last_assigned_sp_id : null;

    let nextSpId = activeSps[0].id;

    if (lastSpId) {
      const lastIndex = activeSps.findIndex(sp => sp.id === lastSpId);
      if (lastIndex >= 0 && lastIndex < activeSps.length - 1) {
        nextSpId = activeSps[lastIndex + 1].id;
      } else {
        nextSpId = activeSps[0].id;
      }
    }

    await query(
      'UPDATE users SET last_assigned_sp_id = ? WHERE id = ?',
      [nextSpId, userId]
    );

    return nextSpId;
  } catch (err) {
    console.error(`[Round-Robin] Error getting next sales person for user ${userId}:`, err.message);
    return null;
  }
}

/**
 * Sync leads for a specific user from their configured Google Sheet.
 * @param {number} userId
 * @returns {{ newLeads: number, totalRows: number, status: string }}
 */
async function syncLeadsForUser(userId) {
  // Fetch active sheet configs
  const configs = await query(
    'SELECT * FROM sheet_configs WHERE user_id = ? AND is_active = 1',
    [userId]
  );

  if (!configs.length) {
    throw new Error('No Google Sheet configured. Please go to Settings and connect your sheet.');
  }

  let totalNewLeadsCount = 0;
  let totalRowsProcessed = 0;

  for (const config of configs) {
    const { id: configId, sheet_id, sheet_name, header_row, column_mapping } = config;

    let mapping = {};
    try {
      mapping = typeof column_mapping === 'string'
        ? JSON.parse(column_mapping || '{}')
        : (column_mapping || {});
    } catch {}

    // Fetch rows from sheet
    let rows = [];
    try {
      rows = await getSheetRows(sheet_id, sheet_name);
    } catch (sheetErr) {
      console.error(`[Sync] Config ${configId} error fetching sheet rows:`, sheetErr.message);
      continue;
    }

    if (!rows.length) {
      continue;
    }

    const headerRowIndex = Math.max(0, (header_row || 1) - 1);
    const headers = rows[headerRowIndex];
    const dataRows = rows.slice(headerRowIndex + 1);

    const activeSheetRowIds = [];

    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i];

      // Skip completely empty rows
      if (!row || row.every(cell => !cell || !cell.toString().trim())) continue;

      // Build raw data object (column header → value)
      const rawData = {};
      headers.forEach((h, idx) => {
        rawData[h] = row[idx] || '';
      });

      // Determine field values from column mapping or smart-detect
      const name     = getCellValue(row, headers, mapping.name)    || detectField(rawData, ['name', 'full name', 'customer name', 'client name', 'contact name', 'lead name']);
      const phone    = getCellValue(row, headers, mapping.phone)   || detectField(rawData, ['phone', 'mobile', 'contact', 'phone number', 'mobile number', 'cell']);
      const email    = getCellValue(row, headers, mapping.email)   || detectField(rawData, ['email', 'email address', 'e-mail', 'mail']);
      const source   = getCellValue(row, headers, mapping.source)  || detectField(rawData, ['source', 'lead source', 'channel', 'medium', 'utm_source']);
      const campaign = getCellValue(row, headers, mapping.campaign) || detectField(rawData, ['campaign', 'campaign name', 'campaign_name', 'ad_name', 'ad name']);

      // Extract main message question
      const mainMessageVal = getCellValue(row, headers, mapping.message) || detectField(rawData, ['message', 'inquiry', 'enquiry', 'comment', 'note', 'description', 'requirement', 'query']);
      
      // Look for additional questions in mapping
      let message = mainMessageVal;
      if (mapping.additional_questions && Array.isArray(mapping.additional_questions)) {
        const messageArray = [];
        const mainQuestionHeader = mapping.message || detectMessageHeader(rawData, ['message', 'inquiry', 'enquiry', 'comment', 'note', 'description', 'requirement', 'query']) || 'Question';
        
        if (mainMessageVal) {
          messageArray.push({
            question: mainQuestionHeader,
            answer: mainMessageVal
          });
        }
        
        mapping.additional_questions.forEach(qCol => {
          const qVal = getCellValue(row, headers, qCol);
          if (qVal) {
            messageArray.push({
              question: qCol,
              answer: qVal
            });
          }
        });
        
        if (messageArray.length > 0) {
          message = JSON.stringify(messageArray);
        }
      }
      
      // Parse created_at
      const createdAtVal = getCellValue(row, headers, mapping.created_at) || detectField(rawData, ['created_time', 'created_at', 'timestamp', 'date', 'time', 'submitted_at', 'created']);
      let createdAt = null;
      if (createdAtVal) {
        const parsedDate = new Date(createdAtVal);
        if (!isNaN(parsedDate.getTime())) {
          createdAt = parsedDate;
        }
      }
      createdAt = createdAt || new Date();

      // Unique identifier
      let sheetRowId;
      const rawId = rawData['id'] || rawData['lead_id'] || rawData['lead id'] || rawData['ad_id'];
      if (rawId) {
        sheetRowId = `${sheet_id}::id::${rawId.toString().trim()}`;
      } else if (phone || name) {
        const cleanName = (name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        const cleanPhone = (phone || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        sheetRowId = `${sheet_id}::lead::${cleanName}_${cleanPhone}`;
      } else {
        sheetRowId = `${sheet_id}::row::${headerRowIndex + 1 + i + 1}`;
      }

      activeSheetRowIds.push(sheetRowId);

      // Upsert lead
      try {
        const existing = await query(
          "SELECT id FROM leads WHERE user_id = ? AND sheet_row_id = ?",
          [userId, sheetRowId]
        );

        if (existing.length > 0) {
          await query(
            `UPDATE leads SET
               sheet_config_id = ?,
               name = ?,
               phone = ?,
               email = ?,
               source = ?,
               message = ?,
               campaign = ?,
               created_at = ?,
               raw_data = ?
             WHERE id = ?`,
            [configId, name || null, phone || null, email || null, source || null, message || null, campaign || null, createdAt, JSON.stringify(rawData), existing[0].id]
          );
        } else {
          // Assign sales person via round-robin distribution
          const assignedSpId = await getNextSalesPersonForUser(userId);

          await query(
            `INSERT INTO leads
               (user_id, sheet_config_id, sheet_row_id, name, phone, email, source, message, campaign, created_at, raw_data, status, sales_person_id, whatsapp_notified)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, 0)`,
            [userId, configId, sheetRowId, name || null, phone || null, email || null,
             source || null, message || null, campaign || null, createdAt, JSON.stringify(rawData), assignedSpId]
          );
          totalNewLeadsCount++;
        }
      } catch (err) {
        console.error(`[Sync] Config ${configId} Row ${i} error:`, err.message);
      }
    }

    // Note: Pure Upsert mode - existing leads, remarks, and statuses are permanently preserved.
    // Leads are never deleted automatically during Google Sheet sync to prevent accidental data loss.

    // Update last synced timestamp
    await query(
      'UPDATE sheet_configs SET last_synced_at = NOW() WHERE id = ?',
      [configId]
    );

    totalRowsProcessed += dataRows.length;
  }

  // Log sync
  await query(
    'INSERT INTO sync_logs (user_id, new_leads, total_rows, status) VALUES (?, ?, ?, ?)',
    [userId, totalNewLeadsCount, totalRowsProcessed, 'success']
  );

  // Process unnotified leads queue and insert into DB notification_queue table
  try {
    const unnotifiedLeads = await query(
      `SELECT l.id, l.name, l.sales_person_id, u.company_name, u.whatsapp_numbers, sp.phone as sp_phone 
       FROM leads l 
       JOIN users u ON u.id = l.user_id 
       LEFT JOIN sales_persons sp ON sp.id = l.sales_person_id
       WHERE l.user_id = ? AND l.whatsapp_notified = 0`,
      [userId]
    );

    if (unnotifiedLeads.length > 0) {
      // Fetch sync log count to determine if this is the initial sheet import
      const syncCountResult = await query(
        'SELECT COUNT(*) as count FROM sync_logs WHERE user_id = ?',
        [userId]
      );
      const syncCount = syncCountResult[0]?.count || 0;

      if (syncCount > 1) { // Not initial import -> trigger notifications
        if (unnotifiedLeads.length <= 3) {
          console.log(`[Sync] Queueing ${unnotifiedLeads.length} new lead alert(s) in DB for user ${userId}`);
          for (const lead of unnotifiedLeads) {
            const targetNumbers = (lead.sp_phone && lead.sp_phone.trim()) ? lead.sp_phone.trim() : lead.whatsapp_numbers;
            if (targetNumbers) {
              await queueNewLeadNotification(userId, lead.id, lead.company_name, targetNumbers);
            }
            
            // Dispatch Expo Push Notification
            const nameStr = lead.name || 'Unknown';
            await sendPushNotification(
              userId,
              '🌱 New Lead Alert!',
              `New lead "${nameStr}" has been imported.`,
              { leadId: lead.id }
            );
          }
          // Reset the reminder timer for the client since we just queued new lead alerts
          await query("UPDATE users SET last_reminded_at = NOW() WHERE id = ?", [userId]);
        } else {
          // Too many leads! Skip queueing to prevent bulk spamming
          console.log(`[Sync] Skipped queueing ${unnotifiedLeads.length} alerts for user ${userId} to prevent bulk spamming.`);
          
          // Send a consolidated summary push notification
          await sendPushNotification(
            userId,
            '🔄 Bulk Sync Completed',
            `${unnotifiedLeads.length} new leads synced from your Google Sheet.`
          );
        }
      } else {
        console.log(`[Sync] Initial sync for user ${userId}. Marking all ${unnotifiedLeads.length} historical leads as notified without queueing.`);
      }

      // Mark all processed/skipped leads as whatsapp_notified = 1 in database
      await query(
        "UPDATE leads SET whatsapp_notified = 1 WHERE user_id = ? AND whatsapp_notified = 0",
        [userId]
      );
    }
  } catch (waErr) {
    console.error(`[Sync] Failed to process notification queue inserts:`, waErr.message);
  }

  return {
    newLeads:  totalNewLeadsCount,
    totalRows: totalRowsProcessed,
    status:    'success',
    message:   `Sync complete. ${totalNewLeadsCount} new lead(s) imported from ${totalRowsProcessed} total rows.`,
  };
}

/**
 * Get cell value by mapped column name.
 */
function getCellValue(row, headers, columnName) {
  if (!columnName) return null;
  const idx = headers.findIndex(h => h && h.toLowerCase() === columnName.toLowerCase());
  return idx >= 0 ? (row[idx] || '').toString().trim() : null;
}

/**
 * Auto-detect a field from raw data by scanning common column names.
 */
function detectField(rawData, candidates) {
  for (const candidate of candidates) {
    for (const key of Object.keys(rawData)) {
      if (key.toLowerCase().trim() === candidate.toLowerCase()) {
        return rawData[key] ? rawData[key].toString().trim() : null;
      }
    }
  }
  return null;
}

/**
 * Auto-detect the exact key name from raw data matching candidates.
 */
function detectMessageHeader(rawData, candidates) {
  for (const candidate of candidates) {
    for (const key of Object.keys(rawData)) {
      if (key.toLowerCase().trim() === candidate.toLowerCase()) {
        return key;
      }
    }
  }
  return null;
}

/**
 * Sync all active users – called by the scheduler.
 */
async function syncAllUsers() {
  try {
    const users = await query(
      `SELECT DISTINCT sc.user_id FROM sheet_configs sc
       JOIN users u ON u.id = sc.user_id
       WHERE sc.is_active = 1 AND u.is_active = 1`
    );

    for (const { user_id } of users) {
      try {
        const result = await syncLeadsForUser(user_id);
        if (result.newLeads > 0) {
          console.log(`[Sync] User ${user_id}: ${result.message}`);
        }
      } catch (err) {
        console.error(`[Sync] User ${user_id} failed:`, err.message);
        await query(
          'INSERT INTO sync_logs (user_id, new_leads, total_rows, status, error_message) VALUES (?, 0, 0, ?, ?)',
          [user_id, 'error', err.message]
        );
      }
    }

    // Periodically check and send WhatsApp reminders to clients
    await checkAndSendReminders();
    
    // Periodically check and queue scheduled lead follow-ups
    await checkAndSendFollowups();
  } catch (err) {
    console.error('[Sync] Global sync error:', err);
  }
}

module.exports = { syncLeadsForUser, syncAllUsers, getNextSalesPersonForUser };
