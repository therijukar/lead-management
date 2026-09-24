'use strict';

const $ = id => document.getElementById(id);
let detectedHeaders = [];
let allSheets = [];
let editConfigId = null;

function showToast(msg, type = 'info') {
  const container = $('toastContainer');
  if (!container) return;
  const icons = { success: '✅', error: '❌', info: 'ℹ️' };
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<span>${icons[type] || 'ℹ️'}</span><span>${msg}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('hiding');
    setTimeout(() => toast.remove(), 250);
  }, 4000);
}

// ── Load user ────────────────────────────────────────────
async function loadUser() {
  const res = await fetch('/api/auth/me');
  if (!res.ok) { window.location.href = '/'; return; }
  const user = await res.json();
  $('sidebarUserName').textContent = user.companyName || user.username;
  const av = $('userAvatar');
  if (av) av.textContent = (user.companyName || user.username || '?')[0].toUpperCase();
}

$('logoutBtn')?.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/';
});

$('sidebarToggle')?.addEventListener('click', () => {
  if (window.innerWidth <= 768) {
    $('sidebar').classList.remove('mobile-open');
    $('sidebarOverlay')?.classList.remove('active');
  } else {
    $('sidebar').classList.toggle('collapsed');
  }
});

$('mobileMenuBtn')?.addEventListener('click', () => {
  $('sidebar').classList.add('mobile-open');
  $('sidebarOverlay')?.classList.add('active');
});

$('sidebarOverlay')?.addEventListener('click', () => {
  $('sidebar').classList.remove('mobile-open');
  $('sidebarOverlay')?.classList.remove('active');
});

// ── Load sheets list ─────────────────────────────────────
async function loadConfig() {
  try {
    const res = await fetch('/api/settings/sheets');
    if (!res.ok) return;
    allSheets = await res.json();
    renderSheetsList(allSheets);

    // Fetch Google Service Account email once for details
    const testRes = await fetch('/api/settings/test-connection', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ sheetUrl: 'test', sheetName: 'Sheet1' }),
    });
    const testData = await testRes.json();
    if (testData.serviceAccountEmail) {
      $('serviceAccountInfo').style.display = 'flex';
      $('serviceEmail').textContent = testData.serviceAccountEmail;
    }
  } catch (err) {
    console.error('Failed to load sheets configs:', err);
  }
}

function renderSheetsList(sheets) {
  const container = $('sheetsListContainer');
  if (!container) return;

  if (sheets.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 40px 20px; color: var(--clr-text-3); background: rgba(255,255,255,0.01); border: 1px dashed var(--clr-border); border-radius: var(--radius-md);">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="margin-bottom: 8px; opacity: 0.5;"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
        <p style="font-size: 14px; font-weight: 500;">No Google Sheets connected yet.</p>
        <p style="font-size: 12px; margin-top: 4px;">Click the button above to connect your first sheet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = sheets.map(sheet => {
    const lastSync = sheet.last_synced_at
      ? new Date(sheet.last_synced_at).toLocaleString()
      : 'Never';
    return `
      <div class="sheet-config-row glass-card" style="padding: 16px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px; border-radius: var(--radius-md); border: 1px solid var(--clr-border2); transition: var(--transition);">
        <div style="display: flex; gap: 12px; align-items: center; min-width: 250px; flex: 1;">
          <div style="background: rgba(99, 102, 241, 0.1); color: #818cf8; width: 40px; height: 40px; border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 18px; border: 1px solid rgba(99, 102, 241, 0.15);">
            📊
          </div>
          <div>
            <h4 style="font-size: 14.5px; font-weight: 600; color: var(--clr-text);">${escHtml(sheet.sheet_name)}</h4>
            <p style="font-size: 11.5px; color: var(--clr-text-3); word-break: break-all; margin-top: 2px;">Spreadsheet ID: ${sheet.sheet_id}</p>
            <p style="font-size: 11.5px; color: var(--clr-text-2); margin-top: 4px; display: flex; align-items: center; gap: 4px;">
              <span style="display: inline-block; width: 6px; height: 6px; border-radius: 50%; background: #22c55e;"></span>
              Last Synced: ${lastSync}
            </p>
          </div>
        </div>
        <div style="display: flex; gap: 10px; flex-shrink: 0;">
          <button class="btn btn-ghost btn-sm btn-edit-sheet" data-id="${sheet.id}" style="padding: 8px 14px; font-size: 12.5px; display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--clr-border2); background: transparent; cursor: pointer;">
            ⚙️ Edit Mapping
          </button>
          <button class="btn btn-ghost btn-sm btn-delete-sheet" data-id="${sheet.id}" style="padding: 8px 14px; font-size: 12.5px; display: inline-flex; align-items: center; gap: 4px; border-color: rgba(239, 68, 68, 0.2); color: #f87171; background: transparent; cursor: pointer;">
            🗑️ Disconnect
          </button>
        </div>
      </div>
    `;
  }).join('');

  // Register event listeners
  document.querySelectorAll('.btn-edit-sheet').forEach(btn => {
    btn.addEventListener('click', () => {
      const sheetId = parseInt(btn.dataset.id);
      const sheet = allSheets.find(s => s.id === sheetId);
      if (sheet) editSheetConfig(sheet);
    });
  });

  document.querySelectorAll('.btn-delete-sheet').forEach(btn => {
    btn.addEventListener('click', () => {
      const sheetId = parseInt(btn.dataset.id);
      disconnectSheet(sheetId);
    });
  });
}

// ── Connect/Edit Sheet UI Triggers ───────────────────────
$('btnAddNewSheet')?.addEventListener('click', () => {
  editConfigId = null;
  $('editorTitle').textContent = 'Connect Google Sheet';
  $('editorSubtitle').textContent = 'Paste your Google Sheet URL to import leads automatically.';
  $('editorStepBadge').textContent = '1';
  $('sheetUrl').value = '';
  $('sheetName').value = 'Sheet1';
  $('headerRow').value = '1';
  $('testResult').style.display = 'none';
  $('columnMappingCard').style.display = 'none';
  
  $('sheetEditorContainer').style.display = 'flex';
  $('sheetEditorContainer').scrollIntoView({ behavior: 'smooth' });
});

$('btnCancelEditor')?.addEventListener('click', () => {
  $('sheetEditorContainer').style.display = 'none';
});

async function editSheetConfig(sheet) {
  editConfigId = sheet.id;
  $('editorTitle').textContent = `Edit Sheet Configuration`;
  $('editorSubtitle').textContent = `Adjust configurations and columns mapping for Tab: ${sheet.sheet_name}`;
  $('editorStepBadge').textContent = '✓';
  $('sheetUrl').value = (sheet.sheet_id && sheet.sheet_id.startsWith('http')) ? sheet.sheet_id : `https://docs.google.com/spreadsheets/d/${sheet.sheet_id}`;
  $('sheetName').value = sheet.sheet_name;
  $('headerRow').value = sheet.header_row || 1;
  $('testResult').style.display = 'none';

  $('sheetEditorContainer').style.display = 'flex';
  $('sheetEditorContainer').scrollIntoView({ behavior: 'smooth' });

  // Get columns list dynamically for this sheet configuration
  try {
    const res = await fetch(`/api/settings/sheets/${sheet.id}/columns`);
    if (res.ok) {
      const data = await res.json();
      detectedHeaders = data.headers || [];
      renderColumnMapping(detectedHeaders, sheet.column_mapping);
      $('columnMappingCard').style.display = 'block';
    }
  } catch (err) {
    console.error('Failed to load columns for config:', err);
  }
}

async function disconnectSheet(id) {
  if (!confirm('Are you sure you want to disconnect this Google Sheet? All synced leads from this sheet will be deleted from your dashboard.')) {
    return;
  }

  try {
    const res = await fetch(`/api/settings/sheets/${id}`, { method: 'DELETE' });
    if (res.ok) {
      showToast('Google Sheet disconnected successfully.', 'success');
      loadConfig();
      if (editConfigId === id) {
        $('sheetEditorContainer').style.display = 'none';
      }
    } else {
      const data = await res.json();
      showToast(data.error || 'Failed to disconnect sheet.', 'error');
    }
  } catch {
    showToast('Network error. Could not disconnect sheet.', 'error');
  }
}

// ── Test Connection ──────────────────────────────────────
$('testConnBtn')?.addEventListener('click', async () => {
  const sheetUrl  = $('sheetUrl').value.trim();
  const sheetName = $('sheetName').value.trim() || 'Sheet1';
  const resultEl  = $('testResult');

  if (!sheetUrl) {
    showToast('Please enter a Google Sheet URL first.', 'error');
    return;
  }

  $('testConnBtn').disabled      = true;
  $('testConnBtn').textContent   = 'Testing…';
  resultEl.style.display         = 'none';

  try {
    const res  = await fetch('/api/settings/test-connection', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ sheetUrl, sheetName }),
    });
    const data = await res.json();

    if (data.success) {
      detectedHeaders = data.headers || [];
      resultEl.className  = 'test-result success';
      resultEl.innerHTML  = `
        ✅ <strong>${data.message}</strong><br/>
        <small>Columns detected: <em>${detectedHeaders.join(', ')}</em></small>
      `;
      resultEl.style.display = 'block';

      // Show column mapping section
      const sheet = allSheets.find(s => s.id === editConfigId);
      renderColumnMapping(detectedHeaders, sheet?.column_mapping || {});
      $('columnMappingCard').style.display = 'block';

      if (data.serviceAccountEmail) {
        $('serviceAccountInfo').style.display = 'flex';
        $('serviceEmail').textContent = data.serviceAccountEmail;
      }
    } else {
      resultEl.className = 'test-result error';
      resultEl.innerHTML = `
        ❌ <strong>Connection failed:</strong> ${data.error}<br/>
        ${data.serviceAccountEmail ? `<small>Make sure to share your sheet with: <strong>${data.serviceAccountEmail}</strong></small>` : ''}
      `;
      resultEl.style.display = 'block';
    }
  } catch {
    resultEl.className     = 'test-result error';
    resultEl.textContent   = '❌ Network error. Could not test connection.';
    resultEl.style.display = 'block';
  } finally {
    $('testConnBtn').disabled    = false;
    $('testConnBtn').innerHTML   = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
      Test Connection
    `;
  }
});

// ── Column Mapping ────────────────────────────────────────
const FIELD_DEFS = [
  { key: 'name',       label: 'Lead Name (Name of the lead)', hint: 'Name / Full Name' },
  { key: 'phone',      label: 'Lead Number (Number of the lead)', hint: 'Phone / Mobile / Contact' },
  { key: 'email',      label: 'Email Address', hint: 'Email Address' },
  { key: 'source',     label: 'Lead Source', hint: 'Source / Channel / Platform' },
  { key: 'message',    label: 'Lead Question / Message (Question from the lead)', hint: 'Message / Inquiry / Custom Question Response' },
  { key: 'campaign',   label: 'Campaign Name', hint: 'Campaign / Ad Name / Form Name' },
  { key: 'created_at', label: 'Lead Created Time (Creation date/time)', hint: 'Created Time / Date / Timestamp / Submitted At' },
];

function renderColumnMapping(headers, existingMapping) {
  const container = $('columnMappingForm');
  if (!container) return;

  const mappingObj = typeof existingMapping === 'string'
    ? JSON.parse(existingMapping || '{}')
    : (existingMapping || {});

  let html = '';
  FIELD_DEFS.forEach(field => {
    const selected = mappingObj[field.key] || '';
    html += `
      <div class="form-group" style="margin-bottom: 12px;">
        <label>${field.label}</label>
        <select id="map_${field.key}" style="width:100%;">
          <option value="">— Auto detect (${field.hint}) —</option>
          ${headers.map(h => `<option value="${escHtml(h)}" ${h === selected ? 'selected' : ''}>${escHtml(h)}</option>`).join('')}
        </select>
    `;
    
    // Add additional questions container for the message field
    if (field.key === 'message') {
      html += `
        <div id="additionalQuestionsContainer" style="display: flex; flex-direction: column; gap: 8px; margin-top: 8px;"></div>
        <button type="button" class="btn btn-ghost btn-sm" id="btnAddQuestionCol" style="margin-top: 8px; padding: 6px 12px; font-size: 11px; display: inline-flex; align-items: center; gap: 4px; border: 1px dashed var(--clr-border);">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add another question column
        </button>
      `;
    }
    
    html += `</div>`;
  });

  container.innerHTML = html;

  // Add event listener to the add button
  $('btnAddQuestionCol')?.addEventListener('click', () => {
    addQuestionSelect('', headers);
  });

  // Populate existing additional questions
  if (Array.isArray(mappingObj.additional_questions)) {
    mappingObj.additional_questions.forEach(qVal => {
      addQuestionSelect(qVal, headers);
    });
  }
}

function addQuestionSelect(selectedVal = '', headers = detectedHeaders) {
  const container = $('additionalQuestionsContainer');
  if (!container) return;

  const div = document.createElement('div');
  div.className = 'additional-question-row';
  div.style = 'display: flex; gap: 8px; align-items: center; margin-top: 4px;';
  
  div.innerHTML = `
    <select class="additional-question-select" style="flex: 1;">
      <option value="">— Select question column —</option>
      ${headers.map(h => `<option value="${escHtml(h)}" ${h === selectedVal ? 'selected' : ''}>${escHtml(h)}</option>`).join('')}
    </select>
    <button type="button" class="btn btn-ghost btn-sm btn-remove-question" style="padding: 8px; border-color: rgba(239,68,68,0.2); color: #f87171; background: transparent; cursor: pointer;">
      ✕
    </button>
  `;

  div.querySelector('.btn-remove-question').addEventListener('click', () => {
    div.remove();
  });

  container.appendChild(div);
}

// ── Save Sheet Config ─────────────────────────────────────
$('sheetForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  await saveConfig();
});

$('saveMappingBtn')?.addEventListener('click', async () => {
  await saveConfig(true);
});

async function saveConfig(withMapping = false) {
  const sheetUrl  = $('sheetUrl').value.trim();
  const sheetName = $('sheetName').value.trim() || 'Sheet1';
  const headerRow = parseInt($('headerRow').value) || 1;

  if (!sheetUrl) {
    showToast('Please enter a Google Sheet URL.', 'error');
    return;
  }

  const columnMapping = {};
  if (withMapping || detectedHeaders.length) {
    FIELD_DEFS.forEach(field => {
      const sel = $(`map_${field.key}`);
      if (sel && sel.value) columnMapping[field.key] = sel.value;
    });

    // Gather additional questions values
    const additionalSelects = document.querySelectorAll('.additional-question-select');
    const additional = [];
    additionalSelects.forEach(sel => {
      if (sel.value) additional.push(sel.value);
    });
    if (additional.length > 0) {
      columnMapping.additional_questions = additional;
    }
  }

  $('saveSheetBtn').disabled     = true;
  $('saveSheetBtn').textContent  = 'Saving…';

  try {
    let res, data;
    if (editConfigId && withMapping) {
      // Just update mapping
      res = await fetch(`/api/settings/sheets/${editConfigId}/mapping`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ columnMapping }),
      });
      data = await res.json();
    } else {
      // Save config / add new
      res = await fetch('/api/settings/sheets', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ sheetUrl, sheetName, headerRow, columnMapping }),
      });
      data = await res.json();
    }

    if (res.ok) {
      showToast('Sheet configuration saved! Triggering sync…', 'success');
      // Trigger user leads sync
      fetch('/api/leads/sync', { method: 'POST' });
      
      setTimeout(() => {
        loadConfig();
        $('sheetEditorContainer').style.display = 'none';
      }, 1200);
    } else {
      showToast(data.error || 'Failed to save configuration.', 'error');
    }
  } catch {
    showToast('Network error. Could not save.', 'error');
  } finally {
    $('saveSheetBtn').disabled    = false;
    $('saveSheetBtn').innerHTML   = `
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
      Save Configuration
    `;
  }
}

// ── Webhook Info ──────────────────────────────────────────
async function loadWebhookInfo() {
  try {
    const res = await fetch('/api/settings/webhook-info');
    if (!res.ok) return;
    const data = await res.json();
    if (data.webhookUrl) {
      if ($('clientWebhookUrl')) $('clientWebhookUrl').value = data.webhookUrl;
      if ($('clientWebhookSecret')) $('clientWebhookSecret').value = data.secretKey;

      $('btnCopyWebhookUrl')?.addEventListener('click', () => {
        navigator.clipboard.writeText(data.webhookUrl);
        showToast('Webhook URL copied to clipboard!', 'success');
      });

      $('btnCopyWebhookSecret')?.addEventListener('click', () => {
        navigator.clipboard.writeText(data.secretKey);
        showToast('Secret key copied to clipboard!', 'success');
      });
    }
  } catch (err) {
    console.error('Failed to load webhook info:', err);
  }
}

// ── Utils ─────────────────────────────────────────────────
function escHtml(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── Init ──────────────────────────────────────────────────
loadUser();
loadConfig();
loadWebhookInfo();
