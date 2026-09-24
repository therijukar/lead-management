'use strict';
const fetch = require('node-fetch');

const API_KEY = 'RSyJt9aO7pfXx05sUqwDW4IiYQ3bECGNVKHLTuvncA6zgeZ1kmpTbhaQs8Hy2ZLOBMDFlJY4R96SoiIq';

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
