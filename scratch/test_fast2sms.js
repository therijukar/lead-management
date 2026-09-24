'use strict';
const fetch = require('node-fetch');

require('dotenv').config();
const API_KEY = process.env.FAST2SMS_WA_API_KEY;

async function test() {
  try {
    const url = `https://www.fast2sms.com/dev/dlt_manager/whatsapp?authorization=${API_KEY}&type=template`;
    console.log('Fetching WABA details from:', url);
    const res = await fetch(url);
    const text = await res.text();
    console.log('Response status:', res.status);
    console.log('Response body:', text);
  } catch (err) {
    console.error('Error:', err);
  }
}

test();
