'use strict';
require('dotenv').config();

const express  = require('express');
const session  = require('express-session');
const bcrypt   = require('bcryptjs');
const path     = require('path');
const { pool, query } = require('./database/db');
const { syncAllUsers } = require('./services/leadSync');
const { startQueueWorker } = require('./services/queueProcessor');

// ─── Routes ────────────────────────────────────────────────
const authRoutes     = require('./routes/auth');
const leadsRoutes    = require('./routes/leads');
const settingsRoutes = require('./routes/settings');
const adminRoutes    = require('./routes/admin');
const salesPersonsRoutes = require('./routes/salesPersons');
const webhookRoutes  = require('./routes/webhooks');

const helmet      = require('helmet');
const compression = require('compression');
const cors        = require('cors');

const app  = express();
const PORT = parseInt(process.env.PORT || '3000');

// Enable CORS for native mobile app WebView & cross-origin requests
app.use(cors({
  origin: true,
  credentials: true
}));

// Trust reverse proxy (Nginx SSL)
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Enable Gzip/Deflate compression for fast loading
app.use(compression());

// Security Headers (compatible with external assets/fonts/Google APIs)
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));

// ─── Middleware ─────────────────────────────────────────────
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));
app.use(session({
  secret:            process.env.SESSION_SECRET || 'lead_mgmt_fallback_secret_prod',
  resave:            false,
  saveUninitialized: false,
  cookie: {
    maxAge:   7 * 24 * 60 * 60 * 1000, // 7 days
    httpOnly: true,
    sameSite: 'lax',
    secure:   'auto',
  },
}));

// ─── Page Authorization & Static Files ───────────────────────
app.use((req, res, next) => {
  const p = req.path.toLowerCase();
  
  // Protect authenticated pages
  if (p === '/admin.html' || p === '/settings.html' || p === '/dashboard.html') {
    if (!req.session || !req.session.userId) {
      return res.redirect('/');
    }
    if (p === '/admin.html' && !req.session.isAdmin) {
      return res.redirect('/dashboard.html');
    }
    if (p === '/settings.html' && !req.session.isAdmin) {
      return res.redirect('/dashboard.html');
    }
  }
  
  // Redirect logged-in users away from the login page
  if (p === '/index.html') {
    if (req.session && req.session.userId) {
      return res.redirect(req.session.isAdmin ? '/admin.html' : '/dashboard.html');
    }
  }
  next();
});

app.use(express.static(path.join(__dirname, 'public')));

// ─── API Routes ─────────────────────────────────────────────
app.use('/api/auth',          authRoutes);
app.use('/api/leads',         leadsRoutes);
app.use('/api/settings',      settingsRoutes);
app.use('/api/admin',         adminRoutes);
app.use('/api/sales-persons', salesPersonsRoutes);
app.use('/api/webhooks',      webhookRoutes);

// ─── Root redirect ──────────────────────────────────────────
app.get('/', (req, res) => {
  if (req.session && req.session.userId) {
    return res.redirect(req.session.isAdmin ? '/admin.html' : '/dashboard.html');
  }
  return res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── 404 ────────────────────────────────────────────────────
app.use((req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Route not found.' });
  }
  res.redirect('/');
});



async function startScheduler() {
  const intervalSeconds = parseInt(process.env.SYNC_INTERVAL_SECONDS || '60');
  console.log(`🔄  Lead sync scheduler: every ${intervalSeconds}s`);
  setInterval(syncAllUsers, intervalSeconds * 1000);
}

async function start() {
  // Test DB connection
  try {
    await pool.execute('SELECT 1');
    console.log('✅  MySQL connected');

    // Auto-migrate schema (add logo_url column to users table if not exists)
    try {
      const columns = await query("SHOW COLUMNS FROM users LIKE 'logo_url'");
      if (columns.length === 0) {
        await query("ALTER TABLE users ADD COLUMN logo_url LONGTEXT DEFAULT NULL");
        console.log("⚙️  Database schema updated: Added logo_url column to users table.");
      }

      // Add WhatsApp columns
      const waCols = await query("SHOW COLUMNS FROM users LIKE 'whatsapp_numbers'");
      if (waCols.length === 0) {
        await query("ALTER TABLE users ADD COLUMN whatsapp_numbers VARCHAR(500) DEFAULT NULL");
        await query("ALTER TABLE users ADD COLUMN reminder_interval_hours INT DEFAULT 0"); // Default 0 (disabled) until configured
        await query("ALTER TABLE users ADD COLUMN reminder_quiet_start INT DEFAULT 22");
        await query("ALTER TABLE users ADD COLUMN reminder_quiet_end INT DEFAULT 8");
        await query("ALTER TABLE users ADD COLUMN last_reminded_at TIMESTAMP NULL DEFAULT NULL");
        console.log("⚙️  Database schema updated: Added WhatsApp notification and reminder columns to users table.");
      }

      // Add allow_manual column to users
      const manualCol = await query("SHOW COLUMNS FROM users LIKE 'allow_manual'");
      if (manualCol.length === 0) {
        await query("ALTER TABLE users ADD COLUMN allow_manual TINYINT(1) NOT NULL DEFAULT 0");
        console.log("⚙️  Database schema updated: Added allow_manual column to users table.");
      }

      // Add whatsapp_notified to leads table
      const leadCols = await query("SHOW COLUMNS FROM leads LIKE 'whatsapp_notified'");
      if (leadCols.length === 0) {
        await query("ALTER TABLE leads ADD COLUMN whatsapp_notified TINYINT(1) NOT NULL DEFAULT 0");
        // Mark all existing leads as notified so historical data doesn't trigger alerts
        await query("UPDATE leads SET whatsapp_notified = 1");
        console.log("⚙️  Database schema updated: Added whatsapp_notified column to leads table and marked existing leads.");
      }

      // Add remarks column to leads table
      const remarksCol = await query("SHOW COLUMNS FROM leads LIKE 'remarks'");
      if (remarksCol.length === 0) {
        await query("ALTER TABLE leads ADD COLUMN remarks TEXT DEFAULT NULL");
        console.log("⚙️  Database schema updated: Added remarks column to leads table.");
      }

      const followupCols = await query("SHOW COLUMNS FROM leads LIKE 'followup_date'");
      if (followupCols.length === 0) {
        await query("ALTER TABLE leads ADD COLUMN followup_date DATE DEFAULT NULL");
        await query("ALTER TABLE leads ADD COLUMN interest_status VARCHAR(50) DEFAULT NULL");
        await query("ALTER TABLE leads ADD COLUMN followup_notified TINYINT(1) NOT NULL DEFAULT 0");
        console.log("⚙️  Database schema updated: Added follow-up columns to leads table.");
      }

      const closureCol = await query("SHOW COLUMNS FROM leads LIKE 'closure_status'");
      if (closureCol.length === 0) {
        await query("ALTER TABLE leads ADD COLUMN closure_status VARCHAR(50) DEFAULT NULL");
        console.log("⚙️  Database schema updated: Added closure_status column to leads table.");
      }

      // Create notification_queue table if not exists
      await query(`
        CREATE TABLE IF NOT EXISTS notification_queue (
          id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          user_id INT UNSIGNED NOT NULL,
          lead_id INT UNSIGNED DEFAULT NULL,
          notification_type ENUM('new_lead', 'reminder') NOT NULL,
          phone_numbers VARCHAR(500) NOT NULL,
          variables_values VARCHAR(255) DEFAULT NULL,
          status ENUM('pending', 'sent', 'failed') NOT NULL DEFAULT 'pending',
          error_message TEXT DEFAULT NULL,
          attempts INT UNSIGNED NOT NULL DEFAULT 0,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          sent_at TIMESTAMP NULL DEFAULT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
        ) ENGINE=InnoDB
      `);
      console.log("⚙️  Database schema updated: Checked/created notification_queue table.");

      // Create whatsapp_templates table
      await query(`
        CREATE TABLE IF NOT EXISTS whatsapp_templates (
          id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          template_name VARCHAR(100) NOT NULL UNIQUE,
          message_id VARCHAR(100) NOT NULL,
          description VARCHAR(255) DEFAULT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB
      `);
      console.log("⚙️  Database schema updated: Checked/created whatsapp_templates table.");

      // Create user_templates table
      await query(`
        CREATE TABLE IF NOT EXISTS user_templates (
          user_id INT UNSIGNED NOT NULL,
          template_id INT UNSIGNED NOT NULL,
          PRIMARY KEY (user_id, template_id),
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (template_id) REFERENCES whatsapp_templates(id) ON DELETE CASCADE
        ) ENGINE=InnoDB
      `);
      console.log("⚙️  Database schema updated: Checked/created user_templates table.");

      // Create campaign_templates table
      await query(`
        CREATE TABLE IF NOT EXISTS campaign_templates (
          id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          user_id INT UNSIGNED NOT NULL,
          campaign_name VARCHAR(255) NOT NULL,
          template_id INT UNSIGNED NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          FOREIGN KEY (template_id) REFERENCES whatsapp_templates(id) ON DELETE CASCADE,
          UNIQUE KEY uq_user_campaign_template (user_id, campaign_name)
        ) ENGINE=InnoDB
      `);
      console.log("⚙️  Database schema updated: Checked/created campaign_templates table.");

      // Alter notification_queue table to support dynamic templates
      const msgIdCol = await query("SHOW COLUMNS FROM notification_queue LIKE 'message_id'");
      if (msgIdCol.length === 0) {
        await query("ALTER TABLE notification_queue ADD COLUMN message_id VARCHAR(50) DEFAULT NULL AFTER lead_id");
        console.log("⚙️  Database schema updated: Added message_id column to notification_queue.");
      }

      // Modify notification_type to support lead_auto_response
      await query("ALTER TABLE notification_queue MODIFY COLUMN notification_type VARCHAR(50) NOT NULL");

      // Widen sheet_id column in sheet_configs to support full URLs and published CSV URLs
      await query("ALTER TABLE sheet_configs MODIFY COLUMN sheet_id VARCHAR(500) NOT NULL");

      // Create push_tokens table if not exists
      await query(`
        CREATE TABLE IF NOT EXISTS push_tokens (
          id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          user_id INT UNSIGNED NOT NULL,
          token VARCHAR(255) NOT NULL UNIQUE,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        ) ENGINE=InnoDB
      `);
      console.log("⚙️  Database schema updated: Checked/created push_tokens table.");

      // Create sales_persons table if not exists
      await query(`
        CREATE TABLE IF NOT EXISTS sales_persons (
          id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
          user_id INT UNSIGNED NOT NULL,
          name VARCHAR(100) NOT NULL,
          phone VARCHAR(50) DEFAULT NULL,
          email VARCHAR(100) DEFAULT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        ) ENGINE=InnoDB
      `);
      console.log("⚙️  Database schema updated: Checked/created sales_persons table.");

      // Add auth and status columns to sales_persons table if not exists
      const spUserCol = await query("SHOW COLUMNS FROM sales_persons LIKE 'username'");
      if (spUserCol.length === 0) {
        await query("ALTER TABLE sales_persons ADD COLUMN username VARCHAR(50) DEFAULT NULL");
        await query("ALTER TABLE sales_persons ADD COLUMN password_hash VARCHAR(255) DEFAULT NULL");
        await query("ALTER TABLE sales_persons ADD COLUMN plain_password VARCHAR(255) DEFAULT NULL");
        await query("ALTER TABLE sales_persons ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1");
        await query("ALTER TABLE sales_persons ADD UNIQUE KEY uq_sp_username (username)");
        console.log("⚙️  Database schema updated: Added username, password, and status columns to sales_persons table.");
      }

      // Add last_assigned_sp_id column to users table if not exists
      const lastSpCol = await query("SHOW COLUMNS FROM users LIKE 'last_assigned_sp_id'");
      if (lastSpCol.length === 0) {
        await query("ALTER TABLE users ADD COLUMN last_assigned_sp_id INT UNSIGNED DEFAULT NULL");
        console.log("⚙️  Database schema updated: Added last_assigned_sp_id column to users table.");
      }

      // Add last_reminded_at column to sales_persons table if not exists
      const spRemindCol = await query("SHOW COLUMNS FROM sales_persons LIKE 'last_reminded_at'");
      if (spRemindCol.length === 0) {
        await query("ALTER TABLE sales_persons ADD COLUMN last_reminded_at DATETIME DEFAULT NULL");
        console.log("⚙️  Database schema updated: Added last_reminded_at column to sales_persons table.");
      }

      // Ensure leads status column accepts custom status strings (VARCHAR(100))
      const statusCol = await query("SHOW COLUMNS FROM leads LIKE 'status'");
      if (statusCol.length > 0 && statusCol[0].Type.toLowerCase().startsWith('enum')) {
        await query("ALTER TABLE leads MODIFY COLUMN status VARCHAR(100) NOT NULL DEFAULT 'new'");
        console.log("⚙️  Database schema updated: Modified status column in leads table to VARCHAR(100).");
      }
      // Clean up legacy non-standard status strings in leads table
      await query("UPDATE leads SET status = 'new' WHERE LOWER(status) IN ('new lead', 'new_lead', 'unread')");
      await query("UPDATE leads SET status = 'open' WHERE LOWER(status) IN ('handed off / requires follow-up', 'handed_off', 'in_progress', 'requires_followup', 'open_lead')");
      await query("UPDATE leads SET status = 'closed' WHERE LOWER(status) IN ('closed_lead', 'completed', 'done', 'won', 'lost')");

      // Add sales_person_id to leads table if not exists
      const spCol = await query("SHOW COLUMNS FROM leads LIKE 'sales_person_id'");
      if (spCol.length === 0) {
        await query("ALTER TABLE leads ADD COLUMN sales_person_id INT UNSIGNED DEFAULT NULL");
        await query("ALTER TABLE leads ADD CONSTRAINT fk_leads_sales_person FOREIGN KEY (sales_person_id) REFERENCES sales_persons(id) ON DELETE SET NULL");
        console.log("⚙️  Database schema updated: Added sales_person_id column to leads table.");
      }

      // Add sheet_config_id to leads table if not exists
      const scCol = await query("SHOW COLUMNS FROM leads LIKE 'sheet_config_id'");
      if (scCol.length === 0) {
        await query("ALTER TABLE leads ADD COLUMN sheet_config_id INT UNSIGNED DEFAULT NULL");
        await query("ALTER TABLE leads ADD CONSTRAINT fk_leads_sheet_config FOREIGN KEY (sheet_config_id) REFERENCES sheet_configs(id) ON DELETE SET NULL");
        console.log("⚙️  Database schema updated: Added sheet_config_id column to leads table.");
      }

      // Re-index sheet_configs unique key constraint
      try {
        const newUqKeys = await query("SHOW INDEX FROM sheet_configs WHERE Key_name = 'uq_user_sheet_name'");
        if (newUqKeys.length === 0) {
          await query("ALTER TABLE sheet_configs ADD UNIQUE KEY uq_user_sheet_name (user_id, sheet_id, sheet_name)");
          console.log("⚙️  Database schema updated: Created uq_user_sheet_name unique constraint.");
        }
        const uqKeys = await query("SHOW INDEX FROM sheet_configs WHERE Key_name = 'uq_user_sheet'");
        if (uqKeys.length > 0) {
          await query("ALTER TABLE sheet_configs DROP KEY uq_user_sheet");
          console.log("⚙️  Database schema updated: Dropped uq_user_sheet unique constraint.");
        }
      } catch (idxErr) {
        console.error("⚠️  Database migration for sheet_configs unique index failed:", idxErr.message);
      }
    } catch (migErr) {
      console.error("❌  Database migration failed:", migErr);
    }
  } catch (err) {
    console.error('❌  MySQL connection failed:', err.message);
    console.error('    Make sure MySQL is running and your .env credentials are correct.');
    process.exit(1);
  }

  await startScheduler();
  startQueueWorker();

  app.listen(PORT, () => {
    console.log(`\n🚀  Lead Management Software`);
    console.log(`    Local:   http://localhost:${PORT}`);
    console.log(`    Admin:   http://localhost:${PORT}/admin.html\n`);
  });
}

start();
