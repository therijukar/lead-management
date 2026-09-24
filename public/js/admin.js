'use strict';

const $ = id => document.getElementById(id);
let editingUserId = null;
let currentLogoData = null;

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

// ── Auth check ───────────────────────────────────────────
async function loadUser() {
  const res = await fetch('/api/auth/me');
  if (!res.ok) { window.location.href = '/'; return; }
  const user = await res.json();
  if (!user.isAdmin) { window.location.href = '/dashboard.html'; return; }
  $('sidebarUserName').textContent = user.username;
  const av = $('userAvatar');
  if (av) av.textContent = (user.username || 'A')[0].toUpperCase();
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

// ── Load Stats ────────────────────────────────────────────
async function loadStats() {
  try {
    const res  = await fetch('/api/admin/stats');
    const data = await res.json();
    $('statClients').textContent   = data.total_clients  || 0;
    $('statNewLeads').textContent  = data.new_leads      || 0;
    $('statTotalLeads').textContent= data.total_leads    || 0;
    $('statSheets').textContent    = data.connected_sheets || 0;
  } catch {}
}

// ── Load Clients ──────────────────────────────────────────
async function loadClients() {
  $('clientsLoading').style.display = 'flex';
  $('clientsTable').style.display   = 'none';

  try {
    const res   = await fetch('/api/admin/users');
    const users = await res.json();

    $('clientsLoading').style.display = 'none';
    $('clientsTable').style.display   = 'block';

    const tbody = $('clientsTableBody');
    tbody.innerHTML = '';

    users.forEach(user => {
      const tr = document.createElement('tr');
      const lastSync = user.last_synced_at
        ? new Date(user.last_synced_at).toLocaleString()
        : '—';
      const sheetConnected = user.connected_sheets > 0
        ? `<span style="color:var(--clr-new);">✓ Connected (${user.connected_sheets} Sheet${user.connected_sheets > 1 ? 's' : ''})</span>`
        : `<span style="color:var(--clr-text-3);">Not connected</span>`;

      tr.innerHTML = `
        <td>
          <div class="client-name-cell" style="display: flex; flex-direction: column; align-items: flex-start; gap: 4px;">
            <span class="client-company" style="font-weight: 600; color: var(--clr-text);">${escHtml(user.company_name || '—')}</span>
            <div style="display: flex; flex-wrap: wrap; gap: 6px; align-items: center;">
              ${user.is_admin ? '<span style="background: rgba(239, 68, 68, 0.1); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.2); font-size: 9px; font-weight: 600; text-transform: uppercase; padding: 2px 6px; border-radius: 4px; letter-spacing: 0.3px; white-space: nowrap;">Admin</span>' : ''}
              ${user.allow_manual ? '<span style="background: rgba(139, 92, 246, 0.1); color: #a78bfa; border: 1px solid rgba(139, 92, 246, 0.2); font-size: 9px; font-weight: 600; text-transform: uppercase; padding: 2px 6px; border-radius: 4px; letter-spacing: 0.3px; white-space: nowrap;">⭐ Manual Leads</span>' : ''}
            </div>
          </div>
        </td>
        <td class="client-username">${escHtml(user.username)}</td>
        <td>${sheetConnected}</td>
        <td><span class="badge badge-new">${user.new_leads || 0}</span></td>
        <td>${user.total_leads || 0}</td>
        <td style="font-size:12px;color:var(--clr-text-3);">${lastSync}</td>
        <td>
          <span class="pill-active ${user.is_active ? 'on' : 'off'}">
            ${user.is_active ? 'Active' : 'Inactive'}
          </span>
        </td>
        <td class="actions-cell">
          <button class="btn btn-ghost btn-sm" data-action="edit" data-id="${user.id}"
            data-company="${escHtml(user.company_name || '')}"
            data-username="${escHtml(user.username)}"
            data-isadmin="${user.is_admin}"
            data-isactive="${user.is_active}"
            data-logo="${escHtml(user.logo_url || '')}"
            data-wanumbers="${escHtml(user.whatsapp_numbers || '')}"
            data-reminterval="${user.reminder_interval_hours || 0}"
            data-remquietstart="${user.reminder_quiet_start ?? 22}"
            data-remquietend="${user.reminder_quiet_end ?? 8}"
            data-allowmanual="${user.allow_manual}">
            Edit
          </button>
          <button class="btn btn-ghost btn-sm" data-action="sheet" data-id="${user.id}" title="Google Sheet Settings">
            Sheet
          </button>
          <button class="btn btn-ghost btn-sm" data-action="webhook" data-id="${user.id}" data-company="${escHtml(user.company_name || '')}" data-username="${escHtml(user.username)}" title="View Client Webhook URL" style="color: #a5b4fc;">
            🤖 Webhook
          </button>
          <button class="btn btn-ghost btn-sm" data-action="sync" data-id="${user.id}" title="Force sync leads">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
          </button>
          <button class="btn btn-danger btn-sm" data-action="delete" data-id="${user.id}">Delete</button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    // Delegate events
    tbody.addEventListener('click', handleTableAction);
  } catch (err) {
    $('clientsLoading').innerHTML = '<p style="color:var(--clr-error);">Failed to load clients.</p>';
  }
}

function handleTableAction(e) {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;

  const id     = btn.dataset.id;
  const action = btn.dataset.action;

  if (action === 'edit') {
    openEditModal(btn.dataset);
  } else if (action === 'sheet') {
    openSheetConfigModal(id);
  } else if (action === 'webhook') {
    openAdminWebhookModal(btn.dataset);
  } else if (action === 'sync') {
    syncUser(id);
  } else if (action === 'delete') {
    deleteUser(id);
  }
}

// ── Add Client Button ─────────────────────────────────────
$('addClientBtn')?.addEventListener('click', () => openAddModal());

function openAddModal() {
  editingUserId = null;
  currentLogoData = null;
  if ($('clientLogoFile')) $('clientLogoFile').value = '';
  if ($('clientLogoPreview')) $('clientLogoPreview').src = '';
  if ($('logoPreviewWrapper')) $('logoPreviewWrapper').style.display = 'none';
  if ($('clientLogoRemoveBtn')) $('clientLogoRemoveBtn').style.display = 'none';

  $('clientModalTitle').textContent    = 'Add New Client';
  $('clientUsername').value            = '';
  $('clientPassword').value            = '';
  $('clientCompany').value             = '';
  $('clientIsAdmin').checked           = false;
  $('clientIsActive').checked          = true;
  $('clientAllowManual').checked       = false;
  $('clientUsername').disabled         = false;
  $('passwordHint').textContent        = '';
  $('activeCheckboxRow').style.display = 'none';
  $('clientWaNumbers').value           = '';
  $('clientRemInterval').value         = '0';
  $('clientRemQuietStart').value       = '22';
  $('clientRemQuietEnd').value         = '8';
  $('quietHoursRow').style.display     = 'none';
  $('clientFormError').style.display   = 'none';
  $('clientModal').style.display       = 'flex';
}

function openEditModal(data) {
  editingUserId = data.id;
  currentLogoData = data.logo || null;

  if (currentLogoData) {
    if ($('clientLogoPreview')) $('clientLogoPreview').src = currentLogoData;
    if ($('logoPreviewWrapper')) $('logoPreviewWrapper').style.display = 'block';
    if ($('clientLogoRemoveBtn')) $('clientLogoRemoveBtn').style.display = 'inline-flex';
  } else {
    if ($('clientLogoPreview')) $('clientLogoPreview').src = '';
    if ($('logoPreviewWrapper')) $('logoPreviewWrapper').style.display = 'none';
    if ($('clientLogoRemoveBtn')) $('clientLogoRemoveBtn').style.display = 'none';
  }
  if ($('clientLogoFile')) $('clientLogoFile').value = '';

  $('clientModalTitle').textContent    = 'Edit Client';
  $('clientUsername').value            = data.username;
  $('clientPassword').value            = '';
  $('clientCompany').value             = data.company;
  $('clientIsAdmin').checked           = data.isadmin === '1';
  $('clientIsActive').checked          = data.isactive === '1';
  $('clientAllowManual').checked       = data.allowmanual === '1';
  $('clientUsername').disabled         = true;
  $('passwordHint').textContent        = 'Leave blank to keep current password.';
  $('activeCheckboxRow').style.display = 'flex';
  
  $('clientWaNumbers').value           = data.wanumbers || '';
  const interval = data.reminterval || '0';
  $('clientRemInterval').value         = interval;
  $('clientRemQuietStart').value       = data.remquietstart ?? '22';
  $('clientRemQuietEnd').value         = data.remquietend ?? '8';
  $('quietHoursRow').style.display     = interval === '0' ? 'none' : 'flex';

  $('clientFormError').style.display   = 'none';
  $('clientModal').style.display       = 'flex';
}

function closeClientModal() {
  $('clientModal').style.display = 'none';
  editingUserId = null;
}

$('clientModalClose')?.addEventListener('click', closeClientModal);
$('cancelClientBtn')?.addEventListener('click', closeClientModal);
$('clientModal')?.addEventListener('click', e => { if (e.target === $('clientModal')) closeClientModal(); });

// ── Save Client ───────────────────────────────────────────
$('saveClientBtn')?.addEventListener('click', async () => {
  const errEl    = $('clientFormError');
  errEl.style.display = 'none';

  const username    = $('clientUsername').value.trim();
  const password    = $('clientPassword').value;
  const companyName = $('clientCompany').value.trim();
  const isAdmin     = $('clientIsAdmin').checked;
  const isActive    = $('clientIsActive').checked;
  const allowManual = $('clientAllowManual').checked;
  
  const whatsappNumbers = $('clientWaNumbers').value.trim() || null;
  const reminderIntervalHours = parseInt($('clientRemInterval').value) || 0;
  const reminderQuietStart = parseInt($('clientRemQuietStart').value);
  const reminderQuietEnd = parseInt($('clientRemQuietEnd').value);

  if (!username) { errEl.textContent = 'Username is required.'; errEl.style.display = 'block'; return; }
  if (!editingUserId && !password) { errEl.textContent = 'Password is required for new clients.'; errEl.style.display = 'block'; return; }
  if (!editingUserId && password.length < 6) { errEl.textContent = 'Password must be at least 6 characters.'; errEl.style.display = 'block'; return; }

  $('saveClientBtn').disabled    = true;
  $('saveClientBtn').textContent = 'Saving…';

  try {
    let res;
    if (editingUserId) {
      res = await fetch(`/api/admin/users/${editingUserId}`, {
        method:  'PUT',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ 
          password: password || undefined, 
          companyName, 
          isAdmin, 
          isActive, 
          logoUrl: currentLogoData,
          whatsappNumbers,
          reminderIntervalHours,
          reminderQuietStart,
          reminderQuietEnd,
          allowManual
        }),
      });
    } else {
      res = await fetch('/api/admin/users', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ 
          username, 
          password, 
          companyName, 
          isAdmin, 
          logoUrl: currentLogoData,
          whatsappNumbers,
          reminderIntervalHours,
          reminderQuietStart,
          reminderQuietEnd,
          allowManual
        }),
      });
    }

    const data = await res.json();

    if (res.ok) {
      showToast(editingUserId ? 'Client updated!' : 'Client created!', 'success');
      closeClientModal();
      loadClients();
      loadStats();
    } else {
      errEl.textContent    = data.error || 'Failed to save.';
      errEl.style.display  = 'block';
    }
  } catch {
    errEl.textContent   = 'Network error.';
    errEl.style.display = 'block';
  } finally {
    $('saveClientBtn').disabled    = false;
    $('saveClientBtn').textContent = 'Save Client';
  }
});

// Handle logo file input
$('clientLogoFile')?.addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;

  if (file.size > 2 * 1024 * 1024) { // 2MB limit
    showToast('Logo image must be under 2MB.', 'error');
    $('clientLogoFile').value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = () => {
    currentLogoData = reader.result;
    if ($('clientLogoPreview')) $('clientLogoPreview').src = currentLogoData;
    if ($('logoPreviewWrapper')) $('logoPreviewWrapper').style.display = 'block';
    if ($('clientLogoRemoveBtn')) $('clientLogoRemoveBtn').style.display = 'inline-flex';
  };
  reader.readAsDataURL(file);
});

// Handle logo remove button
$('clientLogoRemoveBtn')?.addEventListener('click', () => {
  currentLogoData = null;
  if ($('clientLogoFile')) $('clientLogoFile').value = '';
  if ($('clientLogoPreview')) $('clientLogoPreview').src = '';
  if ($('logoPreviewWrapper')) $('logoPreviewWrapper').style.display = 'none';
  if ($('clientLogoRemoveBtn')) $('clientLogoRemoveBtn').style.display = 'none';
});

// Toggle quiet hours row display based on reminder interval choice
$('clientRemInterval')?.addEventListener('change', () => {
  const val = $('clientRemInterval').value;
  $('quietHoursRow').style.display = val === '0' ? 'none' : 'flex';
});

// ── Force Sync ────────────────────────────────────────────
async function syncUser(id) {
  showToast('Triggering sync…', 'info');
  try {
    const res  = await fetch(`/api/admin/users/${id}/sync`, { method: 'POST' });
    const data = await res.json();
    if (res.ok) {
      showToast(data.message || 'Sync complete!', 'success');
      loadClients();
    } else {
      showToast(data.error || 'Sync failed.', 'error');
    }
  } catch {
    showToast('Sync failed.', 'error');
  }
}

// ── Delete User ───────────────────────────────────────────
async function deleteUser(id) {
  if (!confirm('Are you sure you want to delete this client? All their leads will be deleted too.')) return;
  try {
    const res = await fetch(`/api/admin/users/${id}`, { method: 'DELETE' });
    if (res.ok) {
      showToast('Client deleted.', 'success');
      loadClients();
      loadStats();
    } else {
      const data = await res.json();
      showToast(data.error || 'Delete failed.', 'error');
    }
  } catch {
    showToast('Delete failed.', 'error');
  }
}

// ── Sheet Config Modal Logic ──────────────────────────────
let adminDetectedHeaders = [];
let adminExistingConfig = null;

const FIELD_DEFS = [
  { key: 'name',       label: 'Lead Name (Name of the lead)', hint: 'Name / Full Name' },
  { key: 'phone',      label: 'Lead Number (Number of the lead)', hint: 'Phone / Mobile / Contact' },
  { key: 'email',      label: 'Email Address', hint: 'Email Address' },
  { key: 'source',     label: 'Lead Source', hint: 'Source / Channel / Platform' },
  { key: 'message',    label: 'Lead Question / Message (Question from the lead)', hint: 'Message / Inquiry / Custom Question Response' },
  { key: 'campaign',   label: 'Campaign Name', hint: 'Campaign / Ad Name / Form Name' },
  { key: 'created_at', label: 'Lead Created Time (Creation date/time)', hint: 'Created Time / Date / Timestamp / Submitted At' },
];

let adminSheets = [];
let adminEditConfigId = null;

async function openSheetConfigModal(userId) {
  $('sheetConfigUserId').value = userId;
  adminEditConfigId = null;
  $('adminSheetUrl').value = '';
  $('adminSheetName').value = 'Sheet1';
  $('adminHeaderRow').value = '1';
  $('adminTestResult').style.display = 'none';
  $('adminColumnMappingSection').style.display = 'none';
  $('sheetConfigError').style.display = 'none';
  $('adminSheetEditorContainer').style.display = 'none';
  adminDetectedHeaders = [];
  adminExistingConfig = null;

  $('sheetConfigModal').style.display = 'flex';
  await loadAdminSheets(userId);
}

async function loadAdminSheets(userId) {
  try {
    const res = await fetch(`/api/admin/users/${userId}/sheets`);
    if (!res.ok) throw new Error('Failed');
    adminSheets = await res.json();
    renderAdminSheetsList(adminSheets, userId);
  } catch (err) {
    showToast('Failed to load user sheet configurations.', 'error');
  }
}

function renderAdminSheetsList(sheets, userId) {
  const container = $('adminSheetsListContainer');
  if (!container) return;

  if (sheets.length === 0) {
    container.innerHTML = `
      <div style="text-align: center; padding: 20px; color: var(--clr-text-3); background: rgba(255,255,255,0.01); border: 1px dashed var(--clr-border); border-radius: 6px;">
        <p style="font-size: 13px; font-weight: 500;">No sheets connected yet.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = sheets.map(sheet => {
    const lastSync = sheet.last_synced_at
      ? new Date(sheet.last_synced_at).toLocaleString()
      : 'Never';
    return `
      <div class="sheet-config-row" style="padding: 12px; display: flex; justify-content: space-between; align-items: center; gap: 12px; border-radius: 6px; border: 1px solid var(--clr-border2); background: rgba(255, 255, 255, 0.02); margin-bottom: 8px;">
        <div>
          <h4 style="font-size: 13px; font-weight: 600; color: var(--clr-text);">${escHtml(sheet.sheet_name)}</h4>
          <p style="font-size: 11px; color: var(--clr-text-3); word-break: break-all; margin-top: 2px;">ID: ${sheet.sheet_id}</p>
          <p style="font-size: 10.5px; color: var(--clr-text-2); margin-top: 4px;">Last Synced: ${lastSync}</p>
        </div>
        <div style="display: flex; gap: 8px; flex-shrink: 0;">
          <button class="btn btn-ghost btn-sm btn-admin-edit-sheet" data-id="${sheet.id}" style="padding: 4px 8px; font-size: 11px; background: transparent; cursor: pointer;">⚙️ Edit</button>
          <button class="btn btn-ghost btn-sm btn-admin-delete-sheet" data-id="${sheet.id}" style="padding: 4px 8px; font-size: 11px; color: #f87171; border-color: rgba(239, 68, 68, 0.2); background: transparent; cursor: pointer;">🗑️ Delete</button>
        </div>
      </div>
    `;
  }).join('');

  // Attach event listeners
  document.querySelectorAll('.btn-admin-edit-sheet').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = parseInt(btn.dataset.id);
      const sheet = adminSheets.find(s => s.id === id);
      if (sheet) editAdminSheetConfig(sheet, userId);
    });
  });

  document.querySelectorAll('.btn-admin-delete-sheet').forEach(btn => {
    btn.addEventListener('click', () => {
      const id = parseInt(btn.dataset.id);
      deleteAdminSheet(id, userId);
    });
  });
}

$('btnAdminAddNewSheet')?.addEventListener('click', () => {
  adminEditConfigId = null;
  adminExistingConfig = null;
  $('adminEditorTitle').textContent = 'Connect Google Sheet';
  $('adminSheetUrl').value = '';
  $('adminSheetName').value = 'Sheet1';
  $('adminHeaderRow').value = '1';
  $('adminTestResult').style.display = 'none';
  $('adminColumnMappingSection').style.display = 'none';
  $('sheetConfigError').style.display = 'none';
  
  $('adminSheetEditorContainer').style.display = 'block';
});

$('btnAdminCancelEditor')?.addEventListener('click', () => {
  $('adminSheetEditorContainer').style.display = 'none';
});

async function editAdminSheetConfig(sheet, userId) {
  adminEditConfigId = sheet.id;
  adminExistingConfig = sheet;
  $('adminEditorTitle').textContent = `Edit Sheet: ${sheet.sheet_name}`;
  $('adminSheetUrl').value = (sheet.sheet_id && sheet.sheet_id.startsWith('http')) ? sheet.sheet_id : `https://docs.google.com/spreadsheets/d/${sheet.sheet_id}`;
  $('adminSheetName').value = sheet.sheet_name;
  $('adminHeaderRow').value = sheet.header_row || 1;
  $('adminTestResult').style.display = 'none';
  $('sheetConfigError').style.display = 'none';

  $('adminSheetEditorContainer').style.display = 'block';

  // Load columns for this configuration
  try {
    const res = await fetch(`/api/admin/users/${userId}/sheets/${sheet.id}/columns`);
    if (res.ok) {
      const data = await res.json();
      adminDetectedHeaders = data.headers || [];
      renderAdminColumnMapping(adminDetectedHeaders, sheet.column_mapping || {});
      $('adminColumnMappingSection').style.display = 'block';
    }
  } catch (err) {
    console.error('Failed to load columns:', err);
  }
}

async function deleteAdminSheet(id, userId) {
  if (!confirm('Are you sure you want to delete this Google Sheet configuration? All leads associated with this sheet will be deleted.')) {
    return;
  }

  try {
    const res = await fetch(`/api/admin/users/${userId}/sheets/${id}`, { method: 'DELETE' });
    if (res.ok) {
      showToast('Google Sheet disconnected successfully.', 'success');
      await loadAdminSheets(userId);
      if (adminEditConfigId === id) {
        $('adminSheetEditorContainer').style.display = 'none';
      }
      loadClients();
    } else {
      const data = await res.json();
      showToast(data.error || 'Failed to delete sheet.', 'error');
    }
  } catch {
    showToast('Network error. Could not delete.', 'error');
  }
}

function closeSheetConfigModal() {
  $('sheetConfigModal').style.display = 'none';
}

function renderAdminColumnMapping(headers, existingMapping) {
  const container = $('adminColumnMappingForm');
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
        <select id="admin_map_${field.key}">
          <option value="">— Auto detect (${field.hint}) —</option>
          ${headers.map(h => `<option value="${escHtml(h)}" ${h === selected ? 'selected' : ''}>${escHtml(h)}</option>`).join('')}
        </select>
    `;
    
    // Add additional questions container for the message field
    if (field.key === 'message') {
      html += `
        <div id="adminAdditionalQuestionsContainer" style="display: flex; flex-direction: column; gap: 8px; margin-top: 8px;"></div>
        <button type="button" class="btn btn-ghost btn-sm" id="btnAdminAddQuestionCol" style="margin-top: 8px; padding: 6px 12px; font-size: 11px; display: inline-flex; align-items: center; gap: 4px; border: 1px dashed var(--clr-border);">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          Add another question column
        </button>
      `;
    }
    
    html += `</div>`;
  });

  container.innerHTML = html;

  // Add event listener to the add button
  $('btnAdminAddQuestionCol')?.addEventListener('click', () => {
    addAdminQuestionSelect('', headers);
  });

  // Populate existing additional questions
  if (Array.isArray(mappingObj.additional_questions)) {
    mappingObj.additional_questions.forEach(qVal => {
      addAdminQuestionSelect(qVal, headers);
    });
  }
}

function addAdminQuestionSelect(selectedVal = '', headers = adminDetectedHeaders) {
  const container = $('adminAdditionalQuestionsContainer');
  if (!container) return;

  const div = document.createElement('div');
  div.className = 'admin-additional-question-row';
  div.style = 'display: flex; gap: 8px; align-items: center; margin-top: 4px;';
  
  div.innerHTML = `
    <select class="admin-additional-question-select" style="flex: 1;">
      <option value="">— Select question column —</option>
      ${headers.map(h => `<option value="${escHtml(h)}" ${h === selectedVal ? 'selected' : ''}>${escHtml(h)}</option>`).join('')}
    </select>
    <button type="button" class="btn btn-ghost btn-sm btn-remove-admin-question" style="padding: 8px; border-color: rgba(239,68,68,0.2); color: #f87171; background: transparent; cursor: pointer;">
      ✕
    </button>
  `;

  div.querySelector('.btn-remove-admin-question').addEventListener('click', () => {
    div.remove();
  });

  container.appendChild(div);
}

// Event Listeners for Sheet Config Modal
$('sheetConfigModalClose')?.addEventListener('click', closeSheetConfigModal);
$('cancelSheetConfigBtn')?.addEventListener('click', closeSheetConfigModal);
$('sheetConfigModal')?.addEventListener('click', e => { if (e.target === $('sheetConfigModal')) closeSheetConfigModal(); });

$('adminTestConnBtn')?.addEventListener('click', async () => {
  const userId = $('sheetConfigUserId').value;
  const sheetUrl = $('adminSheetUrl').value.trim();
  const sheetName = $('adminSheetName').value.trim() || 'Sheet1';
  const resultEl = $('adminTestResult');

  if (!sheetUrl) {
    showToast('Please enter a Google Sheet URL first.', 'error');
    return;
  }

  $('adminTestConnBtn').disabled = true;
  $('adminTestConnBtn').textContent = 'Testing…';
  resultEl.style.display = 'none';

  try {
    const res = await fetch(`/api/admin/users/${userId}/test-connection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sheetUrl, sheetName }),
    });
    const data = await res.json();

    if (data.success) {
      adminDetectedHeaders = data.headers || [];
      resultEl.className = 'test-result success';
      resultEl.innerHTML = `
        ✅ <strong>${data.message}</strong><br/>
        <small>Columns detected: <em>${adminDetectedHeaders.join(', ')}</em></small>
      `;
      resultEl.style.display = 'block';

      renderAdminColumnMapping(adminDetectedHeaders, adminExistingConfig?.column_mapping || {});
      $('adminColumnMappingSection').style.display = 'block';
    } else {
      resultEl.className = 'test-result error';
      resultEl.innerHTML = `
        ❌ <strong>Connection failed:</strong> ${data.error}<br/>
        ${data.serviceAccountEmail ? `<small>Make sure to share your sheet with: <strong>${data.serviceAccountEmail}</strong></small>` : ''}
      `;
      resultEl.style.display = 'block';
    }
  } catch {
    resultEl.className = 'test-result error';
    resultEl.textContent = '❌ Network error. Could not test connection.';
    resultEl.style.display = 'block';
  } finally {
    $('adminTestConnBtn').disabled = false;
    $('adminTestConnBtn').textContent = 'Test Connection';
  }
});

$('saveSheetConfigBtn')?.addEventListener('click', async () => {
  await saveAdminConfig();
});

$('saveAdminMappingBtn')?.addEventListener('click', async () => {
  await saveAdminConfig(true);
});

async function saveAdminConfig(withMapping = false) {
  const userId = $('sheetConfigUserId').value;
  const sheetUrl = $('adminSheetUrl').value.trim();
  const sheetName = $('adminSheetName').value.trim() || 'Sheet1';
  const headerRow = parseInt($('adminHeaderRow').value) || 1;
  const errEl = $('sheetConfigError');
  errEl.style.display = 'none';

  if (!sheetUrl) {
    errEl.textContent = 'Google Sheet URL is required.';
    errEl.style.display = 'block';
    return;
  }

  const columnMapping = {};
  if (withMapping || adminDetectedHeaders.length) {
    FIELD_DEFS.forEach(field => {
      const sel = $(`admin_map_${field.key}`);
      if (sel && sel.value) columnMapping[field.key] = sel.value;
    });

    // Gather additional questions values
    const additionalSelects = document.querySelectorAll('.admin-additional-question-select');
    const additional = [];
    additionalSelects.forEach(sel => {
      if (sel.value) additional.push(sel.value);
    });
    if (additional.length > 0) {
      columnMapping.additional_questions = additional;
    }
  } else if (adminExistingConfig) {
    // Keep existing mapping and additional questions if present
    const existingMapObj = typeof adminExistingConfig.column_mapping === 'string'
      ? JSON.parse(adminExistingConfig.column_mapping || '{}')
      : (adminExistingConfig.column_mapping || {});
    Object.assign(columnMapping, existingMapObj);
  }

  $('saveSheetConfigBtn').disabled = true;
  $('saveSheetConfigBtn').textContent = 'Saving…';

  try {
    const res = await fetch(`/api/admin/users/${userId}/sheets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sheetUrl, sheetName, headerRow, columnMapping }),
    });
    const data = await res.json();

    if (res.ok) {
      showToast('Sheet configuration saved successfully!', 'success');
      $('adminSheetEditorContainer').style.display = 'none';
      await loadAdminSheets(userId);
      loadClients();
    } else {
      errEl.textContent = data.error || 'Failed to save configuration.';
      errEl.style.display = 'block';
    }
  } catch {
    errEl.textContent = 'Network error. Could not save.';
    errEl.style.display = 'block';
  } finally {
    $('saveSheetConfigBtn').disabled = false;
    $('saveSheetConfigBtn').textContent = 'Save Configuration';
  }
}

// ── Admin Webhook Modal ───────────────────────────────────
function openAdminWebhookModal(dataset) {
  const modal = $('adminWebhookModal');
  if (!modal) return;
  const company = dataset.company || dataset.username || 'Client';
  const username = dataset.username || dataset.id;
  const baseUrl = `${window.location.protocol}//${window.location.host}`;
  const webhookUrl = `${baseUrl}/api/webhooks/whatsapp-lead/${username}`;
  const secretKey = 'royal300_ai_webhook_secret_key_2026';

  if ($('adminWebhookTitle')) $('adminWebhookTitle').textContent = `${company} – WhatsApp AI Webhook`;
  if ($('adminWebhookUrl')) $('adminWebhookUrl').value = webhookUrl;
  if ($('adminWebhookSecret')) $('adminWebhookSecret').value = secretKey;

  modal.style.display = 'flex';
}

$('adminWebhookModalClose')?.addEventListener('click', () => {
  if ($('adminWebhookModal')) $('adminWebhookModal').style.display = 'none';
});

$('adminWebhookModal')?.addEventListener('click', (e) => {
  if (e.target === $('adminWebhookModal')) $('adminWebhookModal').style.display = 'none';
});

$('btnAdminCopyWebhookUrl')?.addEventListener('click', () => {
  const val = $('adminWebhookUrl').value;
  if (val) {
    navigator.clipboard.writeText(val);
    showToast('Webhook URL copied to clipboard!', 'success');
  }
});

$('btnAdminCopyWebhookSecret')?.addEventListener('click', () => {
  const val = $('adminWebhookSecret').value;
  if (val) {
    navigator.clipboard.writeText(val);
    showToast('Secret key copied to clipboard!', 'success');
  }
});

// ── Utils ─────────────────────────────────────────────────
function escHtml(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── Init ──────────────────────────────────────────────────
async function init() {
  await loadUser();
  loadStats();
  loadClients();
}

init();
