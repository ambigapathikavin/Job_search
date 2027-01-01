# Referral Studio — Complete Project Documentation

**Repository:** `https://github.com/ambigapathikavin/Job_search` (`main`)  
**Live Cloud URL:** `https://referral-studio.onrender.com`  
**Local Dev URL:** `http://localhost:3001`  
**Stack:** Zero-dependency Node.js (`v24`) · Single-page HTML/CSS/JS PWA · Supabase (PostgreSQL REST) · Render Free · Brevo HTTPS API / Gmail SMTP / Gmail IMAP · Optional Gemini AI  
**Cost:** **$0/month** (no payment card, no UPI autopay)

---

## 1. Project Overview

**Referral Studio** is a standalone, mobile-ready Progressive Web App (PWA) built to replace managing job-referral outreach inside Google Sheets / Apps Script. It provides:

- **No Google Sheets / `.gs` dependency** — 100% standalone Node.js app.
- **Cross-device persistent sync** — backed by **Supabase** (`ap-south-1` Mumbai) with **silent 10-second polling** between laptop and mobile.
- **Installable Mobile App (PWA)** — full-screen app icon on Android & iOS with a native-style bottom tab bar and stacked mobile contact cards.
- **Complete Outreach Automation** — built-in background scheduler with configurable **`HH:MM`** send window (default `10:00–17:00 IST`), per-contact scheduled send time, automatic Follow-up 1 & 2, and automatic **Gmail IMAP reply detection**.
- **Built-in Analytics Dashboard** — zero-dependency SVG charts (conversion funnel, status donut, 14-day trend, breakdowns, reply performance, best send hour, analyst insights).
- **Global Floating Assistant Chatbot** — answers live pipeline/setup/analytics questions locally (**Smart Local**, $0) or via optional **Gemini AI** (`gemini-2.5-flash`).

---

## 2. Repository Structure

```text
standalone-app/
├── server.js                      # HTTP server, REST API, auth, scheduler, chat, CSV/JSON export
├── lib/
│   ├── store.js                   # Persistence, defaults, encryption, timezone, templates, analytics
│   ├── remoteDb.js                # Zero-dependency Supabase PostgREST sync (state + PDF files)
│   ├── brevo.js                   # Brevo HTTPS API client (port 443 — bypasses Render SMTP block)
│   ├── smtp.js                    # Built-in SMTP-over-TLS client (port 465 — local PC)
│   └── imap.js                    # Built-in IMAP-over-TLS client (auto reply detection + bounce filter)
├── public/
│   ├── index.html                 # Full single-page app UI (Dashboard, Pipeline, Import, Resumes, Templates, Settings, Logs, Floating Assistant)
│   ├── login.html                 # Username + Password login screen
│   ├── manifest.json              # PWA Web App Manifest
│   ├── sw.js                      # Service worker (network-only for /api/* and /uploads/*)
│   └── icon.svg                   # Vector app icon
├── .github/
│   └── workflows/
│       └── keep-alive.yml         # Pings /api/health every 14 min during 09:30–17:29 IST
├── supabase_schema.sql            # Creates public.rs_state & public.rs_files + RLS + service_role grants
├── render.yaml                    # Render Free Web Service blueprint (no paid disk)
├── Dockerfile                     # Lightweight node:22-alpine container image
├── package.json                   # Zero external dependencies
├── .gitignore                     # Ignores data/, uploads/, .env, node_modules/
├── README.md                      # Quick start guide
└── PROJECT_DOCUMENTATION.md       # This file
```

> **Note:** Original baseline files in the parent folder (`Universal_Job_Automation_V10_Original.gs`, `UNIVERSAL_JOB_AUTOMATION_PROJECT (2).md`, etc.) are kept completely separate and untouched.

---

## 3. Features by Section

### 3.1 Analytics Dashboard (`Dashboard` / `Stats` on mobile)
- **Executive KPI Strip:** Total Contacts (+ unique companies), Sent Rate %, Reply Rate %, Follow-ups Due, Daily Budget (`used / budget`).
- **Outreach Conversion Funnel:** Total Pipeline → Queued → Emails Sent → Follow-up 1 Sent → Replied.
- **Pipeline Status Mix (SVG Donut Chart):** `Not Sent`, `Sent (No Reply)`, `Replied`, `Failed`.
- **14-Day Activity Trend (SVG Bar Chart):** Daily contacts added (slate) vs emails sent (indigo) with Y-axis labels, horizontal gridlines, and evenly spaced X-axis ticks.
- **Breakdown Charts:** By Contact Type, By Resume Type, and Top 6 Target Companies (% of full pipeline).
- **Response Performance & Best Time to Send:** Average Response Time, Best Send Hour, Reply Rate by Contact Type, Reply Rate by Template Profile.
- **Analyst Insights:** Auto-generated 2×2 grid of live takeaways (top company, queue size, failed sends, due follow-ups, SMTP/Dry Run/Cloud DB status).

### 3.2 Pipeline (Send Queue)
- Segmented filter tabs with live counts: `All`, `Queued`, `Not Sent`, `Sent`, `Failed`, `Replied`.
- Search bar (`/` keyboard shortcut) with browser autofill guard (`readonly onfocus`).
- **Pagination:** 50 contacts per page (`Prev / Page X / Y / Next`).
- **Mobile Contact Cards:** Automatically switches from desktop table to stacked cards on screens `<= 900px`.
- **Multi-Select Bulk Action Bar:** Checkboxes + `Queue`, `Unqueue`, `Set Resume...`, `Set Outcome...`, `Delete`, `Clear`.
- **Inline Controls:** `Template Profile` dropdown, `Resume Type` dropdown (`Default`, `DATA ANALYST`, `DATA SCIENTIST`, `CUSTOM`), `+ Custom PDF` upload per row.
- **Actions per Contact:**
  - **Edit Drawer:** Edit any field + `Outcome Stage` (`Referred`, `Interview`, `Offer`, `Rejected`) + optional `Schedule Send Time` (`datetime-local`).
  - **Preview Drawer:** Fresh sandboxed `<iframe srcdoc>` rendering exact `To`, `Subject`, clickable Resume PDF link, **bold sender name**, clickable `tel:` phone link, clickable `LinkedIn | Portfolio | GitHub` links, and safety/cooldown warnings.
  - **Send / Dry Run:** Enforces duplicate-send lock, blocked recipients, daily budget, and `Allow Manual Send Outside Window`.
  - **Mark Replied / Delete / Delete All.**
- Toolbar utilities: **`+ Add Contact`**, **`Check Replies`** (Gmail IMAP), **`Export CSV`**, **`Delete All`**, **`Run Follow-ups`**, **`Send Queued Batch`**.

### 3.3 Add & Bulk Import
- **Bulk Paste (Sheets / CSV):**
  - Auto-detects tab-separated (Google Sheets/Excel) or comma-separated (CSV) input, plus `.csv`/`.tsv` file upload.
  - 3 formats with live **column-order chips** & dynamic placeholders:
    1. `Simple (7 columns)`: `Company | Role | Contact Name | Type | Email | Job URL | Resume Type`
    2. `Full Sheet (A–S)`: Matches legacy Job Contacts sheet layout
    3. `Contacts only (shared job)`: Shared Company / Role / Job URL / Contact Type in a clean 4-column box
  - Live preview with validation (`Valid`, `Missing company`, `Missing role`, `Invalid email`, `Duplicate`) before importing.
- **Manual Add (1 Contact):** Single-entry form with optional `Schedule Send Time`.

### 3.4 Resumes (PDF Library)
- 3 upload slots saved locally in `uploads/` and persisted to Supabase `public.rs_files`:
  - **Data Analyst Resume** (`DATA ANALYST`)
  - **Data Scientist Resume** (`DATA SCIENTIST`)
  - **Default Resume** (fallback when `Resume Type` is blank and no custom PDF is uploaded)
- Validates `.pdf` extension, `%PDF` magic bytes, and 10 MB max size.
- **Awaited cloud upload:** `POST /api/resumes/upload` awaits Supabase persistence before returning `200 OK`.

### 3.5 Templates (Folder-Based Studio)
- All **9 exact canonical templates** seeded across **3 folders** (auto-migrated if missing):
  - **General (3):** `GENERAL_HIRING_MANAGER_V1`, `GENERAL_FOUNDER_V1`, `GENERAL_EMPLOYEE_V1`
  - **Agriculture (3):** `AGRI_HIRING_MANAGER_V1`, `AGRI_FOUNDER_V1`, `AGRI_EMPLOYEE_V1`
  - **Data Scientist (3):** `DS_HIRING_MANAGER_V1`, `DS_FOUNDER_V1`, `DS_EMPLOYEE_V1`
- **`+ New Folder / Template` drawer** to create custom folders and templates.
- **3 Stage Tabs per template:** `Initial Email`, `Follow-up 1`, `Follow-up 2` (Subject + Body).
- Clickable variable chips: `{{FirstName}}`, `{{Role}}`, `{{Company}}`, `{{JobPosting}}`, `{{ThreadSubject}}`, `{{Signature}}`.
- `AUTO` domain detection matches `Agriculture` (`agri`, `farm`, `crop`, `soil`, `kisan`, `seed`, `dairy`, `fertiliz`, `horticult`), `Data Scientist` (`data scien`, `machine learning`, `ml`, `ai`, `nlp`, `deep learning`), and falls back to `General`.

### 3.6 Settings (6-Tab Workspace)
1. **Sender & Signature** — Name, Email, Phone, LinkedIn, Portfolio, GitHub + **Live Email Signature Preview**.
2. **Email & SMTP** — `Email Provider` (`BREVO` HTTPS port `443` or `SMTP` Gmail port `465`), `Brevo API Key`, `SMTP Host/Port/User/App Password`, and **`Test Connection`** diagnostic button.
3. **Schedule & Window** — Editable **`HH:MM` time pickers** (`Send Window Start Time` `10:00` → `Send Window End Time` `17:00`), `Timezone` dropdown (`Asia/Kolkata` default), `Allow Manual Send Outside Window`, `Scheduler Enabled`, `Scheduler Interval Minutes` (`1, 5, 10, 15, 30`), `Auto Reply Check Enabled`.
4. **Safety & Limits** — `Dry Run`, `Send Initial Emails`, `Daily Gmail Send Budget`, `Max Initial Emails Per Run` (hard cap 3), `Max Follow-ups Per Run` (hard cap 2), `Company Cooldown Days` (default 7), `Blocked Recipient Emails`, `Retry Failed Emails`, `Retry Delay Hours`.
5. **Follow-ups & Templates** — `Send Follow-up 1/2`, `Follow-up 1 Days` (7), `Follow-up 2 Days` (3), `Template Selection Mode` (`AUTO`/`FIXED`), `Default Template Profile`.
6. **App & AI** — Optional `Gemini API Key`, live **Supabase / Local** storage badge, quick **CSV** and **JSON** backup downloads.
- Includes a sticky bottom **Save Bar** (`Unsaved changes` / `All changes saved`, `Reset`, `Save Settings`).

### 3.7 Activity Log & Maintenance
- Filterable audit trail: `All`, `OK`, `SENT`, `DRY_RUN`, `FAILED`, `SKIPPED`.
- Maintenance actions: `Run Scheduler Now`, `Backup JSON`, `Reset Retry Timers`, `Reset Quota Breaker`, `Delete All Contacts` (solid red, visually separated).

### 3.8 Global Floating Assistant Chatbot
- Floating dark circular button in the bottom-right corner on **every page** (desktop & mobile).
- **Smart Local mode ($0, no API key):** Answers live questions about pipeline summary, company lookups, failed sends, resumes, templates, reply insights, limits, and setup.
- **Optional Gemini AI mode:** Uses `gemini-2.5-flash` when `Gemini API Key` is set (grounded with live workspace snapshot; falls back to Smart Local on error).

---

## 4. Database Schema (Supabase)

SQL file: `supabase_schema.sql`

```sql
create table if not exists public.rs_state (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.rs_files (
  stored_name text primary key,
  original_name text not null,
  mime_type text not null default 'application/pdf',
  size_bytes integer not null default 0,
  content_base64 text not null,
  created_at timestamptz not null default now()
);

alter table public.rs_state enable row level security;
alter table public.rs_files enable row level security;

grant usage on schema public to service_role;
grant select, insert, update, delete on public.rs_state, public.rs_files to service_role;
```

- **Supabase Project:** `referral-studio` (`ap-south-1` Mumbai, project ref `odoaslxszbsofdnuqato`).
- **Logs cap:** `db.logs` is trimmed to the latest **200** entries so `rs_state` stays compact.

---

## 5. REST API Reference

| Method | Endpoint | Auth | Purpose |
|---|---|---|---|
| `GET` | `/api/health` | Public | Health check & Render keep-alive |
| `GET` | `/manifest.json`, `/sw.js`, `/icon.svg` | Public | PWA install assets |
| `POST` | `/api/auth/login` | Public (rate-limited: 5 fails / 15 min) | Username + password sign-in |
| `POST` | `/api/auth/logout` | Public | Clears session cookie |
| `GET` | `/api/version` | Protected | Lightweight `updatedAt` version for 10s silent sync |
| `GET` | `/api/bootstrap` | Protected | Full app state snapshot |
| `POST` | `/api/contacts` | Protected | Add single contact (validated + duplicate blocked) |
| `POST` | `/api/contacts/bulk` | Protected | Bulk import contacts with validation |
| `POST` | `/api/contacts/bulk-action` | Protected | Multi-select `QUEUE`, `UNQUEUE`, `SET_RESUME`, `SET_TEMPLATE`, `SET_STAGE`, `DELETE` |
| `PATCH` | `/api/contacts/:id` | Protected | Edit contact (validated + duplicate blocked) |
| `DELETE` | `/api/contacts/:id` | Protected | Delete single contact |
| `DELETE` | `/api/contacts` | Protected | Delete all contacts (optional `?status=...`) |
| `GET` | `/api/contacts/:id/preview` | Protected | Rendered HTML/text email, resume metadata, cooldown & safety warnings |
| `POST` | `/api/contacts/:id/send` | Protected | Send (or Dry Run) single contact (`manual: true` respects override) |
| `POST` | `/api/send/batch` | Protected | Run queued initial batch (hard cap 3) |
| `POST` | `/api/followups/run` | Protected | Run due Follow-up 1 & 2 (hard cap 2) |
| `POST` | `/api/replies/check` | Protected | Manual Gmail IMAP reply detection |
| `GET` | `/api/contacts/export.csv` | Protected | Download RFC-4180 CSV of all contacts |
| `GET` | `/api/backup.json` | Protected | Download full JSON snapshot (secrets masked) |
| `POST` | `/api/resumes/upload` | Protected | Upload PDF (awaited Supabase persistence) |
| `GET` | `/uploads/:storedName` | Protected | Stream PDF from local disk or Supabase |
| `POST` | `/api/settings` | Protected | Save settings (encrypts secret fields via AES-256-GCM) |
| `POST` | `/api/smtp/test` | Protected | Test **Brevo HTTPS API** or **Gmail SMTP** connection |
| `POST` | `/api/templates` | Protected | Create template / new folder |
| `PUT` | `/api/templates/:id` | Protected | Update template (Initial / FU1 / FU2) |
| `DELETE` | `/api/templates/:id` | Protected | Delete template |
| `POST` | `/api/scheduler/run` | Protected | Trigger a scheduler tick manually |
| `POST` | `/api/actions/reset-retries` | Protected | Clear retry timers |
| `POST` | `/api/actions/reset-quota` | Protected | Reset daily counter & circuit breaker |
| `POST` | `/api/chat` | Protected | Floating Assistant Q&A (Smart Local or Gemini AI) |

---

## 6. Environment Variables (Render)

| Variable | Required? | Description |
|---|---|---|
| `HOST` | Yes | `0.0.0.0` |
| `APP_USERNAME` | Optional | Login username (defaults to `admin`) |
| `APP_PASSWORD` | Recommended | Login password (enables auth gate on all routes & PDFs) |
| `SESSION_SECRET` | Recommended | Dedicated random key for HMAC session cookies |
| `ENCRYPTION_KEY` | Optional | Dedicated key for AES-256-GCM secret encryption |
| `SUPABASE_URL` | For cloud sync | Supabase Project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | For cloud sync | Supabase `service_role` key (never commit or share!) |
| `BREVO_API_KEY` | Optional | Overrides `Brevo API Key` saved in Settings |
| `SMTP_APP_PASSWORD` | Optional | Overrides `SMTP App Password` saved in Settings |
| `GEMINI_API_KEY` | Optional | Overrides `Gemini API Key` saved in Settings |

---

## 7. Security Controls

- **Username + Password Authentication:** `scrypt` hashed users (random salt + `timingSafeEqual`) + signed `HttpOnly`, `SameSite=Lax`, `Secure` (HTTPS) session cookies (7-day expiry).
- **Brute-force Rate Limiting:** Max 5 failed login attempts per IP per 15 minutes → HTTP `429`.
- **Encrypted Secrets at Rest:** `SMTP App Password`, `Brevo API Key`, and `Gemini API Key` are encrypted with **AES-256-GCM** (`enc:v1:...`) and never returned by any GET endpoint.
- **Duplicate-Send & Race Safety:** Per-contact `inFlightContactIds` lock + fresh DB reload before every mutation so concurrent manual sends and scheduler ticks never collide or overwrite edits.
- **Supabase RLS:** Enabled on both `rs_state` and `rs_files`; accessible only via `service_role`.
- **Blocked Recipients & Send Guards:** Hard caps (`3` initial / `2` follow-ups per run), daily budget, circuit breaker on quota errors, 7-day company cooldown warning, and `Dry Run` toggle.

---

## 8. Running Locally & Deploying

### Local Development
```bash
cd standalone-app
npm start
# Open http://localhost:3000 (or set PORT=3001)
```

### Deploy on Render Free (`$0/month`, no card)
1. Connected to `https://github.com/ambigapathikavin/Job_search` (`main`).
2. `render.yaml` specifies `plan: free`, `startCommand: node server.js`, `healthCheckPath: /api/health`.
3. Because the service was created via public repo URL, click **Manual Deploy → Deploy latest commit** after pushing updates (or connect the GitHub App in Render Settings for auto-deploy).
4. `.github/workflows/keep-alive.yml` pings `/api/health` every 14 min during `09:30–17:29 IST` to keep the free instance awake during the send window.

### Install on Mobile (PWA)
- **Android (Chrome):** Open `https://referral-studio.onrender.com` → **⋮ → Install app**.
- **iPhone (Safari):** Open `https://referral-studio.onrender.com` → **Share → Add to Home Screen**.

---

## 9. Email Delivery Note (Important for Render Free)

- **Render Free blocks outbound SMTP ports `25`, `465`, and `587`.** Confirmed via `POST /api/smtp/test`:
  `connect ETIMEDOUT 192.179.26.109:465 | connect ENETUNREACH ...:465`.
- **Solution (built in):** Use **Brevo HTTPS API** (port **`443`**, 300 emails/day free, no card):
  1. Create a free account at `https://app.brevo.com`.
  2. Verify your sender Gmail address under **Senders**.
  3. Generate an API key (`xkeysib-...`) under **SMTP & API → API Keys**.
  4. In **Referral Studio → Settings → Email & SMTP**, select **`Brevo HTTPS API`**, paste the key, click **`Test Connection`**, and click **`Save Settings`**.
- **Local PC (`http://localhost:3001`):** Direct Gmail SMTP (`smtp.gmail.com:465`) works without port restrictions.

---

## 10. Current Status & Pending User Action

- ✅ App code, UI/UX polish, Analytics Dashboard, 9 exact templates + folders, floating Assistant chatbot, CSV export, JSON backup, bulk actions, outcome stages, mobile cards, PWA manifest, and Supabase persistence are **all complete and live** on Render.
- ✅ `Storage mode: supabase` verified live with zero errors.
- ⏳ **Pending to send real emails from Render:** Complete free Brevo signup/login, verify your sender email in Brevo, paste the `xkeysib-...` API key in **Settings → Email & SMTP**, and click **`Test Connection`**.
- ⏳ **Optional security improvement:** Add a random `SESSION_SECRET` env var in Render Environment Settings.
