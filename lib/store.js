const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const remoteDb = require("./remoteDb");

const ROOT_DIR = path.join(__dirname, "..");
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT_DIR, "data");
const UPLOADS_DIR = process.env.UPLOADS_DIR ? path.resolve(process.env.UPLOADS_DIR) : path.join(ROOT_DIR, "uploads");
const DB_PATH = path.join(DATA_DIR, "db.json");

const CONTACT_TYPES = [
  "Founder / Co-founder",
  "Hiring Manager",
  "Current Employee"
];

const RESUME_TYPES = [
  "DATA ANALYST",
  "DATA SCIENTIST",
  "CUSTOM"
];

const DEFAULT_SETTINGS = [
  { key: "My Name", value: "Your Name", description: "Sender name used in outgoing emails" },
  { key: "My Email", value: "", description: "Sender Gmail address" },
  { key: "Phone", value: "", description: "Phone number in email signature" },
  { key: "LinkedIn URL", value: "", description: "LinkedIn profile URL" },
  { key: "Portfolio URL", value: "", description: "Portfolio URL" },
  { key: "GitHub URL", value: "", description: "GitHub URL" },
  { key: "SMTP Host", value: "smtp.gmail.com", description: "SMTP host for sending emails (default: smtp.gmail.com)" },
  { key: "SMTP Port", value: "465", description: "SMTP TLS port (default: 465)" },
  { key: "SMTP User", value: "", description: "Gmail address used to authenticate SMTP" },
  { key: "SMTP App Password", value: "", description: "16-character Google App Password (stored locally, never returned in UI)", secret: true },
  { key: "Dry Run", value: "YES", description: "YES = validate & log without sending; NO = send real Gmail messages" },
  { key: "Send Initial Emails", value: "YES", description: "YES = initial emails can be sent" },
  { key: "Send Follow-up 1", value: "YES", description: "YES = Follow-up 1 can be sent" },
  { key: "Send Follow-up 2", value: "YES", description: "YES = Follow-up 2 can be sent" },
  { key: "Follow-up 1 Days", value: "7", description: "Days after initial email before Follow-up 1 is due" },
  { key: "Follow-up 2 Days", value: "3", description: "Days after Follow-up 1 before Follow-up 2 is due" },
  { key: "Blocked Recipient Emails", value: "", description: "Comma-separated emails that must NEVER receive automated emails" },
  { key: "Retry Failed Emails", value: "YES", description: "YES = allow retrying FAILED emails after Retry Delay Hours" },
  { key: "Retry Delay Hours", value: "4", description: "Minimum hours between retries of a FAILED email" },
  { key: "Max Initial Emails Per Run", value: "3", description: "Safety cap per batch run (hard cap: 3)" },
  { key: "Max Follow-ups Per Run", value: "2", description: "Safety cap per follow-up run (hard cap: 2)" },
  { key: "Daily Gmail Send Budget", value: "8", description: "Maximum automated sends per calendar day" },
  { key: "Send Window Enabled", value: "YES", description: "YES = allow sending only between Start Hour and End Hour" },
  { key: "Send Window Start Hour", value: "10", description: "24h start hour (inclusive), default 10 = 10:00 AM" },
  { key: "Send Window End Hour", value: "17", description: "24h end hour (exclusive), default 17 = 5:00 PM" },
  { key: "Scheduler Enabled", value: "NO", description: "YES = automatically send queued & due follow-up emails on schedule" },
  { key: "Scheduler Interval Minutes", value: "15", description: "How often the background scheduler checks for due emails (1, 5, 10, 15, 30)" },
  { key: "Template Selection Mode", value: "AUTO", description: "AUTO = detect profile from role/company; FIXED = use Default Template Profile" },
  { key: "Default Template Profile", value: "General", description: "Fallback template profile" }
];

const DEFAULT_TEMPLATES = [
  {
    id: "GENERAL_HIRING_MANAGER_V1",
    profile: "General",
    contactType: "Hiring Manager",
    active: "YES",
    priority: 1,
    subject: "Application / Referral Inquiry for {{Role}} at {{Company}}",
    initialBody: "Hi {{FirstName}},\n\nI noticed the {{Role}} opportunity at {{Company}} and wanted to reach out directly. My background fits well with the responsibilities of the role, and I have attached my resume for your review.\n\n{{JobPosting}}\n\nWould you be open to a brief conversation or pointing me to the right person on the team?\n\n{{Signature}}",
    followUp1Subject: "Re: {{ThreadSubject}}",
    followUp1Body: "Hi {{FirstName}},\n\nFollowing up briefly on my earlier note regarding the {{Role}} role at {{Company}}. I remain very interested and would appreciate any guidance on next steps.\n\n{{Signature}}",
    followUp2Subject: "Re: {{ThreadSubject}}",
    followUp2Body: "Hi {{FirstName}},\n\nWanted to send one last quick follow-up about the {{Role}} position at {{Company}}. Thanks again for your time and consideration.\n\n{{Signature}}"
  },
  {
    id: "GENERAL_FOUNDER_V1",
    profile: "General",
    contactType: "Founder / Co-founder",
    active: "YES",
    priority: 1,
    subject: "Interested in contributing as {{Role}} at {{Company}}",
    initialBody: "Hi {{FirstName}},\n\nI have been following {{Company}} and saw the {{Role}} opening. I would love the chance to contribute and have attached my resume.\n\n{{JobPosting}}\n\nIf it makes sense, I would appreciate a quick chat or an intro to the hiring lead.\n\n{{Signature}}",
    followUp1Subject: "Re: {{ThreadSubject}}",
    followUp1Body: "Hi {{FirstName}},\n\nChecking back in on my note about the {{Role}} role at {{Company}}. Happy to share relevant projects or work samples if helpful.\n\n{{Signature}}",
    followUp2Subject: "Re: {{ThreadSubject}}",
    followUp2Body: "Hi {{FirstName}},\n\nLast quick note from me on the {{Role}} opening at {{Company}}. Wishing you and the team continued momentum.\n\n{{Signature}}"
  },
  {
    id: "GENERAL_EMPLOYEE_V1",
    profile: "General",
    contactType: "Current Employee",
    active: "YES",
    priority: 1,
    subject: "Quick referral question — {{Role}} at {{Company}}",
    initialBody: "Hi {{FirstName}},\n\nHope you are doing well! I came across the {{Role}} role at {{Company}} and thought I would reach out to ask about your experience on the team.\n\n{{JobPosting}}\n\nI have attached my resume — if you feel my profile is a fit, would you be open to sharing a referral or quick advice?\n\n{{Signature}}",
    followUp1Subject: "Re: {{ThreadSubject}}",
    followUp1Body: "Hi {{FirstName}},\n\nJust bumping my note about the {{Role}} opening at {{Company}} in case it got buried. No worries if you are busy!\n\n{{Signature}}",
    followUp2Subject: "Re: {{ThreadSubject}}",
    followUp2Body: "Hi {{FirstName}},\n\nSending one final quick follow-up regarding the {{Role}} role at {{Company}}. Thanks for your time!\n\n{{Signature}}"
  },
  {
    id: "DS_HIRING_MANAGER_V1",
    profile: "Data Science",
    contactType: "Hiring Manager",
    active: "YES",
    priority: 2,
    subject: "{{Role}} at {{Company}} — ML / Analytics Background",
    initialBody: "Hi {{FirstName}},\n\nI am reaching out regarding the {{Role}} opportunity at {{Company}}. I focus on applied data science, analytics, and turning messy datasets into clear business decisions. I have attached my tailored resume for review.\n\n{{JobPosting}}\n\nI would be glad to share relevant project work or connect briefly.\n\n{{Signature}}",
    followUp1Subject: "Re: {{ThreadSubject}}",
    followUp1Body: "Hi {{FirstName}},\n\nFollowing up briefly on the {{Role}} role at {{Company}}. Happy to walk through a relevant project or notebook if useful.\n\n{{Signature}}",
    followUp2Subject: "Re: {{ThreadSubject}}",
    followUp2Body: "Hi {{FirstName}},\n\nOne last quick note on the {{Role}} position at {{Company}}. Thanks again for your time!\n\n{{Signature}}"
  }
];

function ensureDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !String(stored).includes(":")) return false;
  const [salt, hashHex] = String(stored).split(":");
  const derived = crypto.scryptSync(String(password || ""), salt, 64);
  const expected = Buffer.from(hashHex, "hex");
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}

function createInitialDb() {
  return {
    updatedAt: new Date().toISOString(),
    users: [],
    nextContactId: 1,
    contacts: [],
    settings: DEFAULT_SETTINGS.map((s) => ({ ...s })),
    resumes: {
      DEFAULT: null,
      DATA_ANALYST: null,
      DATA_SCIENTIST: null
    },
    templates: DEFAULT_TEMPLATES.map((t) => ({ ...t })),
    quota: {
      date: todayKey(),
      count: 0,
      blockedDate: "",
      blockedReason: ""
    },
    retryTimestamps: {},
    logs: []
  };
}

function todayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function loadDb() {
  ensureDirs();
  if (!fs.existsSync(DB_PATH)) {
    const init = createInitialDb();
    saveDb(init);
    return init;
  }
  const db = JSON.parse(fs.readFileSync(DB_PATH, "utf8"));
  // Ensure any newly added default settings exist without deleting user values
  const existingKeys = new Set((db.settings || []).map((s) => s.key));
  for (const def of DEFAULT_SETTINGS) {
    if (!existingKeys.has(def.key)) {
      db.settings.push({ ...def });
    }
  }
  if (!db.resumes) db.resumes = { DEFAULT: null, DATA_ANALYST: null, DATA_SCIENTIST: null };
  if (!db.quota) db.quota = { date: todayKey(), count: 0, blockedDate: "", blockedReason: "" };
  if (!db.retryTimestamps) db.retryTimestamps = {};
  if (!db.logs) db.logs = [];
  if (!db.users) db.users = [];
  if (!db.updatedAt) db.updatedAt = new Date().toISOString();
  if (!db.templates || !db.templates.length) db.templates = DEFAULT_TEMPLATES.map((t) => ({ ...t }));
  return db;
}

let remoteSyncQueue = Promise.resolve();

function saveDb(db) {
  ensureDirs();
  db.updatedAt = new Date().toISOString();
  const tmp = DB_PATH + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), "utf8");
  fs.renameSync(tmp, DB_PATH);

  if (remoteDb.isRemoteEnabled()) {
    const snapshot = JSON.parse(JSON.stringify(db));
    remoteSyncQueue = remoteSyncQueue
      .then(() => remoteDb.pushRemoteState(snapshot))
      .catch((err) => console.error("Remote DB sync failed:", err.message));
  }
}

async function initStorage() {
  ensureDirs();
  if (!remoteDb.isRemoteEnabled()) {
    return { mode: "local" };
  }
  try {
    const remote = await remoteDb.fetchRemoteState();
    if (remote && typeof remote === "object") {
      const tmp = DB_PATH + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(remote, null, 2), "utf8");
      fs.renameSync(tmp, DB_PATH);
      console.log("Loaded persistent state from Supabase.");
    } else {
      const local = loadDb();
      await remoteDb.pushRemoteState(local);
      console.log("Initialized Supabase state from local defaults.");
    }
    return { mode: "supabase" };
  } catch (err) {
    console.error("Supabase init warning (falling back to local):", err.message);
    return { mode: "local-fallback", error: err.message };
  }
}

async function readPdfBuffer(storedName) {
  const safeName = path.basename(String(storedName || ""));
  const fullPath = path.join(UPLOADS_DIR, safeName);
  if (fs.existsSync(fullPath)) {
    return fs.readFileSync(fullPath);
  }
  if (remoteDb.isRemoteEnabled()) {
    const remote = await remoteDb.fetchRemoteFile(safeName);
    if (remote && remote.buffer) {
      ensureDirs();
      fs.writeFileSync(fullPath, remote.buffer);
      return remote.buffer;
    }
  }
  return null;
}

function getSetting(db, key, fallback = "") {
  const found = (db.settings || []).find((s) => s.key === key);
  if (!found || found.value === "" || found.value === null || found.value === undefined) return fallback;
  return String(found.value);
}

function getSettingBool(db, key, fallback = false) {
  const v = getSetting(db, key, fallback ? "YES" : "NO").trim().toUpperCase();
  return v === "YES" || v === "TRUE" || v === "1";
}

function getSettingNum(db, key, fallback) {
  const n = Number(getSetting(db, key, String(fallback)));
  return Number.isFinite(n) ? n : fallback;
}

function normalizeEmail(raw) {
  return String(raw || "").trim().toLowerCase();
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim());
}

function normalizeContactType(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  if (/founder|co[- ]?founder|ceo|cto/.test(s)) return "Founder / Co-founder";
  if (/hiring|manager|recruiter|talent|hr/.test(s)) return "Hiring Manager";
  if (/employee|engineer|analyst|scientist|peer|referral|current/.test(s)) return "Current Employee";
  const exact = CONTACT_TYPES.find((t) => t.toLowerCase() === s);
  return exact || String(raw || "").trim();
}

function normalizeResumeType(raw) {
  const s = String(raw || "").trim().toUpperCase();
  if (!s) return "";
  if (s === "DA" || s === "DATA ANALYST" || s === "ANALYST") return "DATA ANALYST";
  if (s === "DS" || s === "DATA SCIENTIST" || s === "SCIENTIST") return "DATA SCIENTIST";
  if (s === "CUSTOM" || s === "PDF") return "CUSTOM";
  return s;
}

function getBlockedSet(db) {
  const list = getSetting(db, "Blocked Recipient Emails", "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return new Set(list);
}

function contactKey(c) {
  return [
    String(c.jobUrl || "").trim().toLowerCase(),
    String(c.company || "").trim().toLowerCase(),
    String(c.role || "").trim().toLowerCase(),
    normalizeEmail(c.email)
  ].join("|");
}

function validateContact(db, c) {
  const errors = [];
  const email = normalizeEmail(c.email);
  if (!String(c.company || "").trim()) errors.push("Company is blank");
  if (!String(c.role || "").trim()) errors.push("Role is blank");
  if (!CONTACT_TYPES.includes(c.contactType)) errors.push("Invalid Contact Type");
  if (!email) errors.push("Email is blank");
  else if (!isValidEmail(email)) errors.push("Invalid email address");
  if (email && getBlockedSet(db).has(email)) errors.push("Recipient is blocked");
  if (c.resumeType && !RESUME_TYPES.includes(c.resumeType)) errors.push("Invalid Resume Type");
  return { ok: errors.length === 0, errors, email };
}

function addLog(db, entry) {
  db.logs.unshift({
    id: crypto.randomBytes(6).toString("hex"),
    timestamp: new Date().toISOString(),
    module: entry.module || "APP",
    action: entry.action || "",
    contactId: entry.contactId || "",
    company: entry.company || "",
    role: entry.role || "",
    email: entry.email || "",
    result: entry.result || "OK",
    error: entry.error || "",
    details: entry.details || ""
  });
  if (db.logs.length > 500) db.logs.length = 500;
}

function getDailyQuota(db) {
  const today = todayKey();
  if (db.quota.date !== today) {
    db.quota.date = today;
    db.quota.count = 0;
  }
  const budget = Math.max(1, Math.floor(getSettingNum(db, "Daily Gmail Send Budget", 8)));
  const blocked = db.quota.blockedDate === today;
  return { date: today, used: db.quota.count, budget, blocked, blockedReason: blocked ? db.quota.blockedReason : "" };
}

function isWithinSendWindow(db) {
  if (!getSettingBool(db, "Send Window Enabled", true)) return true;
  const start = getSettingNum(db, "Send Window Start Hour", 10);
  const end = getSettingNum(db, "Send Window End Hour", 17);
  const hour = new Date().getHours();
  return hour >= start && hour < end;
}

function resolveResume(db, contact) {
  const rt = String(contact.resumeType || "").trim().toUpperCase();
  const pickFile = (meta, source) => {
    if (!meta || !meta.storedName) return null;
    const fullPath = path.join(UPLOADS_DIR, meta.storedName);
    const existsLocally = fs.existsSync(fullPath);
    if (!existsLocally && !remoteDb.isRemoteEnabled()) return null;
    return {
      source,
      fileName: meta.originalName,
      storedName: meta.storedName,
      fullPath,
      size: meta.size || (existsLocally ? fs.statSync(fullPath).size : 0)
    };
  };

  if (rt === "DATA ANALYST") {
    const r = pickFile(db.resumes.DATA_ANALYST, "DATA ANALYST");
    if (!r) throw new Error("Resume Type is DATA ANALYST, but no Data Analyst PDF has been uploaded yet.");
    return r;
  }
  if (rt === "DATA SCIENTIST") {
    const r = pickFile(db.resumes.DATA_SCIENTIST, "DATA SCIENTIST");
    if (!r) throw new Error("Resume Type is DATA SCIENTIST, but no Data Scientist PDF has been uploaded yet.");
    return r;
  }
  if (rt === "CUSTOM") {
    const r = pickFile(contact.customResume, "CUSTOM");
    if (!r) throw new Error("Resume Type is CUSTOM, but no custom PDF is uploaded for this contact.");
    return r;
  }
  if (rt) {
    throw new Error("Unsupported Resume Type: " + rt);
  }

  // Blank Resume Type: custom PDF if present, else Default PDF
  const custom = pickFile(contact.customResume, "CUSTOM (FALLBACK)");
  if (custom) return custom;
  const def = pickFile(db.resumes.DEFAULT, "DEFAULT (FALLBACK)");
  if (!def) throw new Error("No Default Resume PDF uploaded yet. Upload one in Resumes (PDF) tab.");
  return def;
}

function detectProfile(db, contact) {
  const mode = getSetting(db, "Template Selection Mode", "AUTO").trim().toUpperCase();
  const defProfile = getSetting(db, "Default Template Profile", "General").trim() || "General";
  if (mode === "FIXED") return defProfile;
  const text = `${contact.role || ""} ${contact.company || ""}`.toLowerCase();
  if (/data scien|machine learning|\bml\b|\bai\b|nlp|deep learning/.test(text)) return "Data Science";
  return defProfile;
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildSignature(db) {
  const name = getSetting(db, "My Name", "Your Name");
  const phone = getSetting(db, "Phone", "");
  const linkedin = getSetting(db, "LinkedIn URL", "");
  const portfolio = getSetting(db, "Portfolio URL", "");
  const github = getSetting(db, "GitHub URL", "");
  const lines = ["Best regards,", name];
  if (phone) lines.push(phone);
  const links = [];
  if (linkedin) links.push(`LinkedIn: ${linkedin}`);
  if (portfolio) links.push(`Portfolio: ${portfolio}`);
  if (github) links.push(`GitHub: ${github}`);
  if (links.length) lines.push(links.join(" | "));
  return lines.join("\n");
}

function buildSignatureHtml(db) {
  const name = getSetting(db, "My Name", "Your Name");
  const phone = getSetting(db, "Phone", "");
  const telHref = phone.replace(/[^\d+]/g, "");
  const linkedin = getSetting(db, "LinkedIn URL", "");
  const portfolio = getSetting(db, "Portfolio URL", "");
  const github = getSetting(db, "GitHub URL", "");
  const linkStyle = 'color:#1155cc;text-decoration:underline;';
  const parts = [
    `<p style="margin:0 0 2px 0;">Best regards,</p>`,
    `<p style="margin:0 0 2px 0;"><strong>${escapeHtml(name)}</strong></p>`
  ];
  if (phone) {
    parts.push(`<p style="margin:0 0 2px 0;"><a href="tel:${escapeHtml(telHref)}" style="${linkStyle}">${escapeHtml(phone)}</a></p>`);
  }
  const links = [];
  if (linkedin) links.push(`<a href="${escapeHtml(linkedin)}" target="_blank" rel="noopener noreferrer" style="${linkStyle}">LinkedIn</a>`);
  if (portfolio) links.push(`<a href="${escapeHtml(portfolio)}" target="_blank" rel="noopener noreferrer" style="${linkStyle}">Portfolio</a>`);
  if (github) links.push(`<a href="${escapeHtml(github)}" target="_blank" rel="noopener noreferrer" style="${linkStyle}">GitHub</a>`);
  if (links.length) {
    parts.push(`<p style="margin:0;">${links.join(" | ")}</p>`);
  }
  return parts.join("");
}

function replaceVars(text, vars) {
  return String(text || "").replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, k) => {
    const key = Object.keys(vars).find((x) => x.toLowerCase() === k.toLowerCase());
    return key ? String(vars[key] == null ? "" : vars[key]) : `{{${k}}}`;
  });
}

function renderEmail(db, contact, stage = "INITIAL") {
  const manualProfile = contact.templateProfile && contact.templateProfile.toUpperCase() !== "AUTO"
    ? contact.templateProfile
    : "";
  const profile = manualProfile || detectProfile(db, contact);
  const cType = contact.contactType || "Hiring Manager";

  let tpl = db.templates.find(
    (t) => String(t.active || "YES").toUpperCase() !== "NO" &&
      t.profile.toLowerCase() === profile.toLowerCase() &&
      t.contactType.toLowerCase() === cType.toLowerCase()
  );
  if (!tpl) {
    tpl = db.templates.find(
      (t) => String(t.active || "YES").toUpperCase() !== "NO" &&
        t.profile.toLowerCase() === "general" &&
        t.contactType.toLowerCase() === cType.toLowerCase()
    );
  }
  if (!tpl) tpl = db.templates[0];

  const vars = {
    FirstName: String(contact.contactName || "").trim() || "Hiring Team",
    ContactName: String(contact.contactName || "").trim() || "Hiring Team",
    ContactType: cType,
    Company: String(contact.company || "").trim(),
    Role: String(contact.role || "").trim(),
    JobURL: String(contact.jobUrl || "").trim(),
    JobPosting: contact.jobUrl ? `Job Posting: ${contact.jobUrl}` : "",
    Profile: tpl.profile,
    Signature: buildSignature(db),
    ThreadSubject: contact.initialSubject || `${contact.role} at ${contact.company}`
  };

  let rawSubj = tpl.subject;
  let rawBody = tpl.initialBody;
  if (stage === "FOLLOW_UP_1") {
    rawSubj = tpl.followUp1Subject || "Re: {{ThreadSubject}}";
    rawBody = tpl.followUp1Body;
  } else if (stage === "FOLLOW_UP_2") {
    rawSubj = tpl.followUp2Subject || "Re: {{ThreadSubject}}";
    rawBody = tpl.followUp2Body;
  }

  const subject = replaceVars(rawSubj, vars).trim();
  const plainBody = replaceVars(rawBody, vars).replace(/\n{3,}/g, "\n\n").trim();

  // Replace the standard signature block with the clean hyperlinked HTML signature
  const sigText = buildSignature(db);
  const sigToken = "__RS_SIG_HTML_TOKEN__";
  let htmlSource = plainBody;
  const sigIdx = htmlSource.lastIndexOf(sigText);
  if (sigIdx >= 0) {
    htmlSource = htmlSource.slice(0, sigIdx) + sigToken + htmlSource.slice(sigIdx + sigText.length);
  }

  const htmlParagraphs = escapeHtml(htmlSource)
    .replace(/(https?:\/\/[^\s<]+)/g, (u) => {
      const clean = u.replace(/[.,;:!?]+$/, "");
      const tail = u.slice(clean.length);
      return `<a href="${clean}" target="_blank" rel="noopener noreferrer" style="color:#1155cc;text-decoration:underline;">${clean}</a>${tail}`;
    })
    .split(/\r?\n\s*\r?\n/)
    .map((p) => {
      if (p.trim() === sigToken) return sigToken;
      return `<p style="margin:0 0 12px 0;">${p.replace(/\r?\n/g, "<br>")}</p>`;
    })
    .join("");
  const htmlBody = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;color:#111111;">${htmlParagraphs.replace(sigToken, buildSignatureHtml(db))}</div>`;

  return {
    templateId: tpl.id,
    templateProfile: tpl.profile,
    subject,
    plainBody,
    htmlBody
  };
}

function getSafeSettings(db) {
  return (db.settings || []).map((s) => ({
    key: s.key,
    value: s.secret ? (s.value ? "••••••••" : "") : s.value,
    hasValue: Boolean(s.value),
    secret: Boolean(s.secret),
    description: s.description || ""
  }));
}

function getProfileNames(db) {
  const set = new Set(["AUTO", "General"]);
  for (const t of db.templates || []) {
    if (t.profile) set.add(t.profile);
  }
  return Array.from(set);
}

function saveUploadedPdf(originalName, base64Data) {
  ensureDirs();
  const cleanName = path.basename(String(originalName || "resume.pdf")).replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!/\.pdf$/i.test(cleanName)) throw new Error("Only .pdf files are allowed.");
  const b64 = String(base64Data || "").replace(/^data:application\/pdf;base64,/i, "");
  const buffer = Buffer.from(b64, "base64");
  if (buffer.length === 0) throw new Error("Uploaded PDF file is empty.");
  if (buffer.length > 10 * 1024 * 1024) throw new Error("PDF exceeds the 10 MB size limit.");
  // Check PDF magic bytes (%PDF)
  if (buffer.slice(0, 4).toString("ascii") !== "%PDF") {
    throw new Error("Uploaded file is not a valid PDF document.");
  }
  const storedName = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}_${cleanName}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, storedName), buffer);
  const meta = {
    originalName: cleanName,
    storedName,
    size: buffer.length,
    uploadedAt: new Date().toISOString()
  };
  if (remoteDb.isRemoteEnabled()) {
    remoteDb.pushRemoteFile(meta, buffer).catch((err) => {
      console.error("Remote PDF upload failed:", err.message);
    });
  }
  return meta;
}

module.exports = {
  ROOT_DIR,
  UPLOADS_DIR,
  CONTACT_TYPES,
  RESUME_TYPES,
  loadDb,
  saveDb,
  initStorage,
  readPdfBuffer,
  hashPassword,
  verifyPassword,
  isRemoteDbEnabled: remoteDb.isRemoteEnabled,
  getSetting,
  getSettingBool,
  getSettingNum,
  normalizeEmail,
  normalizeContactType,
  normalizeResumeType,
  contactKey,
  validateContact,
  addLog,
  getDailyQuota,
  isWithinSendWindow,
  resolveResume,
  renderEmail,
  getSafeSettings,
  getProfileNames,
  saveUploadedPdf,
  todayKey
};
