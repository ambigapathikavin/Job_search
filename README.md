# Universal Job Automation — Standalone Website

Zero-dependency local web app (Node.js) that replaces managing referral emails inside Google Sheets.

## Features

- **Send Queue**: Search/filter contacts, inline `Template Profile` & `Resume Type` (`DATA ANALYST`, `DATA SCIENTIST`, `CUSTOM`, or blank fallback), per-row custom PDF upload, live **Preview** modal, **Dry Run / Send**, and batch send respecting caps.
- **Add / Bulk Paste**: Single-contact form + **Google Sheets / Excel copy-paste** (tab/comma auto-detect) and CSV/TSV file upload with live validation and duplicate detection.
- **Resumes (PDF Upload)**: Upload and manage **Data Analyst**, **Data Scientist**, and **Default** PDF resumes stored locally in `uploads/`.
- **RC Settings**: Full settings panel (profile, signature links, `Dry Run`, blocked recipients, daily send budget, per-run caps, retry delay, follow-up days, send window, template mode, and optional Gmail SMTP App Password).
- **Templates**: Built-in editable templates with live preview.
- **Follow-ups & Logs**: Track replied contacts, send due Follow-up 1/2 emails, and inspect every `DRY_RUN`, `SENT`, `SKIPPED`, and `FAILED` event.

## Quick Start

```bash
cd standalone-app
npm start
```

Open **http://localhost:3000** in your browser.

## Enabling Real Gmail Sending

1. Keep **Dry Run = YES** first to test importing contacts, uploading PDFs, and previewing emails.
2. In your Google Account, enable **2-Step Verification** and create an **App Password** for **Mail**.
3. Open **RC Settings → Gmail SMTP** in the website, enter your Gmail address and 16-character App Password, and save. (Credentials are stored locally in `data/db.json`, which is gitignored, and never returned in API responses.)
4. Set **Dry Run = NO** only after verifying your preview, recipient, and PDF attachment.

## Data Storage

- `data/db.json` — Contacts, settings, templates, quota counters, and logs (gitignored).
- `uploads/` — Uploaded resume PDF files (gitignored).
