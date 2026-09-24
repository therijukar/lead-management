'use strict';
require('dotenv').config();
const { google } = require('googleapis');
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');

// ─────────────────────────────────────────────────────────────
//  Google Sheets client
//  Supports multiple modes:
//   1. Service Account (preferred) – private sheets supported
//   2. Public CSV fallback (gviz / export) – public / shared sheets
//   3. Direct published web CSV URLs – e.g. /pub?output=csv
// ─────────────────────────────────────────────────────────────

const KEY_PATH = process.env.GOOGLE_SERVICE_ACCOUNT_KEY_PATH || './credentials.json';

function getAuthClient() {
  if (fs.existsSync(path.resolve(KEY_PATH))) {
    const auth = new google.auth.GoogleAuth({
      keyFile: KEY_PATH,
      scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    });
    return auth;
  }
  return null; // will fall back to public CSV
}

/**
 * Parse any user input (full URL, published URL, or raw ID)
 * and extract sheetId, gid, and flags.
 */
function parseSheetInput(inputUrl, defaultSheetName = 'Sheet1') {
  if (!inputUrl) return null;
  const str = inputUrl.trim();

  // 1. Published web link (e.g. /spreadsheets/d/e/2PACX-.../pub?output=csv) or direct CSV url
  if (str.includes('/spreadsheets/d/e/') || (str.startsWith('http') && str.includes('output=csv'))) {
    return {
      sheetId: str,
      sheetName: defaultSheetName,
      isDirectUrl: true,
      url: str,
    };
  }

  // 2. Standard spreadsheet URL: /spreadsheets/d/([a-zA-Z0-9_-]+)
  const match = str.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (match) {
    const sheetId = match[1];
    if (sheetId === 'e') {
      return {
        sheetId: str,
        sheetName: defaultSheetName,
        isDirectUrl: true,
        url: str,
      };
    }

    let gid = null;
    const gidMatch = str.match(/[#?&]gid=([0-9]+)/);
    if (gidMatch) {
      gid = gidMatch[1];
    }

    return {
      sheetId,
      gid,
      sheetName: defaultSheetName,
      isDirectUrl: false,
    };
  }

  // 3. Raw sheet ID (e.g. 1xqzQZEZEjK8MQMdozGIC3QZKSI...)
  if (/^[a-zA-Z0-9_-]{20,}$/.test(str)) {
    return {
      sheetId: str,
      sheetName: defaultSheetName,
      isDirectUrl: false,
    };
  }

  // 4. Any other direct HTTP/HTTPS URL
  if (str.startsWith('http://') || str.startsWith('https://')) {
    return {
      sheetId: str,
      sheetName: defaultSheetName,
      isDirectUrl: true,
      url: str,
    };
  }

  return null;
}

/**
 * Fetch all rows from a Google Sheet using service account.
 * @param {string} sheetId  – the spreadsheet ID
 * @param {string} sheetName – the tab name
 * @returns {string[][]} 2D array of values
 */
async function fetchRowsViaAPI(sheetId, sheetName) {
  const auth = getAuthClient();
  if (!auth) throw new Error('NO_AUTH');

  const sheets = google.sheets({ version: 'v4', auth });
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: sheetName,
  });
  return response.data.values || [];
}

/**
 * Fetch rows from a public Google Sheet or published CSV URL.
 */
async function fetchRowsViaCSV(sheetIdOrUrl, sheetName = 'Sheet1', gid = null) {
  // 1. Direct URL (published link, external CSV, etc.)
  if (sheetIdOrUrl.startsWith('http://') || sheetIdOrUrl.startsWith('https://')) {
    let url = sheetIdOrUrl;
    if (url.includes('/pubhtml') || (url.includes('/pub') && !url.includes('output=csv'))) {
      url = url.replace(/\/pubhtml([?#].*)?$/, '/pub?output=csv').replace(/\/pub([?#].*)?$/, '/pub?output=csv');
    }
    const res = await fetch(url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`CSV fetch failed: ${res.status} ${res.statusText}`);
    const text = await res.text();
    const rows = parseCSV(text);
    if (!rows.length || (rows.length === 1 && !rows[0].length)) {
      throw new Error('Fetched CSV is empty.');
    }
    return rows;
  }

  // 2. Standard Google Sheet ID - Try multiple public CSV endpoints
  const sheetId = sheetIdOrUrl;
  const attempts = [];

  // Attempt A: Google Visualization Query (supports tab sheetName cleanly)
  if (sheetName && sheetName !== 'Sheet1') {
    attempts.push(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName)}`);
  }
  attempts.push(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv`);

  // Attempt B: Export with sheetName or gid
  if (gid) {
    attempts.push(`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`);
  }
  if (sheetName) {
    attempts.push(`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&sheet=${encodeURIComponent(sheetName)}`);
  }
  attempts.push(`https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=0`);

  let lastError = null;
  for (const url of attempts) {
    try {
      const res = await fetch(url, { redirect: 'follow' });
      if (res.ok) {
        const text = await res.text();
        if (!text.includes('<!DOCTYPE html>') && !text.includes('<html')) {
          const rows = parseCSV(text);
          if (rows.length > 0 && rows.some(r => r.length > 0 && r.some(cell => cell.trim() !== ''))) {
            return rows;
          }
        }
      } else {
        lastError = `${res.status} ${res.statusText}`;
      }
    } catch (err) {
      lastError = err.message;
    }
  }

  throw new Error(`CSV fetch failed${lastError ? ': ' + lastError : ''}. Make sure the sheet is shared as "Anyone with the link can view", or publish it as CSV.`);
}

function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  return lines.map(line => {
    const result = [];
    let cur = '';
    let inQuote = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuote && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuote = !inQuote;
      } else if (ch === ',' && !inQuote) {
        result.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    result.push(cur.trim());
    return result;
  });
}

/**
 * Get rows from sheet – handles direct URLs, API, and fallback to CSV.
 */
async function getSheetRows(sheetId, sheetName = 'Sheet1') {
  if (sheetId.startsWith('http://') || sheetId.startsWith('https://')) {
    return await fetchRowsViaCSV(sheetId, sheetName);
  }

  try {
    return await fetchRowsViaAPI(sheetId, sheetName);
  } catch (err) {
    if (err.message === 'NO_AUTH' || err.code === 403 || err.code === 404 || (err.message && err.message.includes('permission'))) {
      console.warn('[Sheets] Service account not available or permission denied, trying public CSV...');
      return await fetchRowsViaCSV(sheetId, sheetName);
    }
    throw err;
  }
}

/**
 * Get just the header row from a sheet.
 */
async function getSheetHeaders(sheetId, sheetName = 'Sheet1', headerRow = 1) {
  const rows = await getSheetRows(sheetId, sheetName);
  if (!rows.length) return [];
  return rows[Math.max(0, headerRow - 1)];
}

/**
 * Test connectivity to a sheet and return header info.
 */
async function testSheetConnection(sheetIdOrUrl, sheetName = 'Sheet1') {
  try {
    const parsed = parseSheetInput(sheetIdOrUrl, sheetName);
    if (!parsed) {
      return { success: false, error: 'Invalid Google Sheet URL or ID.' };
    }

    const rows = parsed.isDirectUrl
      ? await fetchRowsViaCSV(parsed.url, parsed.sheetName)
      : await getSheetRows(parsed.sheetId, parsed.sheetName);

    if (!rows.length) {
      return { success: false, error: 'Sheet appears to be empty.' };
    }
    const headers = rows[0].filter(h => h !== '');
    if (!headers.length) {
      return { success: false, error: 'No header columns detected in the first row.' };
    }
    const totalRows = Math.max(0, rows.length - 1);

    return {
      success: true,
      headers: rows[0],
      totalDataRows: totalRows,
      sheetId: parsed.sheetId,
      message: `Connected! Found ${headers.length} columns and ${totalRows} data rows.`,
      serviceAccountEmail: getServiceAccountEmail(),
    };
  } catch (err) {
    return {
      success: false,
      error: err.message || 'Connection failed.',
      serviceAccountEmail: getServiceAccountEmail(),
    };
  }
}

function getServiceAccountEmail() {
  try {
    const keyPath = path.resolve(KEY_PATH);
    if (fs.existsSync(keyPath)) {
      const key = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
      return key.client_email || null;
    }
  } catch {}
  return null;
}

module.exports = {
  parseSheetInput,
  getSheetRows,
  getSheetHeaders,
  testSheetConnection,
  getServiceAccountEmail,
};
