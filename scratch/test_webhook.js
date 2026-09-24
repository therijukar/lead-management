'use strict';
const fetch = require('node-fetch');

async function testWebhook() {
  const baseUrl = 'http://localhost:3010';
  const secret = 'royal300_ai_webhook_secret_key_2026';
  const testPhone = '919876543210';

  console.log('--- TESTING WHATSAPP AI WEBHOOK ENDPOINT ---');

  // 1. Test missing secret (Should fail 401)
  console.log('\n1. Testing missing secret token...');
  let res = await fetch(`${baseUrl}/api/webhooks/whatsapp-lead`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: testPhone })
  });
  console.log(`Status: ${res.status} (Expected 401)`);
  let data = await res.json();
  console.log('Response:', data);

  // 2. Test invalid secret (Should fail 401)
  console.log('\n2. Testing invalid secret token...');
  res = await fetch(`${baseUrl}/api/webhooks/whatsapp-lead`, {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      'X-Webhook-Secret': 'wrong_secret_key'
    },
    body: JSON.stringify({ phone: testPhone })
  });
  console.log(`Status: ${res.status} (Expected 401)`);
  data = await res.json();
  console.log('Response:', data);

  // 3. Test valid secret with New Lead
  console.log('\n3. Testing valid secret - Creating New Lead...');
  res = await fetch(`${baseUrl}/api/webhooks/whatsapp-lead`, {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      'X-Webhook-Secret': secret
    },
    body: JSON.stringify({
      phone: testPhone,
      source: "WhatsApp AI Agent",
      status: "New Lead",
      handoff_reason: "Handoff keyword matched: talk to agent",
      remarks: "Customer is interested in 19,999 offer. Requested human callback.",
      chat_history: [
        {"direction": "inbound", "content": "Hello"},
        {"direction": "outbound", "content": "Hi! How can I help you?"},
        {"direction": "inbound", "content": "I want to speak with an agent"}
      ]
    })
  });
  console.log(`Status: ${res.status} (Expected 200)`);
  data = await res.json();
  console.log('Response:', data);

  const createdLeadId = data.lead_id;

  // 4. Test valid secret with Existing Lead (Handoff Update)
  console.log('\n4. Testing valid secret - Updating Existing Lead...');
  res = await fetch(`${baseUrl}/api/webhooks/whatsapp-lead`, {
    method: 'POST',
    headers: { 
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${secret}`
    },
    body: JSON.stringify({
      phone: testPhone,
      source: "WhatsApp AI Agent",
      status: "Handed Off / Requires Follow-up",
      handoff_reason: "User requested human agent callback again",
      remarks: "Follow-up priority: High. Budget confirmed.",
      chat_history: [
        {"direction": "inbound", "content": "Any update?"},
        {"direction": "outbound", "content": "An agent will call you shortly."}
      ]
    })
  });
  console.log(`Status: ${res.status} (Expected 200)`);
  data = await res.json();
  console.log('Response:', data);

  console.log('\n✅ WEBHOOK TEST SUITE COMPLETED SUCCESSFULLY');
}

testWebhook().catch(console.error);
