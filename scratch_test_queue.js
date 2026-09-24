'use strict';
require('dotenv').config();

process.env.DISABLE_WHATSAPP = 'true';

const { query } = require('../database/db');
const { 
  queueNewLeadNotification, 
  queueReminderNotification, 
  processNotificationQueue 
} = require('../services/queueProcessor');

async function runTest() {
  try {
    console.log('--- DB-Backed Queue System Verification Test ---');

    // 1. Clean test entries if they exist
    await query("DELETE FROM notification_queue WHERE user_id = 999");
    await query("DELETE FROM leads WHERE id = 9999");
    await query("DELETE FROM users WHERE id = 999");

    // 2. Seed a temporary test user and lead to satisfy foreign keys
    await query(
      "INSERT INTO users (id, username, password_hash, company_name, is_admin) VALUES (999, 'test_queue_client', 'hash', 'Queue Test Company', 0) ON DUPLICATE KEY UPDATE id=id"
    );
    await query(
      "INSERT INTO leads (id, user_id, sheet_row_id, name, phone, status) VALUES (9999, 999, 'test_row_123', 'John Doe', '919876543210', 'new') ON DUPLICATE KEY UPDATE id=id"
    );

    console.log('✅  Seeded test user and lead.');

    // 3. Enqueue test new lead notification
    await queueNewLeadNotification(999, 9999, 'Queue Test Company', '919876543210, 919999999999');

    // 4. Enqueue test reminder notification
    await queueReminderNotification(999, 5, '919876543210');

    // 5. Query pending tasks in DB
    const pending = await query("SELECT id, notification_type, status, attempts FROM notification_queue WHERE user_id = 999");
    console.log('\n--- Enqueued Tasks in DB ---');
    console.log(pending);

    if (pending.length !== 2) {
      throw new Error('Expected 2 tasks to be enqueued.');
    }

    // 6. Process the queue
    console.log('\n--- Executing processNotificationQueue() ---');
    await processNotificationQueue();

    // 7. Verify status transitioned to 'sent'
    const processed = await query("SELECT id, notification_type, status, attempts, sent_at, error_message FROM notification_queue WHERE user_id = 999");
    console.log('\n--- Processed Tasks in DB ---');
    console.log(processed);

    const allSent = processed.every(task => task.status === 'sent' && task.attempts === 1 && task.sent_at !== null);
    if (allSent) {
      console.log('\n🎉  TEST PASSED! All tasks enqueued, processed, and marked as sent successfully!');
    } else {
      throw new Error('Verification failed. Status did not transition to sent or attempts is incorrect.');
    }

    // Clean up test data
    await query("DELETE FROM notification_queue WHERE user_id = 999");
    await query("DELETE FROM leads WHERE id = 9999");
    await query("DELETE FROM users WHERE id = 999");
    console.log('✅  Cleaned up test data.');
  } catch (err) {
    console.error('\n❌  TEST FAILED:', err);
    process.exit(1);
  }
}

runTest();
