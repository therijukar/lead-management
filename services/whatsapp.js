'use strict';
const fetch = require('node-fetch');
const { query } = require('../database/db');

const API_KEY = process.env.FAST2SMS_WA_API_KEY || 'RSyJt9aO7pfXx05sUqwDW4IiYQ3bECGNVKHLTuvncA6zgeZ1kmpTbhaQs8Hy2ZLOBMDFlJY4R96SoiIq';
const PHONE_NUMBER_ID = '1114338131763008';
const DISABLE_WHATSAPP = process.env.DISABLE_WHATSAPP === 'true';

const TEMPLATES = {
  NEW_LEAD: {
    messageId: 24255,
    name: 'lead_in_02'
  },
  REMINDER: {
    messageId: 24264,
    name: 'lead_rem_04'
  }
};

/**
 * Format a phone number to standard format for WABA (e.g. 919876543210).
 * If 10 digits, prepend 91. Strip all non-digit characters.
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
 * Check if the current hour is within the quiet hours range (IST timezone).
 */
function isInQuietHours(currentHour, startHour, endHour) {
  if (startHour === endHour) return false;
  if (startHour < endHour) {
    return currentHour >= startHour && currentHour < endHour;
  } else {
    // Overlap midnight (e.g., 22 to 8)
    return currentHour >= startHour || currentHour < endHour;
  }
}

/**
 * Send WABA message to a single number.
 */
async function sendWaMessage(number, messageId, variablesValues = '') {
  const formattedNum = formatWaNumber(number);
  if (!formattedNum) return { success: false, error: 'Invalid number' };

  if (DISABLE_WHATSAPP) {
    console.log(`[WhatsApp] WhatsApp sending is globally disabled. Skipped sending message_id ${messageId} to ${formattedNum}.`);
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

    console.log(`[WhatsApp] Sending message_id ${messageId} to ${formattedNum}...`);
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
      console.log(`[WhatsApp] Success to ${formattedNum}:`, data);
      return { success: true, data };
    } else {
      console.error(`[WhatsApp] Failed to send to ${formattedNum}:`, data);
      let errorMsg = (data.errors && data.errors.wallet) || data.message || 'API error';
      if (typeof errorMsg === 'string') {
        errorMsg = errorMsg.replace(/<[^>]*>?/gm, '').substring(0, 250);
      }
      return { success: false, error: errorMsg };
    }
  } catch (err) {
    let cleanErr = String(err.message || 'Network error').replace(/<[^>]*>?/gm, '').substring(0, 250);
    console.error(`[WhatsApp] Network error to ${formattedNum}:`, cleanErr);
    return { success: false, error: cleanErr };
  }
}

/**
 * Send WABA messages to multiple comma-separated numbers.
 * Returns true if at least one number was sent successfully.
 */
async function sendWaMessageToMultiple(numbersStr, messageId, variablesValues = '') {
  if (!numbersStr) return false;
  const numbers = numbersStr.split(',').map(n => n.trim()).filter(Boolean);
  let successCount = 0;
  
  for (const num of numbers) {
    const res = await sendWaMessage(num, messageId, variablesValues);
    if (res.success) {
      successCount++;
    }
  }
  return successCount > 0;
}

/**
 * Trigger new lead notification for a specific lead.
 * Checks if not already notified, sends notification, and marks it as notified.
 */
async function triggerNewLeadNotification(leadId) {
  try {
    const rows = await query(
      `SELECT l.id, l.user_id, l.whatsapp_notified, u.company_name, u.whatsapp_numbers, sp.phone as sp_phone 
       FROM leads l 
       JOIN users u ON u.id = l.user_id 
       LEFT JOIN sales_persons sp ON sp.id = l.sales_person_id
       WHERE l.id = ?`,
      [leadId]
    );
    if (!rows.length) return false;
    
    const lead = rows[0];
    const { whatsapp_notified, company_name, whatsapp_numbers, sp_phone } = lead;
    if (whatsapp_notified) return true; // Already notified

    // Send to assigned sales person if phone is set, otherwise to client owner numbers
    const targetNumbers = (sp_phone && sp_phone.trim()) ? sp_phone.trim() : whatsapp_numbers;
    if (!targetNumbers) return false;

    // Template lead_in needs variable: company name
    const varVal = company_name || 'ROYAL 300';
    console.log(`[WhatsApp] Triggering new lead notification for lead ID ${leadId} (${varVal}) to ${targetNumbers}...`);
    const sent = await sendWaMessageToMultiple(targetNumbers, TEMPLATES.NEW_LEAD.messageId, varVal);
    
    if (sent) {
      await query('UPDATE leads SET whatsapp_notified = 1 WHERE id = ?', [leadId]);
      console.log(`[WhatsApp] Successfully notified and updated lead ID ${leadId}`);
      return true;
    }
    return false;
  } catch (err) {
    console.error(`[WhatsApp] Trigger new lead notification error for lead ID ${leadId}:`, err);
    return false;
  }
}

/**
 * Check and send lead reminders to all active clients and their sales persons.
 * Called periodically (e.g. inside syncAllUsers scheduler).
 */
async function checkAndSendReminders() {
  try {
    // Get current hour in Indian Standard Time (IST - GMT+5:30)
    const nowIST = new Date(new Date().getTime() + (5.5 * 60 * 60 * 1000));
    const currentHour = nowIST.getUTCHours();

    console.log(`[WhatsApp] Checking reminders... Current IST Hour: ${currentHour}`);

    // Get all active clients with reminders enabled
    const clients = await query(
      `SELECT id, company_name, whatsapp_numbers, reminder_interval_hours, reminder_quiet_start, reminder_quiet_end, last_reminded_at 
       FROM users 
       WHERE is_active = 1 AND is_admin = 0 AND reminder_interval_hours > 0`
    );

    const { queueReminderNotification } = require('./queueProcessor');

    for (const client of clients) {
      const {
        id: userId,
        company_name,
        whatsapp_numbers,
        reminder_interval_hours,
        reminder_quiet_start,
        reminder_quiet_end,
        last_reminded_at: clientLastReminded
      } = client;

      // Check quiet hours
      if (isInQuietHours(currentHour, reminder_quiet_start, reminder_quiet_end)) {
        console.log(`[WhatsApp] Skipping client ${userId} (${company_name}) - Currently in quiet hours (${reminder_quiet_start} to ${reminder_quiet_end})`);
        continue;
      }

      const now = new Date();

      // Fetch active sales persons for this client
      const salesPersons = await query(
        `SELECT id, name, phone, last_reminded_at FROM sales_persons WHERE user_id = ? AND is_active = 1`,
        [userId]
      );

      if (salesPersons.length > 0) {
        // Send reminders to individual sales persons for their own assigned pending leads
        for (const sp of salesPersons) {
          // Check sales person interval
          if (sp.last_reminded_at) {
            const diffHours = (now.getTime() - new Date(sp.last_reminded_at).getTime()) / (1000 * 60 * 60);
            if (diffHours < reminder_interval_hours) continue;
          }

          const leads = await query(
            "SELECT COUNT(*) as count FROM leads WHERE user_id = ? AND sales_person_id = ? AND status = 'new'",
            [userId, sp.id]
          );
          const pendingCount = leads[0].count;

          if (pendingCount > 0) {
            const targetNumbers = (sp.phone && sp.phone.trim()) ? sp.phone.trim() : whatsapp_numbers;
            if (targetNumbers) {
              console.log(`[WhatsApp] Queueing reminder for Sales Person ${sp.name} (${targetNumbers}) with ${pendingCount} pending leads...`);
              await queueReminderNotification(userId, pendingCount, targetNumbers);
              await query('UPDATE sales_persons SET last_reminded_at = NOW() WHERE id = ?', [sp.id]);
            }
          }
        }

        // Also check if there are unassigned pending leads for this client
        const unassigned = await query(
          "SELECT COUNT(*) as count FROM leads WHERE user_id = ? AND sales_person_id IS NULL AND status = 'new'",
          [userId]
        );
        const unassignedCount = unassigned[0].count;

        if (unassignedCount > 0 && whatsapp_numbers) {
          let shouldRemindClient = true;
          if (clientLastReminded) {
            const diffHours = (now.getTime() - new Date(clientLastReminded).getTime()) / (1000 * 60 * 60);
            if (diffHours < reminder_interval_hours) shouldRemindClient = false;
          }
          if (shouldRemindClient) {
            console.log(`[WhatsApp] Queueing reminder for client ${userId} (${company_name}) for ${unassignedCount} unassigned pending leads...`);
            await queueReminderNotification(userId, unassignedCount, whatsapp_numbers);
            await query('UPDATE users SET last_reminded_at = NOW() WHERE id = ?', [userId]);
          }
        }
      } else {
        // Fallback: Client has no active sales persons -> send total client pending reminder
        if (clientLastReminded) {
          const diffHours = (now.getTime() - new Date(clientLastReminded).getTime()) / (1000 * 60 * 60);
          if (diffHours < reminder_interval_hours) continue;
        }

        const leads = await query(
          "SELECT COUNT(*) as count FROM leads WHERE user_id = ? AND status = 'new'",
          [userId]
        );
        const pendingCount = leads[0].count;

        if (pendingCount > 0 && whatsapp_numbers) {
          console.log(`[WhatsApp] Queueing reminder task for client ${userId} (${company_name}) with ${pendingCount} pending leads...`);
          await queueReminderNotification(userId, pendingCount, whatsapp_numbers);
          await query('UPDATE users SET last_reminded_at = NOW() WHERE id = ?', [userId]);
        }
      }
    }
  } catch (err) {
    console.error('[WhatsApp] Check and send reminders error:', err);
  }
}

/**
 * Check and send scheduled follow-up notifications.
 */
async function checkAndSendFollowups() {
  try {
    // Get current hour in Indian Standard Time (IST - GMT+5:30)
    const nowIST = new Date(new Date().getTime() + (5.5 * 60 * 60 * 1000));
    const currentHour = nowIST.getUTCHours();

    // Get all leads with follow-up scheduled for today or earlier that are not notified yet
    const pendingFollowups = await query(
      `SELECT l.id, l.name, l.user_id, l.sales_person_id, u.whatsapp_numbers, u.reminder_quiet_start, u.reminder_quiet_end, sp.phone as sp_phone 
       FROM leads l
       JOIN users u ON u.id = l.user_id
       LEFT JOIN sales_persons sp ON sp.id = l.sales_person_id
       WHERE l.status = 'open' 
         AND l.followup_date IS NOT NULL 
         AND l.followup_date <= CURDATE() 
         AND l.followup_notified = 0
         AND u.is_active = 1`
    );

    for (const lead of pendingFollowups) {
      if (isInQuietHours(currentHour, lead.reminder_quiet_start, lead.reminder_quiet_end)) {
        console.log(`[WhatsApp] Skipping follow-up for lead ${lead.id} (${lead.name}) - Currently in quiet hours`);
        continue;
      }

      const targetNumbers = (lead.sp_phone && lead.sp_phone.trim()) ? lead.sp_phone.trim() : lead.whatsapp_numbers;
      if (!targetNumbers) continue;

      console.log(`[WhatsApp] Queueing follow-up reminder for lead ${lead.id} (${lead.name}) to ${targetNumbers}...`);
      
      const { queueFollowupNotification } = require('./queueProcessor');
      const varVal = `follow-up scheduled for ${lead.name || 'Lead'}`;
      
      await queueFollowupNotification(lead.user_id, lead.id, varVal, targetNumbers);

      // Set followup_notified = 1
      await query('UPDATE leads SET followup_notified = 1 WHERE id = ?', [lead.id]);
    }
  } catch (err) {
    console.error('[WhatsApp] Check and send followups error:', err);
  }
}

module.exports = {
  triggerNewLeadNotification,
  checkAndSendReminders,
  checkAndSendFollowups,
  formatWaNumber,
  isInQuietHours
};
