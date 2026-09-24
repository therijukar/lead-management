-- ============================================================
-- Lead Management Software – MySQL Schema
-- Run: mysql -u root -p < database/schema.sql
-- ============================================================

CREATE DATABASE IF NOT EXISTS lead_management
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE lead_management;

-- ─── Users (Clients + Admin) ───────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  company_name  VARCHAR(100) NOT NULL DEFAULT '',
  is_admin      TINYINT(1)   NOT NULL DEFAULT 0,
  is_active     TINYINT(1)   NOT NULL DEFAULT 1,
  last_assigned_sp_id INT UNSIGNED DEFAULT NULL,
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- ─── Google Sheet Configurations (per client) ─────────────
CREATE TABLE IF NOT EXISTS sheet_configs (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id         INT UNSIGNED NOT NULL,
  sheet_id        VARCHAR(200) NOT NULL,
  sheet_name      VARCHAR(100) NOT NULL DEFAULT 'Sheet1',
  header_row      INT          NOT NULL DEFAULT 1,
  column_mapping  JSON,
  last_synced_at  TIMESTAMP    NULL,
  is_active       TINYINT(1)   NOT NULL DEFAULT 1,
  created_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_user_sheet_name (user_id, sheet_id, sheet_name)
) ENGINE=InnoDB;

-- ─── Leads ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS leads (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id        INT UNSIGNED NOT NULL,
  sheet_config_id INT UNSIGNED DEFAULT NULL,
  sheet_row_id   VARCHAR(255) NOT NULL,
  name           VARCHAR(255) DEFAULT NULL,
  phone          VARCHAR(50)  DEFAULT NULL,
  email          VARCHAR(255) DEFAULT NULL,
  source         VARCHAR(100) DEFAULT NULL,
  message        TEXT         DEFAULT NULL,
  campaign       VARCHAR(255) DEFAULT NULL,
  raw_data       JSON         DEFAULT NULL,
  status         ENUM('new','open','closed') NOT NULL DEFAULT 'new',
  notes          TEXT         DEFAULT NULL,
  followup_date  DATE         DEFAULT NULL,
  interest_status VARCHAR(50) DEFAULT NULL,
  followup_notified TINYINT(1) NOT NULL DEFAULT 0,
  sales_person_id INT UNSIGNED DEFAULT NULL,
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  closed_at      TIMESTAMP    NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (sheet_config_id) REFERENCES sheet_configs(id) ON DELETE SET NULL,
  FOREIGN KEY (sales_person_id) REFERENCES sales_persons(id) ON DELETE SET NULL,
  UNIQUE KEY uq_sheet_row (user_id, sheet_row_id),
  INDEX idx_user_status   (user_id, status),
  INDEX idx_user_created  (user_id, created_at),
  INDEX idx_user_sales_person (user_id, sales_person_id)
) ENGINE=InnoDB;

-- ─── Sync Logs ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sync_logs (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id        INT UNSIGNED NOT NULL,
  synced_at      TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  new_leads      INT          NOT NULL DEFAULT 0,
  total_rows     INT          NOT NULL DEFAULT 0,
  status         ENUM('success','error') NOT NULL DEFAULT 'success',
  error_message  TEXT         DEFAULT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ─── Push Tokens ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS push_tokens (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id        INT UNSIGNED NOT NULL,
  token          VARCHAR(255) NOT NULL UNIQUE,
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ─── Sales Persons ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sales_persons (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id        INT UNSIGNED NOT NULL,
  name           VARCHAR(100) NOT NULL,
  phone          VARCHAR(50)  DEFAULT NULL,
  email          VARCHAR(100) DEFAULT NULL,
  username       VARCHAR(50)  DEFAULT NULL UNIQUE,
  password_hash  VARCHAR(255) DEFAULT NULL,
  plain_password VARCHAR(255) DEFAULT NULL,
  is_active      TINYINT(1)   NOT NULL DEFAULT 1,
  created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ─── Default Admin User Seed ────────────────────────────────
-- Insert default admin user if not exists (Username: admin, Password: Admin@1234)
INSERT INTO users (username, password_hash, company_name, is_admin)
VALUES ('admin', '$2a$12$cwVklqgdfgAWKHbiW2jOjuCqtHHntYX4aBDLHpReaWTlv5q5qmlsC', 'Administrator', 1)
ON DUPLICATE KEY UPDATE username=username;

