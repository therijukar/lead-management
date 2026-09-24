'use strict';
const fetch = require('node-fetch');
const { query } = require('../database/db');

/**
 * Send push notification to all registered tokens of a user.
 * @param {number} userId 
 * @param {string} title 
 * @param {string} body 
 * @param {object} data (optional custom payload)
 */
async function sendPushNotification(userId, title, body, data = {}) {
  try {
    const rows = await query(
      'SELECT token FROM push_tokens WHERE user_id = ?',
      [userId]
    );

    if (!rows.length) return;

    const messages = rows.map(r => ({
      to: r.token,
      sound: 'default',
      title,
      body,
      data
    }));

    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(messages)
    });

    const resData = await response.json();
    console.log(`[Push Notification] Dispatched to user ${userId}:`, JSON.stringify(resData));
  } catch (err) {
    console.error('[Push Notification] Error sending push notifications:', err);
  }
}

module.exports = { sendPushNotification };
