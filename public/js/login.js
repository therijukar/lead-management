'use strict';

// ── Helpers ─────────────────────────────────────────────
const $ = id => document.getElementById(id);

function showToast(msg, type = 'info') {
  const container = $('toastContainer');
  if (!container) return;
  const icons = {
    success: '✅',
    error:   '❌',
    info:    'ℹ️',
  };
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<span>${icons[type] || ''}</span><span>${msg}</span>`;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.add('hiding');
    setTimeout(() => toast.remove(), 220);
  }, 3500);
}

// ── Password Toggle ──────────────────────────────────────
$('togglePassword')?.addEventListener('click', () => {
  const input = $('password');
  input.type = input.type === 'password' ? 'text' : 'password';
});

// ── Login Form ───────────────────────────────────────────
$('loginForm')?.addEventListener('submit', async e => {
  e.preventDefault();

  const btn      = $('loginBtn');
  const errEl    = $('loginError');
  const username = $('username').value.trim();
  const password = $('password').value;

  // Hide previous error
  errEl.style.display = 'none';

  if (!username || !password) {
    errEl.textContent = 'Please enter your username and password.';
    errEl.style.display = 'block';
    return;
  }

  // Show loading state
  btn.querySelector('.btn-text').style.display    = 'none';
  btn.querySelector('.btn-spinner').style.display = 'flex';
  btn.disabled = true;

  try {
    const res  = await fetch('/api/auth/login', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ username, password }),
    });
    const data = await res.json();

    if (res.ok && data.success) {
      window.location.href = data.redirectTo;
    } else {
      errEl.textContent    = data.error || 'Login failed. Please try again.';
      errEl.style.display  = 'block';
      btn.querySelector('.btn-text').style.display    = 'inline';
      btn.querySelector('.btn-spinner').style.display = 'none';
      btn.disabled = false;
    }
  } catch {
    errEl.textContent   = 'Network error. Please check your connection.';
    errEl.style.display = 'block';
    btn.querySelector('.btn-text').style.display    = 'inline';
    btn.querySelector('.btn-spinner').style.display = 'none';
    btn.disabled = false;
  }
});

// ── Auto-focus username ──────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
  $('username')?.focus();
  checkSession();
});

async function checkSession() {
  try {
    const res = await fetch('/api/auth/me');
    if (res.ok) {
      const user = await res.json();
      window.location.href = user.isAdmin ? '/admin.html' : '/dashboard.html';
    }
  } catch {}
}
