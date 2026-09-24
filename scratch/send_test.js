'use strict';
const fetch = require('node-fetch');

const API_KEY = 'RSyJt9aO7pfXx05sUqwDW4IiYQ3bECGNVKHLTuvncA6zgeZ1kmpTbhaQs8Hy2ZLOBMDFlJY4R96SoiIq';
const PHONE_NUMBER_ID = '1114338131763008';
const MESSAGE_ID = '24255'; // new lead template

async function send() {
  const number = '918481946451'; 
  const url = new URL('https://www.fast2sms.com/dev/whatsapp');
  url.searchParams.append('authorization', API_KEY);
  url.searchParams.append('message_id', MESSAGE_ID);
  url.searchParams.append('phone_number_id', PHONE_NUMBER_ID);
  url.searchParams.append('numbers', number);
  url.searchParams.append('variables_values', 'ROYAL 300');

  console.log('Requesting URL:', url.toString().replace(API_KEY, '[HIDDEN_API_KEY]'));
  try {
    const res = await fetch(url.toString());
    const text = await res.text();
    console.log('Status:', res.status);
    console.log('Response:', text);
  } catch (err) {
    console.error('Error:', err);
  }
}

send();
