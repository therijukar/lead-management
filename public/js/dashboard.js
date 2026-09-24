'use strict';

// ── State ────────────────────────────────────────────────
let currentStatus = 'new';
let currentPage   = 1;
let totalLeads    = 0;
let searchTimeout = null;
let currentUser   = null;
let openLeadId    = null;
const LIMIT       = 100000;
let autoSyncTimer = null;
let sheetConfig   = null;
let allFetchedLeads = [];
let allSalesPersons = [];

// ── DOM Helpers ──────────────────────────────────────────
const $ = id => document.getElementById(id);

function getNormalizedStatus(status) {
  if (!status || typeof status !== 'string') return 'new';
  const s = status.trim().toLowerCase();
  if (s === 'new' || s === 'new lead' || s === 'new_lead' || s === 'unread') return 'new';
  if (s === 'closed' || s === 'closed_lead' || s === 'completed' || s === 'done' || s === 'won' || s === 'lost') return 'closed';
  return 'open';
}

function showToast(msg, type = 'info') {
  const container = $('toastContainer');
  if (!container) return;
  const icons = { success: '✅', error: '❌', info: 'ℹ️', warn: '⚠️' };
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<span>${icons[type] || 'ℹ️'}</span><span>${msg}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('hiding');
    setTimeout(() => toast.remove(), 250);
  }, 4000);
}

// ── Auth ─────────────────────────────────────────────────
async function loadUser() {
  const res  = await fetch('/api/auth/me');
  if (!res.ok) { window.location.href = '/'; return; }
  currentUser = await res.json();

  if (currentUser.isSalesPerson) {
    const displayName = currentUser.salesPersonName || currentUser.username;
    $('sidebarUserName').textContent = displayName;
    $('companyBadge').textContent    = `${currentUser.companyName} (Sales Rep: ${displayName})`;
    const roleEl = document.querySelector('.user-role');
    if (roleEl) roleEl.textContent = 'Sales Representative';
    
    // Hide Sales Persons management link for Sales Representatives
    const navSp = $('navSalesPersons');
    if (navSp) navSp.style.display = 'none';

    const av = $('userAvatar');
    if (av) av.textContent = displayName[0].toUpperCase();
  } else {
    $('sidebarUserName').textContent = currentUser.companyName || currentUser.username;
    $('companyBadge').textContent    = currentUser.companyName || currentUser.username;
    const av = $('userAvatar');
    if (av) av.textContent = (currentUser.companyName || currentUser.username || '?')[0].toUpperCase();
    if ($('btnOpenWebhookModal')) $('btnOpenWebhookModal').style.display = 'inline-flex';
  }

  if (currentUser.logoUrl) {
    const logoContainer = $('logoContainer');
    const clientLogo = $('clientLogo');
    if (logoContainer && clientLogo) {
      clientLogo.src = currentUser.logoUrl;
      logoContainer.style.display = 'flex';
    }
  } else {
    const logoContainer = $('logoContainer');
    if (logoContainer) {
      logoContainer.style.display = 'none';
    }
  }

  if (currentUser.allowManual || currentUser.isSalesPerson) {
    const btn = $('btnManualLead');
    if (btn) btn.style.display = 'inline-flex';
  }
}

$('logoutBtn')?.addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.href = '/';
});

// ── Sidebar Toggle ────────────────────────────────────────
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

// ── Leads Loading ─────────────────────────────────────────
async function loadLeads(page = 1, isSilent = false) {
  currentPage = page;

  // Save current scroll position before re-rendering
  const savedScrollTop = window.scrollY || document.documentElement.scrollTop || 0;

  if (!isSilent) {
    $('leadsLoading').style.display  = 'flex';
    $('leadsList').innerHTML         = '';
    $('leadsEmpty').style.display    = 'none';
    $('pagination').style.display    = 'none';
  }

  const params = new URLSearchParams({
    page,
    limit: LIMIT,
  });

  try {
    const res  = await fetch(`/api/leads?${params}`);
    if (!res.ok) {
      if (res.status === 401) { window.location.href = '/'; return; }
      throw new Error('Failed to load leads');
    }
    const data = await res.json();

    if (!isSilent) {
      $('leadsLoading').style.display = 'none';
    }
    totalLeads = data.total;
    allFetchedLeads = data.leads || [];

    // Update stats
    $('statNew').textContent    = data.stats.new    || 0;
    $('statOpen').textContent   = data.stats.open   || 0;
    $('statClosed').textContent = data.stats.closed || 0;
    $('statTotal').textContent  = (data.stats.new || 0) + (data.stats.open || 0) + (data.stats.closed || 0);

    // Populate Campaign options dynamically
    populateCampaignOptions();

    // Apply local filters and render
    applyFiltersAndRender();

    // Restore scroll position so page doesn't jump to top
    if (savedScrollTop > 0) {
      window.scrollTo(0, savedScrollTop);
    }

    updateSyncStatus();
  } catch (err) {
    console.error('Error loading leads:', err);
    if (!isSilent) {
      $('leadsLoading').style.display = 'none';
      $('leadsEmpty').style.display   = 'flex';
      $('emptyMessage').textContent   = 'Error loading leads. Please refresh.';
    }
  }
}

// ── Render Lead Cards ─────────────────────────────────────
function renderLeads(leads) {
  const list = $('leadsList');
  if (!list) return;

  const cardsHtml = leads.map(lead => {
    const normStatus = getNormalizedStatus(lead.status);
    const mapping = lead.column_mapping 
      ? (typeof lead.column_mapping === 'string' ? JSON.parse(lead.column_mapping) : lead.column_mapping)
      : {};

    const nameLabel     = mapping.name || 'Name';
    const phoneLabel    = mapping.phone || 'Phone';
    const emailLabel    = mapping.email || 'Email';
    const sourceLabel   = mapping.source || 'Source';
    const messageLabel  = mapping.message || 'Question/Message';
    const campaignLabel = mapping.campaign || 'Campaign';

    const timeAgo   = formatTimeAgo(lead.created_at);
    const statusLabel = { new: 'New & Open', open: 'In Progress', closed: 'Closed' }[normStatus] || 'New & Open';

    const followupBadge = lead.followup_date 
      ? `<span class="lead-followup-badge" style="background: rgba(139, 92, 246, 0.12); color: #a78bfa; border: 1px solid rgba(139, 92, 246, 0.2); padding: 2px 8px; border-radius: 20px; font-size: 11.5px; font-weight: 500;">📅 Follow-up: ${new Date(lead.followup_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>`
      : '';

    const interestBadge = lead.interest_status === 'interested'
      ? `<span class="lead-interest-badge badge-interested" style="background: rgba(34, 197, 94, 0.12); color: #4ade80; border: 1px solid rgba(34, 197, 94, 0.2); padding: 2px 8px; border-radius: 20px; font-size: 11.5px; font-weight: 500;">🔥 Interested</span>`
      : (lead.interest_status === 'not_interested'
        ? `<span class="lead-interest-badge badge-not-interested" style="background: rgba(239, 68, 68, 0.12); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.2); padding: 2px 8px; border-radius: 20px; font-size: 11.5px; font-weight: 500;">❄️ Not Interested</span>`
        : '');

    const closureBadge = lead.closure_status === 'sale_completed'
      ? `<span class="lead-closure-badge badge-sale-completed" style="background: rgba(34, 197, 94, 0.12); color: #4ade80; border: 1px solid rgba(34, 197, 94, 0.2); padding: 2px 8px; border-radius: 20px; font-size: 11.5px; font-weight: 500;">🎉 Purchased</span>`
      : (lead.closure_status === 'no_sale'
        ? `<span class="lead-closure-badge badge-no-sale" style="background: rgba(239, 68, 68, 0.12); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.2); padding: 2px 8px; border-radius: 20px; font-size: 11.5px; font-weight: 500;">❌ Not Purchased</span>`
        : '');

    const assignedPerson = allSalesPersons.find(sp => sp.id === lead.sales_person_id);
    const assignedName = lead.sales_person_name || (assignedPerson ? assignedPerson.name : null);
    const badgeColor = assignedName ? '#818cf8' : '#9ca3af';
    const badgeBg = assignedName ? 'rgba(99, 102, 241, 0.12)' : 'rgba(255, 255, 255, 0.05)';
    const badgeBorder = assignedName ? 'rgba(99, 102, 241, 0.2)' : 'rgba(255, 255, 255, 0.1)';

    const salesPersonOptions = allSalesPersons.map(sp => 
      `<option value="${sp.id}" ${lead.sales_person_id === sp.id ? 'selected' : ''}>${escHtml(sp.name)}</option>`
    ).join('');

    const salesPersonBadge = (currentUser && currentUser.isSalesPerson)
      ? `<span style="background: rgba(99, 102, 241, 0.12); color: #818cf8; border: 1px solid rgba(99, 102, 241, 0.2); padding: 2px 10px; border-radius: 20px; font-size: 11.5px; font-weight: 500;">👤 ${escHtml(assignedName || currentUser.salesPersonName || 'Assigned')}</span>`
      : `
      <div class="sales-assign-badge-wrapper" onclick="event.stopPropagation();" style="display: inline-flex; align-items: center; position: relative;">
        <select class="sales-assign-select-badge" data-id="${lead.id}" style="appearance: none; -webkit-appearance: none; -moz-appearance: none; background: ${badgeBg}; color: ${badgeColor}; border: 1px solid ${badgeBorder}; padding: 2px 10px; padding-left: 20px; padding-right: 8px; border-radius: 20px; font-size: 11.5px; font-weight: 500; font-family: inherit; outline: none; cursor: pointer; height: 21px; line-height: 15px; transition: var(--transition);">
          <option value="">Unassigned</option>
          ${salesPersonOptions}
        </select>
        <span style="position: absolute; left: 8px; pointer-events: none; color: ${badgeColor}; font-size: 10px; top: 50%; transform: translateY(-50%);">👤</span>
      </div>
    `;

    const sheetBadge = lead.sheet_name
      ? `<span class="lead-sheet-badge" style="background: rgba(99, 102, 241, 0.08); color: #818cf8; border: 1px solid rgba(99, 102, 241, 0.15); padding: 2px 8px; border-radius: 20px; font-size: 11.5px; font-weight: 500; display: inline-flex; align-items: center; gap: 4px;">📄 ${escHtml(lead.sheet_name)}</span>`
      : `<span class="lead-sheet-badge" style="background: rgba(245, 158, 11, 0.08); color: #f59e0b; border: 1px solid rgba(245, 158, 11, 0.15); padding: 2px 8px; border-radius: 20px; font-size: 11.5px; font-weight: 500; display: inline-flex; align-items: center; gap: 4px;">👤 Manual Lead</span>`;

    return `
      <div class="lead-card status-${normStatus}" data-id="${lead.id}">
        <div class="lead-card-main">
          <div>
            <div class="lead-meta" style="display: flex; flex-wrap: wrap; align-items: center; gap: 6px;">
              <span class="lead-name" title="${escHtml(nameLabel)}">${escHtml(lead.name || 'Unknown Lead')}</span>
              <span class="badge badge-${lead.status}">${statusLabel}</span>
              ${sheetBadge}
              ${followupBadge}
              ${interestBadge}
              ${closureBadge}
              ${lead.campaign ? `<span class="lead-campaign-badge" title="${escHtml(campaignLabel)}">📣 ${escHtml(lead.campaign)}</span>` : ''}
              ${salesPersonBadge}
            </div>
            <div class="lead-contact" style="margin-top:6px;">
              ${lead.phone ? `<span>📞 <a href="tel:${escHtml(cleanPhone(lead.phone))}" class="lead-phone-link">${escHtml(lead.phone.replace(/^p\s*:\s*/i, ''))}</a></span>` : ''}
              ${lead.email ? `<span>✉️ ${escHtml(lead.email)}</span>` : ''}
              ${lead.source ? (
                sourceLabel.toLowerCase().trim() === 'is_organic'
                  ? `<span>${String(lead.source).toLowerCase() === 'true' ? '🌱 Organic' : '📢 Paid Ad'}</span>`
                  : `<span>🌐 ${escHtml(lead.source)}</span>`
              ) : ''}
            </div>
            ${renderLeadMessageCardHtml(lead.message, messageLabel)}
            ${lead.remarks ? `
              <div class="lead-remark-preview" style="margin-top: 8px; font-size: 12px; background: rgba(234, 179, 8, 0.04); border-left: 2.5px solid #eab308; padding: 6px 10px; color: var(--clr-text-2); border-radius: 2px; line-height: 1.45; word-break: break-word;">
                <span style="font-weight: 600; color: #f59e0b; font-size: 10px; text-transform: uppercase; display: block; margin-bottom: 2px; letter-spacing: 0.3px;">✍️ Remark</span>
                "${escHtml(lead.remarks)}"
              </div>
            ` : ''}
          </div>
          <div class="lead-actions">
            <span class="lead-timestamp">${timeAgo}</span>
            ${lead.phone ? `
              <a href="tel:${escHtml(cleanPhone(lead.phone))}" class="lead-action-btn btn-call" title="Call Lead" onclick="event.stopPropagation();">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>
                Call
              </a>
            ` : ''}
            <button class="lead-action-btn btn-remark" data-id="${lead.id}" data-name="${escHtml(lead.name || 'Unknown Lead')}" data-remark="${escHtml(lead.remarks || '')}" data-action="remark" title="Add / Edit Remark" style="display: inline-flex; align-items: center; gap: 4px;">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
              Remark
            </button>
            ${normStatus === 'new' ? `
              <button class="lead-action-btn btn-mark-open" data-id="${lead.id}" data-action="open">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>
                Mark Open
              </button>` : ''}
            ${normStatus === 'open' ? `
              <button class="lead-action-btn btn-mark-closed" data-id="${lead.id}" data-action="closed">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                Close Lead
              </button>` : ''}
            <button class="lead-action-btn btn-view-lead" data-id="${lead.id}" data-action="view">
              View Details
            </button>
          </div>
        </div>
      </div>
    `;
  });

  list.innerHTML = cardsHtml.join('');
}

function handleLeadAction(e) {
  const btn = e.target.closest('[data-action]');
  if (e.target.closest('.lead-phone-link')) {
    return;
  }

  if (btn) {
    e.stopPropagation();
    const id     = btn.dataset.id;
    const action = btn.dataset.action;

    if (action === 'view')   { openLeadModal(id); return; }
    if (action === 'open')   { updateLeadStatus(id, 'open'); return; }
    if (action === 'closed') { openCloseLeadModal(id); return; }
    if (action === 'remark') { openRemarkModal(id, btn.dataset.name, btn.dataset.remark); return; }
    return;
  }

  const card = e.target.closest('.lead-card');
  if (card) {
    openLeadModal(card.dataset.id);
  }
}

async function updateLeadStatus(id, status, notes, closure_status) {
  try {
    const res = await fetch(`/api/leads/${id}/status`, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ status, notes, closure_status }),
    });
    if (!res.ok) throw new Error('Failed');

    const label = { new: 'marked as New & Open', open: 'marked as In Progress', closed: 'marked as Closed' }[status];
    showToast(`Lead ${label}!`, 'success');
    loadLeads(currentPage, true);

    // If modal is open for this lead, close it
    if (openLeadId === parseInt(id)) closeModal();
  } catch {
    showToast('Failed to update lead status.', 'error');
  }
}

// ── Lead Detail Modal ─────────────────────────────────────
async function openLeadModal(id) {
  openLeadId = parseInt(id);
  const modal = $('leadModal');
  modal.style.display = 'flex';
  $('modalBody').innerHTML  = '<div class="loading-state"><div class="spinner"></div><p>Loading…</p></div>';
  $('modalFooter').innerHTML = '';

  try {
    // Fetch from existing loaded leads (DOM search)
    const card    = document.querySelector(`.lead-card[data-id="${id}"]`);
    const res     = await fetch(`/api/leads?search=&page=1&limit=200`);
    const data    = await res.json();
    const lead    = data.leads.find(l => l.id == id);

    if (!lead) { closeModal(); return; }

    const rawData = typeof lead.raw_data === 'string' ? JSON.parse(lead.raw_data || '{}') : (lead.raw_data || {});

    const mapping = lead.column_mapping 
      ? (typeof lead.column_mapping === 'string' ? JSON.parse(lead.column_mapping) : lead.column_mapping)
      : {};

    const nameLabel     = mapping.name || 'Name';
    const phoneLabel    = mapping.phone || 'Phone';
    const emailLabel    = mapping.email || 'Email';
    const sourceLabel   = mapping.source || 'Source';
    const messageLabel  = mapping.message || 'Question/Message';
    const campaignLabel = mapping.campaign || 'Campaign';

    $('modalTitle').textContent = lead.name || 'Lead Details';
    $('modalBody').className = 'modal-body lead-detail-modal-body';
    
    $('modalBody').innerHTML = `
      <div class="modal-body-top">
        <div class="lead-detail-grid">
          ${detailField(cleanQuestionKey(nameLabel), lead.name)}
          ${detailField(cleanQuestionKey(phoneLabel), lead.phone ? lead.phone.replace(/^p\s*:\s*/i, '') : '', lead.phone ? `<a href="tel:${escHtml(cleanPhone(lead.phone))}" class="lead-phone-link">${escHtml(lead.phone.replace(/^p\s*:\s*/i, ''))}</a>` : null)}
          ${detailField(cleanQuestionKey(emailLabel), lead.email, lead.email ? `<a href="mailto:${escHtml(lead.email)}">${escHtml(lead.email)}</a>` : null)}
          ${detailField(
            cleanQuestionKey(sourceLabel),
            null,
            sourceLabel.toLowerCase().trim() === 'is_organic'
              ? (String(lead.source).toLowerCase() === 'true' ? '🌱 Organic' : '📢 Paid Ad')
              : (lead.source ? escHtml(lead.source) : '<span class="empty">—</span>')
          )}
          ${detailField(cleanQuestionKey(campaignLabel), lead.campaign)}
          ${detailField('Status', null, `
            <select class="status-select" id="modalStatusSelect">
              <option value="new" ${lead.status === 'new' ? 'selected' : ''}>New &amp; Open</option>
              <option value="open" ${lead.status === 'open' ? 'selected' : ''}>In Progress</option>
              <option value="closed" ${lead.status === 'closed' ? 'selected' : ''}>Closed</option>
            </select>
          `)}
          ${detailField('Assigned To', null, `
            <select class="status-select" id="modalSalesPersonSelect">
              <option value="">Unassigned</option>
              ${allSalesPersons.map(sp => 
                `<option value="${sp.id}" ${lead.sales_person_id === sp.id ? 'selected' : ''}>${escHtml(sp.name)}</option>`
              ).join('')}
            </select>
          `)}
          ${lead.sheet_name ? detailField('Google Sheet Source', `📄 ${lead.sheet_name}`) : detailField('Lead Source Type', '👤 Manually Added')}
          
          <div class="detail-field-card followup-only-field" style="display: ${lead.status === 'open' ? 'block' : 'none'}; grid-column: span 2;">
            <p class="detail-label" style="margin-bottom: 6px;">📅 Follow-up Schedule</p>
            <div class="custom-calendar-wrapper">
              <button type="button" class="custom-calendar-trigger" id="customCalendarTrigger">
                <span id="calendarTriggerText">
                  ${lead.followup_date 
                    ? new Date(lead.followup_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) 
                    : 'No Follow-up Scheduled'}
                </span>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
              </button>
              <input type="hidden" id="modalFollowupDate" value="${lead.followup_date ? lead.followup_date.substring(0, 10) : ''}" />
              
              <div class="custom-calendar-popover" id="customCalendarPopover" style="display: none;">
                <div class="custom-calendar-header">
                  <button type="button" class="btn btn-ghost btn-sm" id="calPrevMonth" style="padding: 4px 8px; font-size: 11px;">&lt;</button>
                  <span id="calMonthYearText" style="font-weight: 600; font-size: 13px;"></span>
                  <button type="button" class="btn btn-ghost btn-sm" id="calNextMonth" style="padding: 4px 8px; font-size: 11px;">&gt;</button>
                </div>
                <div class="custom-calendar-days-grid" id="calendarDaysGrid"></div>
              </div>
            </div>

            <div class="followup-presets" style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px;">
              <button type="button" class="preset-btn" data-days="1">Tomorrow</button>
              <button type="button" class="preset-btn" data-days="3">3 Days</button>
              <button type="button" class="preset-btn" data-days="7">1 Week</button>
              <button type="button" class="preset-btn" data-days="14">2 Weeks</button>
              <button type="button" class="preset-btn" data-days="30">1 Month</button>
              <button type="button" class="preset-btn btn-clear-followup" style="background: rgba(239, 68, 68, 0.08); color: #f87171; border-color: rgba(239, 68, 68, 0.2);">Clear</button>
            </div>
          </div>

          <div class="detail-field-card followup-only-field" style="display: ${lead.status === 'open' ? 'block' : 'none'}; grid-column: span 2;">
            <p class="detail-label" style="margin-bottom: 6px;">💡 Client Interest</p>
            <div class="interest-segmented-control">
              <button type="button" class="interest-btn btn-interested ${lead.interest_status === 'interested' ? 'active' : ''}" data-val="interested">
                🔥 Interested
              </button>
              <button type="button" class="interest-btn btn-not-interested ${lead.interest_status === 'not_interested' ? 'active' : ''}" data-val="not_interested">
                ❄️ Not Interested
              </button>
              <input type="hidden" id="modalInterestStatus" value="${lead.interest_status || ''}" />
            </div>
          </div>

           ${detailField('Received', new Date(lead.created_at).toLocaleString())}
          ${lead.closed_at ? detailField('Closed Date', new Date(lead.closed_at).toLocaleString()) : ''}
          ${lead.closure_status ? detailField('Closure Outcome', lead.closure_status === 'sale_completed' ? '🎉 Purchased' : '❌ Not Purchased') : ''}
          
          <div class="detail-field-card" style="grid-column: span 2; margin-top: 6px;">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
              <p class="detail-label" style="margin: 0;">✍️ Remark</p>
              <button type="button" class="btn btn-ghost btn-sm" id="btnEditRemarkInModal" data-id="${lead.id}" data-name="${escHtml(lead.name || 'Unknown Lead')}" data-remark="${escHtml(lead.remarks || '')}" style="padding: 4px 8px; font-size: 11px; height: auto;">Edit Remark</button>
            </div>
            <div style="font-size: 12.5px; color: var(--clr-text-2); background: rgba(255,255,255,0.015); border: 1px dashed var(--clr-border); padding: 10px 12px; border-radius: 6px; min-height: 40px; line-height: 1.45; word-break: break-word; font-style: ${lead.remarks ? 'normal' : 'italic'};">
              ${lead.remarks ? escHtml(lead.remarks) : 'No remarks added yet.'}
            </div>
          </div>
        </div>
      </div>
      
      <div class="modal-toggle-divider">
        <button type="button" class="btn-toggle-modal-section" id="modalSectionToggleBtn">
          <span>See More</span>
          <svg class="toggle-icon" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
      </div>
      
      <div class="modal-body-bottom" style="display: none;">
        ${renderLeadMessageHtml(lead.message, messageLabel)}

        <p class="detail-label">Notes</p>
        <textarea class="notes-area" id="modalNotes" placeholder="Add your notes about this lead…">${escHtml(lead.notes || '')}</textarea>

        <p class="section-title">All Sheet Data</p>
        <table class="raw-data-table">
          ${Object.entries(rawData).map(([k, v]) => `
            <tr>
              <td>${escHtml(cleanQuestionKey(k))}</td>
              <td>${escHtml(cleanAnswerValue(v) || '—')}</td>
            </tr>
          `).join('')}
        </table>
      </div>
    `;

    const footerHtml = [];
    footerHtml.push(`<button class="btn btn-ghost" id="modalCloseBtn">Close</button>`);
    footerHtml.push(`<button class="btn btn-primary" id="modalSaveNotes">Save Changes</button>`);
    $('modalFooter').innerHTML = footerHtml.join('');

    $('modalCloseBtn')?.addEventListener('click', closeModal);

    const toggleBtn = $('modalSectionToggleBtn');
    const topSec = document.querySelector('.modal-body-top');
    const bottomSec = document.querySelector('.modal-body-bottom');

    toggleBtn?.addEventListener('click', () => {
      const isExpanded = bottomSec.style.display !== 'none';
      if (isExpanded) {
        bottomSec.style.display = 'none';
        topSec.style.display = 'block';
        toggleBtn.querySelector('span').textContent = 'See More';
        toggleBtn.querySelector('.toggle-icon').innerHTML = '<polyline points="6 9 12 15 18 9"></polyline>';
      } else {
        bottomSec.style.display = 'block';
        topSec.style.display = 'none';
        toggleBtn.querySelector('span').textContent = 'See Less';
        toggleBtn.querySelector('.toggle-icon').innerHTML = '<polyline points="18 15 12 9 6 15"></polyline>';
      }
    });

    const interestBtns = document.querySelectorAll('.interest-btn');
    const interestInput = $('modalInterestStatus');
    interestBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.val;
        if (btn.classList.contains('active')) {
          btn.classList.remove('active');
          interestInput.value = '';
        } else {
          interestBtns.forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
          interestInput.value = val;
        }
      });
    });

    let currentCalYear = new Date().getFullYear();
    let currentCalMonth = new Date().getMonth();

    function renderCustomCalendar(year, month) {
      currentCalYear = year;
      currentCalMonth = month;
      const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      $('calMonthYearText').textContent = `${months[month]} ${year}`;

      const grid = $('calendarDaysGrid');
      grid.innerHTML = '';

      ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach(d => {
        const h = document.createElement('div');
        h.className = 'calendar-day-header';
        h.textContent = d;
        grid.appendChild(h);
      });

      const firstDayIdx = new Date(year, month, 1).getDay();
      const totalDays = new Date(year, month + 1, 0).getDate();

      for (let i = 0; i < firstDayIdx; i++) {
        grid.appendChild(document.createElement('div'));
      }

      const todayStr = new Date().toISOString().substring(0, 10);
      const selectedVal = $('modalFollowupDate').value;

      for (let day = 1; day <= totalDays; day++) {
        const cell = document.createElement('div');
        cell.className = 'calendar-day-cell';
        cell.textContent = day;

        const cellDateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

        if (selectedVal === cellDateStr) cell.classList.add('active');
        if (cellDateStr < todayStr) {
          cell.classList.add('disabled');
        } else {
          cell.addEventListener('click', (e) => {
            e.stopPropagation();
            document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
            $('modalFollowupDate').value = cellDateStr;
            $('calendarTriggerText').textContent = new Date(year, month, day).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
            $('customCalendarPopover').style.display = 'none';
            renderCustomCalendar(year, month);
          });
        }
        grid.appendChild(cell);
      }
    }

    const calTrigger = $('customCalendarTrigger');
    const calPopover = $('customCalendarPopover');
    calTrigger?.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = calPopover.style.display !== 'none';
      calPopover.style.display = isOpen ? 'none' : 'block';
      if (!isOpen) {
        const currentVal = $('modalFollowupDate').value;
        const initDate = currentVal ? new Date(currentVal) : new Date();
        renderCustomCalendar(initDate.getFullYear(), initDate.getMonth());
      }
    });

    document.addEventListener('click', (e) => {
      if (calPopover && calPopover.style.display !== 'none' && !e.target.closest('.custom-calendar-wrapper')) {
        calPopover.style.display = 'none';
      }
    });

    $('calPrevMonth')?.addEventListener('click', (e) => {
      e.stopPropagation();
      let m = currentCalMonth - 1;
      let y = currentCalYear;
      if (m < 0) { m = 11; y--; }
      renderCustomCalendar(y, m);
    });

    $('calNextMonth')?.addEventListener('click', (e) => {
      e.stopPropagation();
      let m = currentCalMonth + 1;
      let y = currentCalYear;
      if (m > 11) { m = 0; y++; }
      renderCustomCalendar(y, m);
    });

    const presetBtns = document.querySelectorAll('.preset-btn[data-days]');
    presetBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        presetBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        
        const days = parseInt(btn.dataset.days);
        const targetDate = new Date();
        targetDate.setDate(targetDate.getDate() + days);
        
        const yyyy = targetDate.getFullYear();
        const mm = String(targetDate.getMonth() + 1).padStart(2, '0');
        const dd = String(targetDate.getDate()).padStart(2, '0');
        const dateStr = `${yyyy}-${mm}-${dd}`;
        
        $('modalFollowupDate').value = dateStr;
        $('calendarTriggerText').textContent = targetDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      });
    });

    document.querySelector('.btn-clear-followup')?.addEventListener('click', () => {
      presetBtns.forEach(b => b.classList.remove('active'));
      $('modalFollowupDate').value = '';
      $('calendarTriggerText').textContent = 'No Follow-up Scheduled';
    });

    $('modalStatusSelect')?.addEventListener('change', async (e) => {
      const newStatus = e.target.value;
      const notes = $('modalNotes').value;
      
      if (newStatus === 'closed') {
        $('modalStatusSelect').value = lead.status;
        closeModal();
        openCloseLeadModal(id);
        return;
      }

      const followupFields = document.querySelectorAll('.followup-only-field');
      followupFields.forEach(el => {
        el.style.display = newStatus === 'open' ? 'block' : 'none';
      });

      await updateLeadStatus(id, newStatus, notes);
    });

    $('modalSaveNotes')?.addEventListener('click', async () => {
      const notes = $('modalNotes').value;
      const followup_date = $('modalFollowupDate')?.value || null;
      const interest_status = $('modalInterestStatus')?.value || null;
      const salesPersonId = $('modalSalesPersonSelect')?.value || null;

      // 1. Save notes
      await fetch(`/api/leads/${id}/notes`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ notes }),
      });

      // 2. Save follow-up details
      await fetch(`/api/leads/${id}/followup`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ followup_date, interest_status }),
      });

      // 3. Save assignment details
      await fetch(`/api/leads/${id}/assign`, {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ salesPersonId }),
      });

      showToast('Changes saved successfully!', 'success');
      closeModal();
      loadLeads(currentPage, true);
    });
  } catch (err) {
    $('modalBody').innerHTML = '<p style="color:var(--clr-error);">Failed to load lead details.</p>';
  }
}

function detailField(label, value, customHtml) {
  const display = customHtml || (value ? escHtml(String(value)) : '<span class="empty">—</span>');
  return `<div class="detail-field-card"><p class="detail-label">${label}</p><p class="detail-value">${display}</p></div>`;
}

function closeModal() {
  openLeadId = null;
  $('leadModal').style.display = 'none';
}

$('modalClose')?.addEventListener('click', closeModal);
$('leadModal')?.addEventListener('click', e => { if (e.target === $('leadModal')) closeModal(); });

// ── Stats Bar Cards Click ─────────────────────────────────
$('statsBar')?.addEventListener('click', e => {
  const card = e.target.closest('.stat-card');
  if (!card) return;
  const status = card.dataset.status;
  
  // Find corresponding tab and trigger click to filter list
  const tab = document.querySelector(`.filter-tab[data-status="${status}"]`);
  if (tab) tab.click();
});

// ── Filter Tabs ───────────────────────────────────────────
$('filterTabs')?.addEventListener('click', e => {
  const tab = e.target.closest('.filter-tab');
  if (!tab) return;
  document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
  tab.classList.add('active');
  currentStatus = tab.dataset.status;
  
  // Sync advanced filter select
  if ($('filterStatus')) {
    $('filterStatus').value = currentStatus || '';
  }
  
  applyFiltersAndRender();
});

// ── Search ────────────────────────────────────────────────
$('searchInput')?.addEventListener('input', () => {
  applyFiltersAndRender();
});

// ── Pagination ────────────────────────────────────────────
$('prevPage')?.addEventListener('click', () => loadLeads(currentPage - 1));
$('nextPage')?.addEventListener('click', () => loadLeads(currentPage + 1));

// ── Manual Sync ───────────────────────────────────────────
$('syncNowBtn')?.addEventListener('click', async () => {
  const btn = $('syncNowBtn');
  btn.disabled = true;
  setSyncState('syncing', 'Syncing…');

  try {
    const res  = await fetch('/api/leads/sync', { method: 'POST' });
    const data = await res.json();

    if (res.ok) {
      setSyncState('synced', `Synced – ${data.newLeads} new`);
      showToast(data.message, 'success');
      loadLeads(currentPage);
    } else {
      setSyncState('error', 'Sync failed');
      showToast(data.error || 'Sync failed.', 'error');
    }
  } catch {
    setSyncState('error', 'Sync error');
    showToast('Sync failed. Check your connection.', 'error');
  } finally {
    btn.disabled = false;
  }
});

// ── Sync Status ───────────────────────────────────────────
function setSyncState(state, label) {
  const dot   = $('syncDot');
  const lbl   = $('syncLabel');
  if (!dot || !lbl) return;
  dot.className  = `sync-dot ${state}`;
  lbl.textContent = label;
}

async function updateSyncStatus() {
  try {
    const res  = await fetch('/api/leads/sync-status');
    if (!res.ok) return;
    const log  = await res.json();
    if (log) {
      const ago = formatTimeAgo(log.synced_at);
      setSyncState(log.status === 'success' ? 'synced' : 'error', `Last sync: ${ago}`);
    } else {
      setSyncState('', 'Never synced');
    }
  } catch {}
}

// ── Auto sync every 60 seconds ────────────────────────────
function startAutoSync() {
  autoSyncTimer = setInterval(async () => {
    // Check if any modal is active or open
    const leadModal = $('leadModal');
    const remarkModal = $('remarkModal');
    const closeLeadModal = $('closeLeadModal');
    const manualLeadModal = $('manualLeadModal');
    const isModalOpen = (leadModal && leadModal.style.display === 'flex') ||
                        (remarkModal && remarkModal.style.display === 'flex') ||
                        (closeLeadModal && closeLeadModal.style.display === 'flex') ||
                        (manualLeadModal && manualLeadModal.style.display === 'flex');

    if (isModalOpen) {
      return; // Skip auto-refresh while user is working inside a modal
    }

    try {
      await fetch('/api/leads/sync', { method: 'POST' });
      loadLeads(currentPage, true);
    } catch {}
  }, 60_000);
}

// ── Utils ─────────────────────────────────────────────────
function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cleanQuestionKey(str) {
  if (!str) return '';
  let clean = String(str)
    .replace(/_/g, ' ')
    .replace(/-/g, ' ')
    .trim();
  if (clean.length > 0) {
    clean = clean.charAt(0).toUpperCase() + clean.slice(1);
  }
  return clean;
}

function cleanAnswerValue(str) {
  if (str === null || str === undefined) return '';
  let clean = String(str).trim();
  // Strip starting/ending quotes (single or double)
  clean = clean.replace(/^['"]|['"]$/g, '');
  // If it's a boolean or resembles it, or if it's campaign data, keep it simple.
  if (clean.toLowerCase() === 'true') return 'True';
  if (clean.toLowerCase() === 'false') return 'False';
  
  // Replace underscores/hyphens with spaces
  clean = clean.replace(/_/g, ' ').replace(/-/g, ' ');
  // Capitalize words
  clean = clean.replace(/\b\w/g, c => c.toUpperCase());
  return clean;
}

function cleanPhone(phone) {
  if (!phone) return '';
  // Remove "p:" or "p:" with spaces from the start of the string, case-insensitive
  let clean = String(phone).trim().replace(/^p\s*:\s*/i, '');
  // Keep only digits and plus sign
  return clean.replace(/[^\d+]/g, '');
}

function renderLeadMessageHtml(message, defaultLabel) {
  if (!message) return '';
  try {
    const parsed = JSON.parse(message);
    if (Array.isArray(parsed)) {
      return parsed.map((item, idx) => `
        <div style="margin-top: ${idx === 0 ? '4px' : '12px'}; margin-bottom: 12px;">
          <p class="detail-label" style="margin-bottom: 6px;">❓ ${escHtml(cleanQuestionKey(item.question))}</p>
          <p style="font-size:13.5px; color:var(--clr-text-2); line-height:1.6; font-style:italic; background: rgba(255,255,255,0.015); padding: 12px 14px; border: 1px dashed var(--clr-border); border-radius: var(--radius-sm);">${escHtml(cleanAnswerValue(item.answer))}</p>
        </div>
      `).join('');
    }
  } catch (e) {}

  // Fallback to simple string
  return `
    <div style="margin-top: 4px; margin-bottom: 16px;">
      <p class="detail-label" style="margin-bottom: 6px;">❓ ${escHtml(cleanQuestionKey(defaultLabel))}</p>
      <p style="font-size:13.5px; color:var(--clr-text-2); line-height:1.6; font-style:italic; background: rgba(255,255,255,0.015); padding: 12px 14px; border: 1px dashed var(--clr-border); border-radius: var(--radius-sm);">${escHtml(cleanAnswerValue(message))}</p>
    </div>
  `;
}

function renderLeadMessageCardHtml(message, defaultLabel) {
  if (!message) return '';
  try {
    const parsed = JSON.parse(message);
    if (Array.isArray(parsed)) {
      return parsed.map(item => `
        <div style="margin-top:6px; font-size:12.5px; display:flex; flex-direction:column; gap:4px;">
          <span style="color:var(--clr-text-3); font-weight:600;">❓ ${escHtml(cleanQuestionKey(item.question))}:</span>
          <span style="color:var(--clr-text-2); font-style:italic; padding-left: 14px; word-break: break-word; line-height: 1.5;">${escHtml(cleanAnswerValue(item.answer))}</span>
        </div>
      `).join('');
    }
  } catch (e) {}

  return `
    <div style="margin-top:8px; font-size:12.5px; display:flex; flex-direction:column; gap:4px;">
      <span style="color:var(--clr-text-3); font-weight:600;">❓ ${escHtml(cleanQuestionKey(defaultLabel))}:</span>
      <span style="color:var(--clr-text-2); font-style:italic; padding-left: 14px; word-break: break-word; line-height: 1.5;">${escHtml(cleanAnswerValue(message))}</span>
    </div>
  `;
}

function formatTimeAgo(dateStr) {
  const d     = new Date(dateStr);
  const diff  = Date.now() - d.getTime();
  const mins  = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days  = Math.floor(diff / 86400000);
  if (mins < 1)   return 'just now';
  if (mins < 60)  return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7)   return `${days}d ago`;
  return d.toLocaleDateString();
}

async function loadConfig() {
  try {
    const res = await fetch('/api/settings/sheet');
    if (res.ok) {
      sheetConfig = await res.json();
    }
  } catch (err) {
    console.error('Failed to load sheet config:', err);
  }
}

function populateCampaignOptions() {
  const select = $('filterCampaign');
  if (!select) return;
  const currentVal = select.value;

  const campaigns = [...new Set(allFetchedLeads.map(l => l.campaign).filter(Boolean))];
  campaigns.sort();

  select.innerHTML = '<option value="">All Campaigns</option>' +
    campaigns.map(c => `<option value="${escHtml(c)}">${escHtml(c)}</option>`).join('');

  if (campaigns.includes(currentVal)) {
    select.value = currentVal;
  }
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

window.clearSingleFilter = function(filterType) {
  if (filterType === 'search') {
    if ($('searchInput')) $('searchInput').value = '';
  } else if (filterType === 'month') {
    if ($('filterMonth')) $('filterMonth').value = '';
  } else if (filterType === 'dates') {
    if ($('filterDateFrom')) $('filterDateFrom').value = '';
    if ($('filterDateTo')) $('filterDateTo').value = '';
  } else if (filterType === 'salesPerson') {
    if ($('filterSalesPerson')) $('filterSalesPerson').value = '';
  } else if (filterType === 'campaign') {
    if ($('filterCampaign')) $('filterCampaign').value = '';
  } else if (filterType === 'interest') {
    if ($('filterInterest')) $('filterInterest').value = '';
  } else if (filterType === 'closure') {
    if ($('filterClosure')) $('filterClosure').value = '';
  } else if (filterType === 'status') {
    if ($('filterStatus')) $('filterStatus').value = '';
    const defaultTab = $('tabNew') || $('tabAll');
    if (defaultTab) defaultTab.click();
    return;
  }
  applyFiltersAndRender();
};

window.clearAllFilters = function() {
  if ($('searchInput')) $('searchInput').value = '';
  if ($('filterStatus')) $('filterStatus').value = '';
  if ($('filterMonth')) $('filterMonth').value = '';
  if ($('filterDateFrom')) $('filterDateFrom').value = '';
  if ($('filterDateTo')) $('filterDateTo').value = '';
  const filterInt = $('filterInterest');
  if (filterInt) filterInt.value = '';
  if ($('filterCampaign')) $('filterCampaign').value = '';
  if ($('filterClosure')) $('filterClosure').value = '';
  if ($('filterSalesPerson')) $('filterSalesPerson').value = '';

  const defaultTab = $('tabNew') || $('tabAll');
  if (defaultTab) defaultTab.click();

  applyFiltersAndRender();
  const popover = $('advancedFilterPopover');
  if (popover) popover.style.display = 'none';
};

function applyFiltersAndRender() {
  let filtered = [...allFetchedLeads];
  const activeFilters = [];

  // 1. Status Filter
  const filterStatusSelect = $('filterStatus');
  let selectedStatus = filterStatusSelect ? filterStatusSelect.value : '';
  
  if (selectedStatus) {
    filtered = filtered.filter(l => getNormalizedStatus(l.status) === selectedStatus);
    
    document.querySelectorAll('.filter-tab').forEach(t => {
      t.classList.toggle('active', t.dataset.status === selectedStatus);
    });
    currentStatus = selectedStatus;
  } else {
    if (currentStatus) {
      filtered = filtered.filter(l => getNormalizedStatus(l.status) === currentStatus);
    }
  }

  // 1.5. Sales Person Filter
  const filterSalesPersonSelect = $('filterSalesPerson');
  const selectedSalesPerson = filterSalesPersonSelect ? filterSalesPersonSelect.value : '';

  // Calculate dynamic stats based on sales person filter
  let leadsForStats = [...allFetchedLeads];
  if (selectedSalesPerson) {
    if (selectedSalesPerson === 'unassigned') {
      leadsForStats = leadsForStats.filter(l => !l.sales_person_id);
      filtered = filtered.filter(l => !l.sales_person_id);
      activeFilters.push({ type: 'salesPerson', label: '👤 Unassigned' });
    } else {
      leadsForStats = leadsForStats.filter(l => String(l.sales_person_id) === selectedSalesPerson);
      filtered = filtered.filter(l => String(l.sales_person_id) === selectedSalesPerson);
      const spObj = allSalesPersons.find(s => String(s.id) === selectedSalesPerson);
      activeFilters.push({ type: 'salesPerson', label: `👤 ${spObj ? spObj.name : 'Sales Rep'}` });
    }
  }

  // Dynamically update stats boxes
  const statNew = leadsForStats.filter(l => getNormalizedStatus(l.status) === 'new').length;
  const statOpen = leadsForStats.filter(l => getNormalizedStatus(l.status) === 'open').length;
  const statClosed = leadsForStats.filter(l => getNormalizedStatus(l.status) === 'closed').length;

  $('statNew').textContent = statNew;
  $('statOpen').textContent = statOpen;
  $('statClosed').textContent = statClosed;
  $('statTotal').textContent = statNew + statOpen + statClosed;

  // 2. Search query filter
  const searchInput = $('searchInput');
  const searchVal = searchInput ? searchInput.value.trim().toLowerCase() : '';
  if (searchVal) {
    filtered = filtered.filter(l => 
      (l.name && l.name.toLowerCase().includes(searchVal)) ||
      (l.phone && l.phone.toLowerCase().includes(searchVal)) ||
      (l.email && l.email.toLowerCase().includes(searchVal)) ||
      (l.message && l.message.toLowerCase().includes(searchVal)) ||
      (l.campaign && l.campaign.toLowerCase().includes(searchVal))
    );
    activeFilters.push({ type: 'search', label: `🔍 "${searchVal}"` });
  }

  // 3. Month Filter
  const monthVal = $('filterMonth') ? $('filterMonth').value : '';
  if (monthVal !== '') {
    const targetMonth = parseInt(monthVal);
    filtered = filtered.filter(l => {
      if (!l.created_at) return false;
      const d = new Date(l.created_at);
      return d.getMonth() === targetMonth;
    });
    activeFilters.push({ type: 'month', label: `📅 ${MONTH_NAMES[targetMonth] || 'Month'}` });
  }

  // 4. Date Range Filter
  const dateFromVal = $('filterDateFrom') ? $('filterDateFrom').value : '';
  const dateToVal = $('filterDateTo') ? $('filterDateTo').value : '';
  if (dateFromVal || dateToVal) {
    filtered = filtered.filter(l => {
      if (!l.created_at) return false;
      const d = new Date(l.created_at);
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const date = String(d.getDate()).padStart(2, '0');
      const dateStr = `${year}-${month}-${date}`;
      
      if (dateFromVal && dateStr < dateFromVal) return false;
      if (dateToVal && dateStr > dateToVal) return false;
      return true;
    });
    const dateLabel = dateFromVal && dateToVal 
      ? `📅 ${dateFromVal} → ${dateToVal}`
      : (dateFromVal ? `📅 From ${dateFromVal}` : `📅 Until ${dateToVal}`);
    activeFilters.push({ type: 'dates', label: dateLabel });
  }

  // 5. Campaign Filter
  const campaignVal = $('filterCampaign') ? $('filterCampaign').value : '';
  if (campaignVal) {
    filtered = filtered.filter(l => l.campaign === campaignVal);
    activeFilters.push({ type: 'campaign', label: `📣 ${campaignVal}` });
  }

  // 5.5. Interest Filter
  const filterInterest = $('filterInterest');
  const interestVal = filterInterest ? filterInterest.value : '';
  if (interestVal) {
    filtered = filtered.filter(l => l.interest_status === interestVal);
    const intLabel = interestVal === 'interested' ? 'Interested' : (interestVal === 'not_interested' ? 'Not Interested' : interestVal);
    activeFilters.push({ type: 'interest', label: `⭐ ${intLabel}` });
  }

  // 5.7. Closure Outcome Filter
  const filterClosure = $('filterClosure');
  const closureVal = filterClosure ? filterClosure.value : '';
  if (closureVal) {
    filtered = filtered.filter(l => l.closure_status === closureVal);
    const closLabel = closureVal === 'sale_completed' ? 'Purchased' : (closureVal === 'no_sale' ? 'Not Purchased' : closureVal);
    activeFilters.push({ type: 'closure', label: `🏷️ ${closLabel}` });
  }

  // 5.8. Update Result Count Badge & Active Filter Tags
  if ($('resultsCountNumber')) {
    $('resultsCountNumber').textContent = filtered.length;
  }
  
  const countUnitSpan = document.querySelector('#resultsCountBadge .results-count-unit');
  if (countUnitSpan) {
    countUnitSpan.textContent = filtered.length === 1 ? 'Lead' : 'Leads';
  }

  const resultsCountBar = $('resultsCountBar');
  if (activeFilters.length > 0) {
    if ($('resultsDetailsText')) {
      $('resultsDetailsText').textContent = `Filtered from ${allFetchedLeads.length} total:`;
    }
    if (resultsCountBar) {
      resultsCountBar.style.display = 'flex';
    }
  } else {
    if ($('resultsDetailsText')) {
      $('resultsDetailsText').textContent = '';
    }
    if (resultsCountBar) {
      resultsCountBar.style.display = 'none';
    }
  }

  const badgesContainer = $('activeFilterBadges');
  if (badgesContainer) {
    badgesContainer.innerHTML = activeFilters.map(f => `
      <span style="background: rgba(255, 255, 255, 0.07); border: 1px solid rgba(255, 255, 255, 0.15); padding: 2px 8px; border-radius: 12px; font-size: 11.5px; color: var(--clr-text); display: inline-flex; align-items: center; gap: 5px;">
        <span>${escHtml(f.label)}</span>
        <button type="button" onclick="clearSingleFilter('${f.type}')" style="background: none; border: none; color: var(--clr-text-3); cursor: pointer; padding: 0 2px; font-size: 13px; line-height: 1; display: inline-flex; align-items: center; justify-content: center; transition: color 0.15s ease;" onmouseover="this.style.color='#f87171'" onmouseout="this.style.color='var(--clr-text-3)'" title="Remove filter">✕</button>
      </span>
    `).join('');
  }

  const btnClear = $('btnClearAllFilters');
  if (btnClear) {
    btnClear.style.display = activeFilters.length > 0 ? 'inline-flex' : 'none';
  }

  // Highlight Filter Toggle button if any filter in popover is set
  const advCount = (selectedSalesPerson ? 1 : 0) + (monthVal !== '' ? 1 : 0) + (dateFromVal || dateToVal ? 1 : 0) + (campaignVal ? 1 : 0) + (interestVal ? 1 : 0) + (closureVal ? 1 : 0);
  const filterToggleBtn = $('btnFilterToggle');
  if (filterToggleBtn) {
    if (advCount > 0) {
      filterToggleBtn.style.borderColor = 'var(--clr-primary)';
      filterToggleBtn.style.color = 'var(--clr-primary)';
      filterToggleBtn.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon></svg>
        Filters (${advCount})
      `;
    } else {
      filterToggleBtn.style.borderColor = '';
      filterToggleBtn.style.color = '';
      filterToggleBtn.innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon></svg>
        Filters
      `;
    }
  }

  // 5.6. Sort open/in-progress leads so that today's followups float to top
  if (currentStatus === 'open') {
    const todayStr = new Date().toISOString().substring(0, 10);
    filtered.sort((a, b) => {
      const aIsToday = a.followup_date && a.followup_date.substring(0, 10) === todayStr ? 1 : 0;
      const bIsToday = b.followup_date && b.followup_date.substring(0, 10) === todayStr ? 1 : 0;
      if (aIsToday !== bIsToday) {
        return bIsToday - aIsToday;
      }
      return new Date(b.created_at) - new Date(a.created_at);
    });
  }

  // Render empty state if no leads match
  if (!filtered.length) {
    $('leadsList').innerHTML = '';
    $('leadsEmpty').style.display = 'flex';
    $('emptyMessage').innerHTML = activeFilters.length > 0
      ? `No leads match your active filters.<br><button class="btn btn-secondary btn-sm" onclick="clearAllFilters()" style="margin-top: 10px; font-size: 11.5px; padding: 6px 14px;">✕ Clear Search &amp; Filters</button>`
      : 'No leads found in this view.';
    return;
  }

  $('leadsEmpty').style.display = 'none';
  renderLeads(filtered);
}

// ── Init ──────────────────────────────────────────────────
async function init() {
  // Setup leads list event delegation
  const list = $('leadsList');
  if (list) {
    list.addEventListener('click', handleLeadAction);
    list.addEventListener('change', async (e) => {
      const select = e.target.closest('.sales-assign-select-badge');
      if (!select) return;
      const leadId = select.dataset.id;
      const salesPersonId = select.value || null;
      try {
        const res = await fetch(`/api/leads/${leadId}/assign`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ salesPersonId })
        });
        if (!res.ok) throw new Error('Failed to assign lead');
        showToast('Lead assignment updated successfully!', 'success');
        
        const lead = allFetchedLeads.find(l => l.id == leadId);
        if (lead) {
          lead.sales_person_id = salesPersonId ? parseInt(salesPersonId) : null;
        }
        applyFiltersAndRender();
      } catch (err) {
        showToast(err.message, 'error');
        const lead = allFetchedLeads.find(l => l.id == leadId);
        select.value = lead && lead.sales_person_id ? lead.sales_person_id : '';
      }
    });
  }

  // Fetch initial profile, config, and sales reps in parallel
  await Promise.allSettled([
    loadUser(),
    loadConfig(),
    loadSalesPersons()
  ]);

  // Register Advanced Filters listeners
  $('btnFilterToggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const popover = $('advancedFilterPopover');
    if (popover) {
      popover.style.display = popover.style.display === 'none' ? 'block' : 'none';
    }
  });

  $('btnCloseFilterPopover')?.addEventListener('click', () => {
    const popover = $('advancedFilterPopover');
    if (popover) popover.style.display = 'none';
  });

  document.addEventListener('click', (e) => {
    const popover = $('advancedFilterPopover');
    const toggleBtn = $('btnFilterToggle');
    if (popover && popover.style.display === 'block') {
      if (!popover.contains(e.target) && e.target !== toggleBtn && !toggleBtn?.contains(e.target)) {
        popover.style.display = 'none';
      }
    }
  });

  $('advancedFilterPopover')?.addEventListener('click', (e) => {
    e.stopPropagation();
  });

  // Real-time filter changes
  $('filterMonth')?.addEventListener('change', () => applyFiltersAndRender());
  $('filterDateFrom')?.addEventListener('change', () => applyFiltersAndRender());
  $('filterDateTo')?.addEventListener('change', () => applyFiltersAndRender());
  $('filterCampaign')?.addEventListener('change', () => applyFiltersAndRender());
  $('filterInterest')?.addEventListener('change', () => applyFiltersAndRender());
  $('filterClosure')?.addEventListener('change', () => applyFiltersAndRender());
  $('filterSalesPerson')?.addEventListener('change', () => applyFiltersAndRender());

  $('btnApplyFilters')?.addEventListener('click', () => {
    applyFiltersAndRender();
    const popover = $('advancedFilterPopover');
    if (popover) popover.style.display = 'none';
  });

  $('btnResetFilters')?.addEventListener('click', clearAllFilters);
  $('btnClearAllFilters')?.addEventListener('click', clearAllFilters);

  // Sales Persons Modal Events
  $('navSalesPersons')?.addEventListener('click', (e) => {
    e.preventDefault();
    $('salesPersonsModal').style.display = 'flex';
    // Close sidebar on mobile
    $('sidebar').classList.remove('open');
    const overlay = $('sidebarOverlay');
    if (overlay) overlay.style.display = 'none';
  });

  $('salesPersonsModalClose')?.addEventListener('click', () => {
    $('salesPersonsModal').style.display = 'none';
  });

  $('salesPersonsModal')?.addEventListener('click', (e) => {
    if (e.target === $('salesPersonsModal')) {
      $('salesPersonsModal').style.display = 'none';
    }
  });

  function resetSpForm() {
    if ($('spEditId')) $('spEditId').value = '';
    if ($('spName')) $('spName').value = '';
    if ($('spPhone')) $('spPhone').value = '';
    if ($('spEmail')) $('spEmail').value = '';
    if ($('spUsername')) $('spUsername').value = '';
    if ($('spPassword')) {
      $('spPassword').value = '';
      $('spPassword').placeholder = 'Auto-generated if empty';
    }
    if ($('spFormTitle')) $('spFormTitle').textContent = 'Add New Sales Person';
    if ($('spSubmitBtn')) $('spSubmitBtn').textContent = '＋ Add Sales Person & Generate Pass';
    if ($('spPasswordContainer')) $('spPasswordContainer').style.display = 'flex';
    if ($('btnCancelSpEdit')) $('btnCancelSpEdit').style.display = 'none';
  }

  $('btnCancelSpEdit')?.addEventListener('click', resetSpForm);

  $('addSalesPersonForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = $('spEditId') ? $('spEditId').value : '';
    const name = $('spName') ? $('spName').value.trim() : '';
    const phone = $('spPhone') ? $('spPhone').value.trim() : '';
    const email = $('spEmail') ? $('spEmail').value.trim() : '';
    const username = $('spUsername') ? $('spUsername').value.trim() : '';
    const password = $('spPassword') ? $('spPassword').value.trim() : '';

    try {
      if (editId) {
        // EDIT existing sales person
        const res = await fetch(`/api/sales-persons/${editId}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, phone, email, username, password })
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to update sales person');
        }

        showToast('Sales person updated successfully!', 'success');
        resetSpForm();
        await loadSalesPersons();
        loadLeads(currentPage);
      } else {
        // ADD new sales person
        const res = await fetch('/api/sales-persons', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, phone, email, username, password })
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to add sales person');
        }

        showToast('Sales person added successfully!', 'success');
        
        // Display generated credentials box
        const credBox = $('spCredentialsAlert');
        if (credBox && data.salesPerson) {
          $('credSpName').textContent = data.salesPerson.name;
          $('credSpUser').textContent = data.salesPerson.username || 'N/A';
          $('credSpPass').textContent = data.salesPerson.plain_password || 'N/A';
          credBox.style.display = 'block';

          $('btnCopySpCreds').onclick = () => {
            const text = `Login Credentials:\nName: ${data.salesPerson.name}\nLogin ID: ${data.salesPerson.username}\nPassword: ${data.salesPerson.plain_password}\nLogin URL: ${window.location.origin}`;
            navigator.clipboard.writeText(text);
            showToast('Credentials copied to clipboard!', 'success');
          };
        }

        resetSpForm();
        await loadSalesPersons();
        loadLeads(currentPage);
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('salesPersonsList')?.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('.btn-edit-sp');
    if (editBtn) {
      const id = editBtn.dataset.id;
      const sp = allSalesPersons.find(item => String(item.id) === String(id));
      if (sp) {
        if ($('spEditId')) $('spEditId').value = sp.id;
        if ($('spName')) $('spName').value = sp.name || '';
        if ($('spPhone')) $('spPhone').value = sp.phone || '';
        if ($('spEmail')) $('spEmail').value = sp.email || '';
        if ($('spUsername')) $('spUsername').value = sp.username || '';
        if ($('spPassword')) {
          $('spPassword').value = sp.plain_password || '';
          $('spPassword').placeholder = 'Enter new password';
        }
        if ($('spFormTitle')) $('spFormTitle').textContent = `Edit Credentials & Details for ${sp.name}`;
        if ($('spSubmitBtn')) $('spSubmitBtn').textContent = '💾 Save Changes';
        if ($('spPasswordContainer')) $('spPasswordContainer').style.display = 'flex';
        if ($('btnCancelSpEdit')) $('btnCancelSpEdit').style.display = 'inline-flex';
        
        // Scroll form into view inside modal
        $('addSalesPersonForm')?.scrollIntoView({ behavior: 'smooth' });
      }
      return;
    }

    const deleteBtn = e.target.closest('.btn-delete-sp');
    if (deleteBtn) {
      const id = deleteBtn.dataset.id;
      if (!confirm('Are you sure you want to delete this sales person? Assigned leads will become unassigned.')) return;
      try {
        const res = await fetch(`/api/sales-persons/${id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed to delete sales person');
        showToast('Sales person deleted!', 'success');
        await loadSalesPersons();
        loadLeads(currentPage);
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const toggleBtn = e.target.closest('.btn-toggle-sp-status');
    if (toggleBtn) {
      const id = toggleBtn.dataset.id;
      try {
        const res = await fetch(`/api/sales-persons/${id}/toggle-status`, { method: 'PATCH' });
        if (!res.ok) throw new Error('Failed to update status');
        showToast('Sales person status updated!', 'success');
        await loadSalesPersons();
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const resetBtn = e.target.closest('.btn-reset-sp-pass');
    if (resetBtn) {
      const id = resetBtn.dataset.id;
      const newPass = prompt('Enter new password for this sales person (leave blank for random password):');
      if (newPass === null) return; // user cancelled
      try {
        const res = await fetch(`/api/sales-persons/${id}/reset-password`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newPassword: newPass })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to reset password');
        showToast(`New Password: ${data.newPassword}`, 'success');
        alert(`New Password for sales person: ${data.newPassword}`);
        await loadSalesPersons();
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }
  });

  $('btnCloseSaleCompleted')?.addEventListener('click', async () => {
    if (closingLeadId) {
      await updateLeadStatus(closingLeadId, 'closed', null, 'sale_completed');
      closeCloseLeadModal();
    }
  });

  $('btnCloseNoSale')?.addEventListener('click', async () => {
    if (closingLeadId) {
      await updateLeadStatus(closingLeadId, 'closed', null, 'no_sale');
      closeCloseLeadModal();
    }
  });

  $('btnCancelCloseLead')?.addEventListener('click', closeCloseLeadModal);
  $('closeLeadModal')?.addEventListener('click', e => {
    if (e.target === $('closeLeadModal')) closeCloseLeadModal();
  });

  loadLeads(1);
  startAutoSync();
}

async function loadSalesPersons() {
  try {
    const res = await fetch('/api/sales-persons');
    if (!res.ok) throw new Error('Failed to load sales team');
    allSalesPersons = await res.json();
    updateSalesPersonFilterDropdown();
    updateSalesPersonModalList();
  } catch (err) {
    console.error('Error loading sales persons:', err);
  }
}

function updateSalesPersonFilterDropdown() {
  const select = $('filterSalesPerson');
  if (!select) return;
  const currentVal = select.value;
  select.innerHTML = '<option value="">All Sales Persons</option>' +
    '<option value="unassigned">Unassigned Leads</option>' +
    allSalesPersons.map(sp => `<option value="${sp.id}">${escHtml(sp.name)} (${sp.total_leads || 0} leads)</option>`).join('');
  if (allSalesPersons.some(sp => String(sp.id) === currentVal) || currentVal === 'unassigned') {
    select.value = currentVal;
  }
}

function updateSalesPersonModalList() {
  const container = $('salesPersonsList');
  if (!container) return;
  if (allSalesPersons.length === 0) {
    container.innerHTML = '<p style="color: var(--clr-text-3); font-size: 12.5px; font-style: italic; text-align: center; margin: 12px 0;">No sales persons added yet.</p>';
    return;
  }
  container.innerHTML = allSalesPersons.map(sp => `
    <div style="display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; background: rgba(255,255,255,0.02); border: 1px solid var(--glass-border); border-radius: 8px; margin-bottom: 4px;">
      <div style="display: flex; justify-content: space-between; align-items: flex-start;">
        <div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <p style="font-weight: 700; color: var(--clr-text); margin: 0; font-size: 14px;">${escHtml(sp.name)}</p>
            <span style="font-size: 10.5px; padding: 2px 6px; border-radius: 12px; font-weight: 600; background: ${sp.is_active ? 'rgba(34, 197, 94, 0.15)' : 'rgba(239, 68, 68, 0.15)'}; color: ${sp.is_active ? '#4ade80' : '#f87171'}; border: 1px solid ${sp.is_active ? 'rgba(34, 197, 94, 0.3)' : 'rgba(239, 68, 68, 0.3)'};">
              ${sp.is_active ? 'Active' : 'Inactive'}
            </span>
          </div>
          <p style="font-size: 11.5px; color: var(--clr-text-3); margin: 4px 0 0 0;">
            ${sp.phone ? `📞 ${escHtml(sp.phone)}` : ''} ${sp.email ? ` | ✉️ ${escHtml(sp.email)}` : ''}
          </p>
        </div>
        <div style="display: flex; gap: 6px; align-items: center;">
          <button class="btn-edit-sp btn btn-ghost btn-sm" data-id="${sp.id}" title="Edit Sales Person" style="font-size: 11px; padding: 4px 8px;">
            ✏️ Edit
          </button>
          <button class="btn-toggle-sp-status btn btn-ghost btn-sm" data-id="${sp.id}" title="${sp.is_active ? 'Deactivate' : 'Activate'}" style="font-size: 11px; padding: 4px 8px;">
            ${sp.is_active ? '⏸️ Pause' : '▶️ Activate'}
          </button>
          <button class="btn-reset-sp-pass btn btn-ghost btn-sm" data-id="${sp.id}" title="Reset Password" style="font-size: 11px; padding: 4px 8px;">
            🔑 Reset
          </button>
          <button class="btn-delete-sp btn btn-ghost btn-sm" data-id="${sp.id}" title="Delete" style="font-size: 11px; padding: 4px 8px; color: var(--clr-error);">
            🗑️
          </button>
        </div>
      </div>
      <div style="display: flex; justify-content: space-between; align-items: center; padding-top: 6px; border-top: 1px solid rgba(255,255,255,0.04); font-size: 11.5px;">
        <div>
          <span style="color: var(--clr-text-3);">Login ID:</span> <code style="background: rgba(0,0,0,0.3); padding: 1px 5px; border-radius: 4px; color: #67e8f9;">${escHtml(sp.username || 'N/A')}</code>
          <span style="margin-left: 8px; color: var(--clr-text-3);">Pass:</span> <code style="background: rgba(0,0,0,0.3); padding: 1px 5px; border-radius: 4px; color: #f472b6;">${escHtml(sp.plain_password || '******')}</code>
        </div>
        <span style="font-weight: 600; color: #a5b4fc; background: rgba(99, 102, 241, 0.1); padding: 2px 8px; border-radius: 10px; border: 1px solid rgba(99, 102, 241, 0.2);">
          🎯 ${sp.total_leads || 0} Leads assigned
        </span>
      </div>
    </div>
  `).join('');
}

init();

let closingLeadId = null;

function openCloseLeadModal(id) {
  closingLeadId = id;
  const modal = $('closeLeadModal');
  if (modal) modal.style.display = 'flex';
}

function closeCloseLeadModal() {
  closingLeadId = null;
  const modal = $('closeLeadModal');
  if (modal) modal.style.display = 'none';
}

// ── Manual Lead Addition ──────────────────────────────────
function openManualLeadModal() {
  $('manualLeadName').value = '';
  $('manualLeadPhone').value = '';
  $('manualLeadEmail').value = '';
  $('manualLeadSource').value = 'Manual';
  $('manualLeadCampaign').value = 'Manual';
  $('manualLeadMessage').value = '';
  $('manualLeadError').style.display = 'none';
  $('manualLeadModal').style.display = 'flex';
}

function closeManualLeadModal() {
  $('manualLeadModal').style.display = 'none';
}

$('btnManualLead')?.addEventListener('click', openManualLeadModal);
$('manualLeadModalClose')?.addEventListener('click', closeManualLeadModal);
$('manualLeadCancelBtn')?.addEventListener('click', closeManualLeadModal);
$('manualLeadModal')?.addEventListener('click', e => { if (e.target === $('manualLeadModal')) closeManualLeadModal(); });

$('manualLeadForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('manualLeadName').value.trim();
  const phone = $('manualLeadPhone').value.trim();
  const email = $('manualLeadEmail').value.trim();
  const source = $('manualLeadSource').value.trim();
  const campaign = $('manualLeadCampaign').value.trim();
  const message = $('manualLeadMessage').value.trim();
  const errEl = $('manualLeadError');

  errEl.style.display = 'none';

  if (!name) {
    errEl.textContent = 'Lead Name is required.';
    errEl.style.display = 'block';
    return;
  }

  if (!phone && !email) {
    errEl.textContent = 'At least Phone Number or Email is required.';
    errEl.style.display = 'block';
    return;
  }

  const submitBtn = $('manualLeadSubmitBtn');
  submitBtn.disabled = true;
  submitBtn.textContent = 'Saving…';

  try {
    const res = await fetch('/api/leads/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, phone, email, source, campaign, message })
    });
    const data = await res.json();

    if (res.ok) {
      showToast('Lead added successfully!', 'success');
      closeManualLeadModal();
      loadLeads(); // reload dashboard leads
    } else {
      errEl.textContent = data.error || 'Failed to add manual lead.';
      errEl.style.display = 'block';
    }
  } catch (err) {
    errEl.textContent = 'Network error. Could not save manual lead.';
    errEl.style.display = 'block';
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Save Lead';
  }
});

// ── Lead Remark Modal ─────────────────────────────────────
function openRemarkModal(id, name, currentRemark) {
  $('remarkLeadId').value = id;
  $('remarkLeadName').value = name || 'Unknown Lead';
  $('remarkText').value = currentRemark || '';
  $('remarkError').style.display = 'none';
  $('remarkModal').style.display = 'flex';
}

function closeRemarkModal() {
  $('remarkModal').style.display = 'none';
}

$('remarkModalClose')?.addEventListener('click', closeRemarkModal);
$('remarkCancelBtn')?.addEventListener('click', closeRemarkModal);
$('remarkModal')?.addEventListener('click', e => { if (e.target === $('remarkModal')) closeRemarkModal(); });

// Attach event listener specifically for the Edit Remark button inside the main Details Modal
document.addEventListener('click', e => {
  const modalEditBtn = e.target.closest('#btnEditRemarkInModal');
  if (modalEditBtn) {
    const { id, name, remark } = modalEditBtn.dataset;
    openRemarkModal(id, name, remark);
  }
});

$('remarkForm')?.addEventListener('submit', async e => {
  e.preventDefault();
  const id = $('remarkLeadId').value;
  const remark = $('remarkText').value.trim();
  const errEl = $('remarkError');
  const submitBtn = $('remarkSubmitBtn');

  errEl.style.display = 'none';
  submitBtn.disabled = true;
  submitBtn.textContent = 'Saving…';

  try {
    const res = await fetch(`/api/leads/${id}/remark`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ remark })
    });
    const data = await res.json();

    if (res.ok) {
      showToast('Remark updated successfully!', 'success');
      closeRemarkModal();
      loadLeads(currentPage);
      
      // If details modal is open for this lead, reload the details modal to update the remark preview
      if (openLeadId === parseInt(id)) {
        openLeadModal(id);
      }
    } else {
      errEl.textContent = data.error || 'Failed to update remark.';
      errEl.style.display = 'block';
    }
  } catch (err) {
    errEl.textContent = 'Network error. Could not save remark.';
    errEl.style.display = 'block';
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Save Remark';
  }
});

// ── Webhook Integration Modal Logic ───────────────────────
const btnWebhookModal = $('btnOpenWebhookModal');
const modalWebhook = $('webhookModal');
const closeWebhookModal = $('webhookModalClose');

if (btnWebhookModal) {
  btnWebhookModal.addEventListener('click', async () => {
    modalWebhook.style.display = 'flex';
    try {
      const res = await fetch('/api/settings/webhook-info');
      if (!res.ok) return;
      const data = await res.json();
      if ($('dashWebhookUrl')) $('dashWebhookUrl').value = data.webhookUrl || 'N/A';
      if ($('dashWebhookSecret')) $('dashWebhookSecret').value = data.secretKey || 'N/A';
    } catch (err) {
      console.error('Failed to load webhook info:', err);
    }
  });
}

if (closeWebhookModal) {
  closeWebhookModal.addEventListener('click', () => {
    modalWebhook.style.display = 'none';
  });
}

modalWebhook?.addEventListener('click', (e) => {
  if (e.target === modalWebhook) modalWebhook.style.display = 'none';
});

$('btnDashCopyWebhookUrl')?.addEventListener('click', () => {
  const val = $('dashWebhookUrl').value;
  if (val && val !== 'Loading...') {
    navigator.clipboard.writeText(val);
    showToast('Webhook URL copied to clipboard!', 'success');
  }
});

$('btnDashCopyWebhookSecret')?.addEventListener('click', () => {
  const val = $('dashWebhookSecret').value;
  if (val && val !== 'Loading...') {
    navigator.clipboard.writeText(val);
    showToast('Secret key copied to clipboard!', 'success');
  }
});
