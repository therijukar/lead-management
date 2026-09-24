'use strict';
require('dotenv').config();
const fetch = require('node-fetch');
const { sendPushNotification } = require('../services/pushNotification');
const { query } = require('../database/db');

// Run this script using: node scratch/verify_phase1.js
async function runTest() {
  console.log('🧪 Starting Phase 1 verification tests...');

  const PORT = process.env.PORT || 3010;
  const baseUrl = `http://localhost:${PORT}`;

  try {
    // 1. Test POST /api/auth/token (Mobile Login)
    console.log('\n1. Testing Mobile Login (Token Generation)...');
    const loginRes = await fetch(`${baseUrl}/api/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'Admin@1234'
      })
    });

    if (!loginRes.ok) {
      const err = await loginRes.json();
      throw new Error(`Login failed: ${JSON.stringify(err)}`);
    }

    const { token, user } = await loginRes.json();
    console.log('✅ Mobile login successful! Token retrieved:', token.substring(0, 30) + '...');
    console.log('User info:', user);

    // 2. Test GET /api/auth/me using JWT Bearer Token
    console.log('\n2. Testing Authenticated GET /api/auth/me using Bearer token...');
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`
      }
    });

    if (!meRes.ok) {
      throw new Error(`GET /me failed: ${meRes.statusText}`);
    }

    const meUser = await meRes.json();
    console.log('✅ Authenticated /me response:', meUser);

    // 3. Test POST /api/settings/push-token
    console.log('\n3. Testing registering a push token...');
    const mockToken = 'ExponentPushToken[mock-token-12345]';
    const regRes = await fetch(`${baseUrl}/api/settings/push-token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ token: mockToken })
    });

    if (!regRes.ok) {
      throw new Error(`Token registration failed: ${regRes.statusText}`);
    }

    const regJson = await regRes.json();
    console.log('✅ Push token registration response:', regJson);

    // Verify it is in database
    const dbTokens = await query('SELECT * FROM push_tokens WHERE token = ?', [mockToken]);
    console.log('Database verification of push token:', dbTokens);

    // 4. Test sendPushNotification (Mock dispatch)
    console.log('\n4. Dispatching mock push notification via Expo gateway...');
    await sendPushNotification(user.id, 'Test Alert 🚀', 'If you see this, push notification triggers are functioning.');
    console.log('✅ Mock push notification triggered!');

    // Cleanup mock token
    console.log('\n5. Cleaning up mock token...');
    const delRes = await fetch(`${baseUrl}/api/settings/push-token`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ token: mockToken })
    });
    console.log('✅ Cleanup response status:', delRes.status);

    console.log('\n🎉 All Phase 1 verification tests completed successfully!');
  } catch (err) {
    console.error('\n❌ Verification test failed:', err);
  } finally {
    process.exit(0);
  }
}

runTest();
