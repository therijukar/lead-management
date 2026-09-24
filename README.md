# LeadFlow – Lead Management Software

A multi-client lead management panel that pulls leads from **Google Sheets** and lets your clients manage, track, and close leads from a beautiful dashboard.

---

## Features

- 🔐 **Multi-client login** – each client has their own panel with isolated leads
- 📊 **Google Sheets integration** – connect any Google Sheet as a lead source
- 🔄 **Auto-sync** – new leads appear automatically every 60 seconds
- 🟢 **Lead status tracking** – New → Open → Closed with visual badges
- 🔍 **Search & filter** – by status, name, phone, email
- 📝 **Notes** – add internal notes to each lead
- 👑 **Admin panel** – manage all clients and their sheets from one place

---

## Prerequisites

- **Node.js** v16 or later
- **MySQL** v5.7 or later (or MariaDB)
- (Optional) Google Cloud service account for private sheet access

---

## Quick Start

### 1. Install Dependencies

```bash
cd "Lead Management Software"
npm install
```

### 2. Set Up MySQL Database

Make sure MySQL is running, then run:

```bash
mysql -u root -p < database/schema.sql
```

This creates the `lead_management` database and all tables.

### 3. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` and fill in:

```env
PORT=3000
SESSION_SECRET=your_long_random_secret_here

DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_mysql_password
DB_NAME=lead_management

# Optional: path to Google Cloud service account JSON
GOOGLE_SERVICE_ACCOUNT_KEY_PATH=./credentials.json

ADMIN_USERNAME=admin
ADMIN_PASSWORD=Admin@1234
```

### 4. Start the Server

```bash
npm run dev      # development (auto-restart)
# OR
npm start        # production
```

Open: **http://localhost:3000**

---

## Google Sheets Setup

### Option A: Service Account (Recommended – Private Sheets)

1. Go to [Google Cloud Console](https://console.cloud.google.com)
2. Create a new project (or select existing)
3. Enable **Google Sheets API**
4. Go to **IAM & Admin → Service Accounts** → Create a service account
5. Download the JSON key file
6. Rename it to `credentials.json` and place it in the project root
7. The service account email will be shown in Settings → copy it
8. Share your Google Sheet with that email (give Viewer access)

### Option B: Public Sheet (No Setup)

1. Open your Google Sheet
2. Go to **File → Share → Publish to web**
3. Select "Entire Document" and "Comma-separated values (.csv)"
4. Click "Publish"
5. Your sheet is now publicly readable — paste the URL in Settings

---

## Connecting a Client's Google Sheet

1. Log in as the client
2. Go to **Settings**
3. Paste the Google Sheet URL
4. Enter the tab name (default: `Sheet1`)
5. Click **Test Connection** to verify
6. Map columns (Name, Phone, Email, etc.) — or leave auto-detect on
7. Click **Save Configuration**
8. Leads will start appearing on the Dashboard

---

## Admin Panel

Log in with the admin credentials from `.env`:

- **URL:** http://localhost:3000/admin.html
- **Username:** `admin` (or whatever you set in `.env`)
- **Password:** `Admin@1234` (change this!)

From the admin panel you can:
- Create new client accounts
- Reset client passwords
- View total leads per client
- Force-sync a client's sheet
- Activate/deactivate accounts

---

## Lead Statuses

| Status   | Meaning                           | Color  |
|----------|-----------------------------------|--------|
| 🟢 New   | Just imported from sheet          | Green  |
| 🔵 Open  | Agent is working on it            | Blue   |
| ✅ Closed | Lead has been handled/converted  | Gray   |

---

## Tech Stack

| Component    | Technology                   |
|---|---|
| Backend      | Node.js + Express.js         |
| Database     | MySQL                        |
| Google Sheets| Google Sheets API v4 / CSV   |
| Auth         | Session-based (express-session + bcryptjs) |
| Frontend     | HTML5 + Vanilla CSS + Vanilla JS |

---

## Project Structure

```
Lead Management Software/
├── server.js              # Express entry point
├── package.json
├── .env                   # Your configuration
├── credentials.json       # Google service account key (not committed)
├── database/
│   ├── schema.sql         # Run this to set up MySQL
│   └── db.js              # MySQL connection pool
├── middleware/
│   └── auth.js            # Session auth middleware
├── routes/
│   ├── auth.js            # Login/logout
│   ├── leads.js           # Lead management
│   ├── settings.js        # Sheet configuration
│   └── admin.js           # Admin functions
├── services/
│   ├── googleSheets.js    # Sheet reading (API + CSV fallback)
│   └── leadSync.js        # Sync logic
└── public/
    ├── index.html         # Login page
    ├── dashboard.html     # Lead panel
    ├── settings.html      # Sheet setup
    ├── admin.html         # Admin panel
    ├── css/               # Stylesheets
    └── js/                # Frontend JavaScript
```

---

## Security Notes

- Change `SESSION_SECRET` and `ADMIN_PASSWORD` in `.env` before deploying
- Never commit `credentials.json` or `.env` to git
- Add these to `.gitignore`:
  ```
  .env
  credentials.json
  node_modules/
  ```

---

## Support

Built with LeadFlow. Contact your administrator for access or issues.
