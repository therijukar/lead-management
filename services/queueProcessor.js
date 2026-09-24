'use strict';
const { query } = require('../database/db');
const { triggerNewLeadNotification, checkAndSendReminders } = require('./whatsapp');
const fetch = require('node-fetch');

// We need WABA template IDs and configuration from whatsapp service
const API_KEY = process.env.FAST2SMS_WA_API_KEY || 'RSyJt9aO7pfXx05sUqwDW4IiYQ3bECGNVKHLTuvncA6zgeZ1kmpTbhaQs8Hy2ZLOBMDFlJY4R96SoiIq';
const PHONE_NUMBER_ID = '1114338131763008';

const TEMPLATES = {
  new_lead: 24255,
  reminder: 24264
};

/**
 * Format a phone number to standard format for WABA (e.g. 919876543210).
 */
function formatWaNumber(num) {
  if (!num) return null;
  const clean = String(num).replace(/\D/g, '');
  if (clean.length === 10) {
    return '91' + clean;
  }
  return clean;
}

/**
 * Send WABA message to a single number.
 */
async function sendWaMessage(number, messageId, variablesValues = '') {
  const DISABLE_WHATSAPP = process.env.DISABLE_WHATSAPP === 'true';
  const formattedNum = formatWaNumber(number);
  if (!formattedNum) return { success: false, error: 'Invalid number' };

  if (DISABLE_WHATSAPP) {
    console.log(`[Queue Worker] WhatsApp sending is globally disabled. Skipped message_id ${messageId} to ${formattedNum}.`);
    return { success: true, data: { return: true, message: ['Disabled via env'] } };
  }

  try {
    const url = new URL('https://www.fast2sms.com/dev/whatsapp');
    url.searchParams.append('authorization', API_KEY);
    url.searchParams.append('message_id', String(messageId));
    url.searchParams.append('phone_number_id', PHONE_NUMBER_ID);
    url.searchParams.append('numbers', formattedNum);
    if (variablesValues) {
      url.searchParams.append('variables_values', variablesValues);
    }

    const res = await fetch(url.toString());
    const rawText = await res.text();
    let data = {};
    try {
      data = JSON.parse(rawText);
    } catch {
      const statusText = res.status ? `HTTP ${res.status}` : 'Invalid gateway response';
      return { success: false, error: `Gateway Error (${statusText}): Fast2SMS returned non-JSON data` };
    }

    if (res.ok && (data.success || data.return === true)) {
      return { success: true, data };
    } else {
      let errorMsg = (data.errors && data.errors.wallet) || data.message || 'API error';
      if (typeof errorMsg === 'string') {
        errorMsg = errorMsg.replace(/<[^>]*>?/gm, '').substring(0, 250);
      }
      return { success: false, error: errorMsg };
    }
  } catch (err) {
    let cleanErr = String(err.message || 'Network error').replace(/<[^>]*>?/gm, '').substring(0, 250);
    return { success: false, error: cleanErr };
  }
}

/**
 * Send WABA messages to multiple comma-separated numbers.
 * Returns true if at least one number was sent successfully, and an array of errors if any.
 */
async function sendWaMessageToMultiple(numbersStr, messageId, variablesValues = '') {
  if (!numbersStr) return { success: false, error: 'No phone numbers provided' };
  const numbers = numbersStr.split(',').map(n => n.trim()).filter(Boolean);
  let successCount = 0;
  const errors = [];
  
  for (const num of numbers) {
    const res = await sendWaMessage(num, messageId, variablesValues);
    if (res.success) {
      successCount++;
    } else {
      errors.push(`${num}: ${res.error}`);
    }
  }
  return {
    success: successCount > 0,
    error: errors.length > 0 ? errors.join('; ') : null
  };
}

/**
 * Queue a new lead alert notification.
 */
async function queueNewLeadNotification(userId, leadId, companyName, whatsappNumbers) {
  try {
    // Check if this lead is already queued to prevent double inserts
    const existing = await query(
      "SELECT id FROM notification_queue WHERE lead_id = ? AND notification_type = 'new_lead'",
      [leadId]
    );
    if (existing.length) return;

    await query(
      `INSERT INTO notification_queue (user_id, lead_id, notification_type, phone_numbers, variables_values, status)
       VALUES (?, ?, 'new_lead', ?, ?, 'pending')`,
      [userId, leadId, whatsappNumbers, companyName || 'ROYAL 300']
    );
    console.log(`[Queue] Enqueued new lead alert task for lead ID ${leadId}`);
  } catch (err) {
    console.error(`[Queue] Failed to enqueue lead notification:`, err.message);
  }
}

/**
 * Queue a reminder notification.
 */
async function queueReminderNotification(userId, pendingCount, whatsappNumbers) {
  try {
    await query(
      `INSERT INTO notification_queue (user_id, notification_type, phone_numbers, variables_values, status)
       VALUES (?, 'reminder', ?, ?, 'pending')`,
      [userId, whatsappNumbers, String(pendingCount)]
    );
    console.log(`[Queue] Enqueued reminder task for user ID ${userId} with ${pendingCount} pending leads`);
  } catch (err) {
    console.error(`[Queue] Failed to enqueue reminder:`, err.message);
  }
}

/**
 * Queue a follow-up reminder notification.
 */
async function queueFollowupNotification(userId, leadId, followUpText, whatsappNumbers) {
  try {
    await query(
      `INSERT INTO notification_queue (user_id, lead_id, notification_type, phone_numbers, variables_values, status)
       VALUES (?, ?, 'reminder', ?, ?, 'pending')`,
      [userId, leadId, whatsappNumbers, followUpText]
    );
    console.log(`[Queue] Enqueued follow-up task for lead ID ${leadId}`);
  } catch (err) {
    console.error(`[Queue] Failed to enqueue follow-up:`, err.message);
  }
}

/**
 * Process pending tasks in the notification queue.
 * Selected: pending, attempts < 3.
 */
async function processNotificationQueue() {
  let pendingTasks = [];
  try {
    pendingTasks = await query(
      `SELECT * FROM notification_queue 
       WHERE status = 'pending' AND attempts < 3 
       ORDER BY created_at ASC`
    );
  } catch (dbErr) {
    console.error(`[Queue Worker] DB error fetching queue:`, dbErr.message);
    return;
  }

  if (pendingTasks.length === 0) return;

  console.log(`[Queue Worker] Found ${pendingTasks.length} pending notification(s) to process.`);

  for (const task of pendingTasks) {
    const { id, notification_type, phone_numbers, variables_values, attempts, message_id } = task;
    const messageId = message_id || TEMPLATES[notification_type];
    
    if (!messageId) {
      // Invalid notification type
      await query(
        "UPDATE notification_queue SET status = 'failed', error_message = 'Invalid notification type' WHERE id = ?",
        [id]
      );
      continue;
    }

    const nextAttemptCount = attempts + 1;
    console.log(`[Queue Worker] Processing task ${id} (${notification_type}) - Attempt ${nextAttemptCount}...`);

    const result = await sendWaMessageToMultiple(phone_numbers, messageId, variables_values);

    if (result.success) {
      await query(
        "UPDATE notification_queue SET status = 'sent', sent_at = NOW(), attempts = ?, error_message = NULL WHERE id = ?",
        [nextAttemptCount, id]
      );
      console.log(`[Queue Worker] Task ${id} sent successfully.`);
    } else {
      const finalStatus = nextAttemptCount >= 3 ? 'failed' : 'pending';
      await query(
        "UPDATE notification_queue SET attempts = ?, status = ?, error_message = ? WHERE id = ?",
        [nextAttemptCount, finalStatus, result.error || 'Unknown API error', id]
      );
      console.error(`[Queue Worker] Task ${id} failed. Error: ${result.error}. Next state: ${finalStatus}`);
    }
  }
}

/**
 * Start the background queue processor worker loop.
 */
let workerIntervalId = null;
function startQueueWorker(intervalMs = 10000) {
  if (workerIntervalId) return;
  console.log(`🚀  Starting background WABA Queue Worker: checking every ${intervalMs / 1000}s`);
  workerIntervalId = setInterval(processNotificationQueue, intervalMs);
}

/**
 * Queue a lead auto-response WABA template message.
 */
async function enqueueLeadAutoResponse(userId, leadId, leadPhone, messageId, variablesValues) {
  try {
    const formattedNum = formatWaNumber(leadPhone);
    if (!formattedNum) {
      console.warn(`[Queue] Cannot enqueue auto-response for lead ID ${leadId}: Invalid phone number (${leadPhone})`);
      return;
    }

    // Check if this lead auto-response has already been enqueued (to prevent duplicates)
    const existing = await query(
      "SELECT id FROM notification_queue WHERE lead_id = ? AND notification_type = 'lead_auto_response'",
      [leadId]
    );
    if (existing.length) return;

    await query(
      `INSERT INTO notification_queue (user_id, lead_id, notification_type, message_id, phone_numbers, variables_values, status)
       VALUES (?, ?, 'lead_auto_response', ?, ?, ?, 'pending')`,
      [userId, leadId, String(messageId), formattedNum, variablesValues || null]
    );
    console.log(`[Queue] Enqueued auto-response WABA task for lead ID ${leadId} (Message ID: ${messageId})`);
  } catch (err) {
    console.error(`[Queue] Failed to enqueue lead auto-response:`, err.message);
  }
}

module.exports = {
  queueNewLeadNotification,
  queueReminderNotification,
  queueFollowupNotification,
  enqueueLeadAutoResponse,
  processNotificationQueue,
  startQueueWorker
};
