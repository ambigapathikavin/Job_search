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
  { key: "Email Provider", value: "BREVO", description: "BREVO (HTTPS port 443, works on Render Free) or SMTP (Gmail port 465, local PC)" },
  { key: "Brevo API Key", value: "", description: "Free Brevo API Key (xkeysib-...) for sending over HTTPS port 443 — 300 emails/day free", secret: true },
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
  { key: "Send Window Enabled", value: "YES", description: "YES = scheduler sends only between Start Time and End Time" },
  { key: "Send Window Start Time", value: "10:00", description: "Daily start time (HH:MM, 24h) — default 10:00 AM" },
  { key: "Send Window End Time", value: "17:00", description: "Daily end time (HH:MM, 24h) — default 5:00 PM" },
  { key: "Allow Manual Send Outside Window", value: "YES", description: "YES = let you click Send manually anytime while scheduler obeys the window" },
  { key: "Send Window Start Hour", value: "10", description: "Legacy start hour fallback (use Start Time HH:MM above)" },
  { key: "Send Window End Hour", value: "17", description: "Legacy end hour fallback (use End Time HH:MM above)" },
  { key: "Timezone", value: "Asia/Kolkata", description: "IANA timezone for send window & daily budget reset (default: Asia/Kolkata / IST)" },
  { key: "Scheduler Enabled", value: "NO", description: "YES = automatically send queued & due follow-up emails on schedule" },
  { key: "Scheduler Interval Minutes", value: "15", description: "How often the background scheduler checks for due emails (1, 5, 10, 15, 30)" },
  { key: "Auto Reply Check Enabled", value: "YES", description: "YES = check Gmail INBOX via IMAP before sending follow-ups to detect replies automatically" },
  { key: "Company Cooldown Days", value: "7", description: "Warn in Preview if another contact at the same company was emailed within this many days" },
  { key: "Template Selection Mode", value: "AUTO", description: "AUTO = detect profile from role/company; FIXED = use Default Template Profile" },
  { key: "Default Template Profile", value: "General", description: "Fallback template profile" },
  { key: "Gemini API Key", value: "", description: "Optional free Gemini API key for open-ended AI answers in the Assistant tab", secret: true }
];

const DEFAULT_TEMPLATES = [
  {
    id: "GENERAL_HIRING_MANAGER_V1",
    profile: "General",
    contactType: "Hiring Manager",
    active: "YES",
    priority: 100,
    subject: "Application for {{Role}} at {{Company}}",
    initialBody: "Dear {{FirstName}},\n\nI came across the {{Role}} opportunity at {{Company}} and would like to express my interest in the position.\n\n{{JobPosting}}\n\nI am building my career in Data Analytics and Data Science, with hands-on skills in SQL, Python, Advanced Excel, Power BI, data analysis, visualization, and KPI reporting. I have also gained practical project experience through Omdena, collaborating on real-world data problems with a distributed team.\n\nBased on the role requirements, I would appreciate it if you could consider my profile or direct me to the appropriate hiring team.\n\nThank you for your time and consideration.\n\n{{Signature}}",
    followUp1Subject: "{{ThreadSubject}}",
    followUp1Body: "Dear {{FirstName}},\n\nI wanted to follow up on my previous email regarding the {{Role}} opportunity at {{Company}}.\n\nI would be grateful if you could let me know whether there are any updates or guide me to the appropriate hiring team.\n\nI remain interested in opportunities where I can contribute through SQL, Python, Excel, Power BI, data analysis, visualization, and KPI reporting.\n\nThank you for your time and consideration.\n\n{{Signature}}",
    followUp2Subject: "{{ThreadSubject}}",
    followUp2Body: "Dear {{FirstName}},\n\nI wanted to make one final follow-up regarding the {{Role}} opportunity at {{Company}}.\n\nI remain interested in suitable opportunities and would appreciate being considered or directed to the appropriate hiring team if relevant.\n\nThank you for your time and consideration.\n\n{{Signature}}"
  },
  {
    id: "GENERAL_FOUNDER_V1",
    profile: "General",
    contactType: "Founder / Co-founder",
    active: "YES",
    priority: 100,
    subject: "{{Role}} Interest — {{Company}}",
    initialBody: "Hi {{FirstName}},\n\nI am reaching out because I would love to explore ways I could contribute my analytical skills to {{Company}}.\n\nMy skills include SQL, Python, Advanced Excel, Power BI, data analysis, visualization, and KPI reporting. I have also gained practical project experience through Omdena, collaborating on real-world data problems with global teams.\n\n{{JobPosting}}\n\nIf there is a suitable full-time opportunity, I would appreciate the chance for a brief conversation or your guidance on the right person to contact.\n\nThank you for your time and consideration.\n\n{{Signature}}",
    followUp1Subject: "{{ThreadSubject}}",
    followUp1Body: "Hi {{FirstName}},\n\nI wanted to follow up on my earlier message regarding opportunities at {{Company}}.\n\nI would appreciate any guidance on suitable analytics, reporting, business analysis, or data-focused openings.\n\nThank you for your time.\n\n{{Signature}}",
    followUp2Subject: "{{ThreadSubject}}",
    followUp2Body: "Hi {{FirstName}},\n\nThis is my final follow-up regarding potential data-focused opportunities at {{Company}}. Please keep my profile in mind for any suitable opening.\n\nThank you again for your time.\n\n{{Signature}}"
  },
  {
    id: "GENERAL_EMPLOYEE_V1",
    profile: "General",
    contactType: "Current Employee",
    active: "YES",
    priority: 100,
    subject: "Referral Request — {{Role}} at {{Company}}",
    initialBody: "Hi {{FirstName}},\n\nI came across the {{Role}} opening at {{Company}} and noticed that you are currently working with the organization. I am interested in exploring the opportunity and wanted to reach out regarding a potential referral.\n\n{{JobPosting}}\n\nMy background includes SQL, Python, Advanced Excel, Power BI, data analysis, visualization, and KPI reporting. I have also gained practical project experience through Omdena.\n\nIf you are comfortable doing so, I would greatly appreciate it if you could refer my profile to the hiring team or suggest the right person to contact.\n\nThank you for your time and support.\n\n{{Signature}}",
    followUp1Subject: "{{ThreadSubject}}",
    followUp1Body: "Hi {{FirstName}},\n\nI wanted to follow up on my earlier message about the {{Role}} opportunity at {{Company}}.\n\nI would appreciate any guidance on the role or referral process when convenient.\n\nThank you for your time.\n\n{{Signature}}",
    followUp2Subject: "{{ThreadSubject}}",
    followUp2Body: "Hi {{FirstName}},\n\nThis is my final follow-up regarding the {{Role}} opportunity at {{Company}}. I would be grateful if you could keep my profile in mind or point me to the appropriate hiring contact.\n\nThank you again.\n\n{{Signature}}"
  },
  {
    id: "AGRI_HIRING_MANAGER_V1",
    profile: "Agriculture",
    contactType: "Hiring Manager",
    active: "YES",
    priority: 100,
    subject: "Interest in the {{Role}} Opportunity at {{Company}}",
    initialBody: "Dear {{FirstName}},\n\nI came across the {{Role}} opportunity at {{Company}} and am writing to express my interest in the position.\n\n{{JobPosting}}\n\nMy technical skills include SQL, Python, Advanced Excel, Power BI, data analysis, data visualization, and KPI reporting. In addition, my B.Sc. in Agriculture provides me with a solid understanding of agricultural concepts and domain-specific terminology.\n\nI am particularly interested in applying data analytics and data-driven problem-solving to areas such as agricultural market analysis, sales performance, supply-chain optimization, operational reporting, and business decision-making.\n\nI would appreciate the opportunity to have my profile considered for this role. If you are not the appropriate contact, I would be grateful if you could direct me to the relevant hiring manager or recruitment team.\n\nThank you for your time and consideration. I look forward to hearing from you.\n\n{{Signature}}",
    followUp1Subject: "{{ThreadSubject}}",
    followUp1Body: "Dear {{FirstName}},\n\nI wanted to follow up on my previous email regarding the {{Role}} opportunity at {{Company}}.\n\nI remain interested in applying analytics skills within an agriculture or agri-business environment and would appreciate any update or guidance on the hiring process.\n\nThank you for your time.\n\n{{Signature}}",
    followUp2Subject: "{{ThreadSubject}}",
    followUp2Body: "Dear {{FirstName}},\n\nThis is my final follow-up regarding the {{Role}} opportunity at {{Company}}. I would appreciate being considered for suitable data-focused work and would be grateful for any guidance.\n\nThank you again for your consideration.\n\n{{Signature}}"
  },
  {
    id: "AGRI_FOUNDER_V1",
    profile: "Agriculture",
    contactType: "Founder / Co-founder",
    active: "YES",
    priority: 100,
    subject: "Exploring {{Role}} Opportunities at {{Company}}",
    initialBody: "Hi {{FirstName}},\n\nI am reaching out because I would love to explore how I could contribute my analytical skills to {{Company}}.\n\nMy skills include SQL, Python, Advanced Excel, Power BI, data analysis, visualization, and KPI reporting. I also hold a B.Sc. Agriculture, giving me familiarity with agriculture terminology and domain context.\n\nI am especially interested in opportunities where data can support operations, sales or market analysis, supply-chain visibility, reporting, and data-driven decision-making.\n\nIf there is a suitable full-time opportunity, I would appreciate a brief conversation or guidance on the right person to contact.\n\n{{Signature}}",
    followUp1Subject: "{{ThreadSubject}}",
    followUp1Body: "Hi {{FirstName}},\n\nI wanted to follow up on my earlier message regarding data-focused opportunities at {{Company}}.\n\nI would appreciate any guidance on suitable analytics, reporting, or business analysis openings.\n\nThank you for your time.\n\n{{Signature}}",
    followUp2Subject: "{{ThreadSubject}}",
    followUp2Body: "Hi {{FirstName}},\n\nThis is my final follow-up regarding potential data-focused opportunities at {{Company}}. Please keep my profile in mind for any suitable opening.\n\nThank you again for your time.\n\n{{Signature}}"
  },
  {
    id: "AGRI_EMPLOYEE_V1",
    profile: "Agriculture",
    contactType: "Current Employee",
    active: "YES",
    priority: 100,
    subject: "Referral Request for {{Role}} at {{Company}}",
    initialBody: "Hi {{FirstName}},\n\nI hope you are doing well.\n\nI came across the {{Role}} opening at {{Company}} and noticed that you work there. I am interested in applying for this opportunity and wanted to reach out to you.\n\nMy technical skills include SQL, Python, Advanced Excel, Power BI, data analysis, and visualization. I also hold a B.Sc. in Agriculture, which gives me additional domain knowledge for roles involving agricultural analytics and business data.\n\nI believe this opportunity aligns well with my skills and career interests. If you feel my profile is a good fit, would you be comfortable referring me for the position?\n\nI would be happy to share my resume and any additional details you need.\n\nThank you for your time and support. I really appreciate it.\n\n{{Signature}}",
    followUp1Subject: "{{ThreadSubject}}",
    followUp1Body: "Hi {{FirstName}},\n\nI wanted to follow up on my earlier message about the {{Role}} opportunity at {{Company}}.\n\nI would appreciate any guidance on the role or referral process when convenient.\n\nThank you.\n\n{{Signature}}",
    followUp2Subject: "{{ThreadSubject}}",
    followUp2Body: "Hi {{FirstName}},\n\nThis is my final follow-up regarding the {{Role}} opportunity at {{Company}}. I would be grateful if you could keep my profile in mind or guide me to the appropriate hiring contact.\n\nThank you again.\n\n{{Signature}}"
  },
  {
    id: "DS_HIRING_MANAGER_V1",
    profile: "Data Scientist",
    contactType: "Hiring Manager",
    active: "YES",
    priority: 100,
    subject: "Application for {{Role}} at {{Company}}",
    initialBody: "Dear {{FirstName}},\n\nI came across the {{Role}} opportunity at {{Company}} and would like to express my interest in the position.\n\n{{JobPosting}}\n\nMy technical skills include Python, SQL, exploratory data analysis (EDA), machine learning, statistical analysis, data visualization, and data-driven problem-solving. I have also gained practical experience through Omdena, collaborating on real-world AI and data science projects.\n\nI am particularly interested in applying analytical and machine learning techniques to identify patterns, develop predictive models, generate actionable insights, and solve business problems.\n\nI would appreciate the opportunity to have my profile considered for this position. I would welcome the opportunity to discuss how my skills and project experience align with your team's requirements.\n\nThank you for your time and consideration.\n\n{{Signature}}",
    followUp1Subject: "{{ThreadSubject}}",
    followUp1Body: "Dear {{FirstName}},\n\nI wanted to follow up on my previous email regarding the {{Role}} opportunity at {{Company}}.\n\nI remain interested in this opportunity and would appreciate any updates regarding the recruitment process.\n\nI would be grateful if you could consider my profile or direct me to the appropriate hiring contact.\n\nThank you for your time.\n\n{{Signature}}",
    followUp2Subject: "{{ThreadSubject}}",
    followUp2Body: "Dear {{FirstName}},\n\nI wanted to make one final follow-up regarding the {{Role}} opportunity at {{Company}}.\n\nI remain interested in contributing my Python, SQL, machine learning, and analytical skills to your team. I would appreciate being considered for this opportunity or any other suitable Data Science openings.\n\nThank you again for your time and consideration.\n\n{{Signature}}"
  },
  {
    id: "DS_FOUNDER_V1",
    profile: "Data Scientist",
    contactType: "Founder / Co-founder",
    active: "YES",
    priority: 100,
    subject: "Exploring Data Science Opportunities at {{Company}}",
    initialBody: "Dear {{FirstName}},\n\nI came across {{Company}} and was interested in the work your team is doing. I wanted to reach out to explore potential opportunities in Data Science or Machine Learning.\n\nMy technical skills include Python, SQL, exploratory data analysis, machine learning, statistical analysis, and data visualization. Through my involvement with Omdena, I have gained exposure to collaborative AI and data science projects.\n\nI am particularly interested in building analytical solutions, identifying meaningful patterns in data, developing predictive models, and helping businesses make informed decisions through data science.\n\nI would welcome the opportunity to contribute my technical skills and learn from your team. If you anticipate any suitable full-time openings, I would appreciate the opportunity to share my resume and discuss how I could contribute to {{Company}}.\n\nThank you for your time and consideration.\n\n{{Signature}}",
    followUp1Subject: "{{ThreadSubject}}",
    followUp1Body: "Dear {{FirstName}},\n\nI wanted to follow up on my earlier message regarding potential Data Science opportunities at {{Company}}.\n\nI would appreciate any guidance on suitable openings where I could contribute my Python, SQL, machine learning, and analytical skills.\n\nThank you for your time.\n\n{{Signature}}",
    followUp2Subject: "{{ThreadSubject}}",
    followUp2Body: "Dear {{FirstName}},\n\nThis is my final follow-up regarding potential Data Science opportunities at {{Company}}.\n\nI remain interested in contributing to your team and would appreciate it if you could keep my profile in mind for any suitable full-time openings.\n\nThank you again for your consideration.\n\n{{Signature}}"
  },
  {
    id: "DS_EMPLOYEE_V1",
    profile: "Data Scientist",
    contactType: "Current Employee",
    active: "YES",
    priority: 100,
    subject: "Referral Request for {{Role}} at {{Company}}",
    initialBody: "Hi {{FirstName}},\n\nI hope you are doing well.\n\nI came across the {{Role}} opening at {{Company}} and noticed that you are currently working there. I am interested in this opportunity and wanted to reach out regarding a potential referral.\n\n{{JobPosting}}\n\nMy technical skills include Python, SQL, exploratory data analysis, machine learning, statistical analysis, and data visualization. I have also gained practical experience through Omdena by collaborating on real-world AI and data science projects.\n\nI am particularly interested in applying machine learning and analytical techniques to solve business problems and generate meaningful insights.\n\nIf you feel my profile is a good fit, would you be comfortable referring me for this position or guiding me to the appropriate hiring contact?\n\nI would be happy to share my resume and any additional details.\n\nThank you for your time and support.\n\n{{Signature}}",
    followUp1Subject: "{{ThreadSubject}}",
    followUp1Body: "Hi {{FirstName}},\n\nI wanted to follow up on my earlier message regarding the {{Role}} opportunity at {{Company}}.\n\nI would appreciate any guidance on the role or referral process whenever convenient.\n\nThank you for your time and support.\n\n{{Signature}}",
    followUp2Subject: "{{ThreadSubject}}",
    followUp2Body: "Hi {{FirstName}},\n\nThis is my final follow-up regarding the {{Role}} opportunity at {{Company}}.\n\nI would be grateful if you could consider referring my profile or guide me to the appropriate hiring contact.\n\nThank you again for your time and support.\n\n{{Signature}}"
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

function getSecretEncryptionKey() {
  const raw = String(process.env.ENCRYPTION_KEY || process.env.SESSION_SECRET || process.env.APP_PASSWORD || "").trim();
  if (!raw) return null;
  return crypto.createHash("sha256").update("rs-enc-v1:" + raw).digest();
}

function encryptSecret(plain) {
  const val = String(plain || "");
  if (!val || val.startsWith("enc:v1:")) return val;
  const key = getSecretEncryptionKey();
  if (!key) return val;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(val, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

function decryptSecret(stored) {
  const val = String(stored || "");
  if (!val.startsWith("enc:v1:")) return val;
  const key = getSecretEncryptionKey();
  if (!key) return "";
  try {
    const [, , ivB64, tagB64, dataB64] = val.split(":");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

function getDatePartsInTz(date, timeZone) {
  const tz = timeZone || "Asia/Kolkata";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false
    }).formatToParts(date);
    const get = (t) => (parts.find((p) => p.type === t) || {}).value || "00";
    let hour = Number(get("hour"));
    if (hour === 24) hour = 0;
    const minute = Number(get("minute")) || 0;
    return { dateKey: `${get("year")}-${get("month")}-${get("day")}`, hour, minute, totalMinutes: hour * 60 + minute };
  } catch {
    const d = new Date(date);
    return {
      dateKey: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
      hour: d.getHours(),
      minute: d.getMinutes(),
      totalMinutes: d.getHours() * 60 + d.getMinutes()
    };
  }
}

function parseTimeToMinutes(timeStr, fallbackHour = 10) {
  const m = String(timeStr || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const h = Math.min(23, Math.max(0, Number(m[1])));
    const min = Math.min(59, Math.max(0, Number(m[2])));
    return h * 60 + min;
  }
  return Math.min(23, Math.max(0, Number(fallbackHour) || 0)) * 60;
}

function getSendWindowTimes(db) {
  const fallbackStartH = getSettingNum(db, "Send Window Start Hour", 10);
  const fallbackEndH = getSettingNum(db, "Send Window End Hour", 17);
  const startRaw = getSetting(db, "Send Window Start Time", "");
  const endRaw = getSetting(db, "Send Window End Time", "");
  const startTime = /^\d{1,2}:\d{2}$/.test(startRaw) ? startRaw.padStart(5, "0") : `${String(Math.floor(fallbackStartH)).padStart(2, "0")}:00`;
  const endTime = /^\d{1,2}:\d{2}$/.test(endRaw) ? endRaw.padStart(5, "0") : `${String(Math.floor(fallbackEndH)).padStart(2, "0")}:00`;
  return {
    startTime,
    endTime,
    startMinutes: parseTimeToMinutes(startTime, fallbackStartH),
    endMinutes: parseTimeToMinutes(endTime, fallbackEndH)
  };
}

function todayKey(db) {
  const tz = db ? getSetting(db, "Timezone", "Asia/Kolkata") : "Asia/Kolkata";
  return getDatePartsInTz(new Date(), tz).dateKey;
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
  if (!db.templates || !db.templates.length) {
    db.templates = DEFAULT_TEMPLATES.map((t) => ({ ...t }));
  } else {
    // Ensure all 9 canonical GS templates exist & normalize legacy DS folder name
    const tplIds = new Set(db.templates.map((t) => t.id));
    for (const t of db.templates) {
      if (t.id === "DS_HIRING_MANAGER_V1" && t.profile === "Data Science") {
        t.profile = "Data Scientist";
      }
    }
    for (const def of DEFAULT_TEMPLATES) {
      if (!tplIds.has(def.id)) {
        db.templates.push({ ...def });
      }
    }
  }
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
  if (key === "SMTP App Password" && process.env.SMTP_APP_PASSWORD) {
    return String(process.env.SMTP_APP_PASSWORD).trim();
  }
  if (key === "Brevo API Key" && process.env.BREVO_API_KEY) {
    return String(process.env.BREVO_API_KEY).trim();
  }
  if (key === "Gemini API Key" && process.env.GEMINI_API_KEY) {
    return String(process.env.GEMINI_API_KEY).trim();
  }
  const found = (db.settings || []).find((s) => s.key === key);
  if (!found || found.value === "" || found.value === null || found.value === undefined) return fallback;
  return found.secret ? decryptSecret(found.value) : String(found.value);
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
  if (db.logs.length > 200) db.logs.length = 200;
}

function getDailyQuota(db) {
  const today = todayKey(db);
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
  const { startMinutes, endMinutes } = getSendWindowTimes(db);
  const tz = getSetting(db, "Timezone", "Asia/Kolkata");
  const { totalMinutes } = getDatePartsInTz(new Date(), tz);
  if (endMinutes <= startMinutes) {
    // Handles overnight window (e.g., 22:00 -> 06:00)
    return totalMinutes >= startMinutes || totalMinutes < endMinutes;
  }
  return totalMinutes >= startMinutes && totalMinutes < endMinutes;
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
  if (/agri|farm|crop|soil|kisan|seed|dairy|fertiliz|horticult/.test(text)) return "Agriculture";
  if (/data scien|machine learning|\bml\b|\bai\b|nlp|deep learning/.test(text)) return "Data Scientist";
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

async function saveUploadedPdf(originalName, base64Data) {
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
  const meta = {
    originalName: cleanName,
    storedName,
    size: buffer.length,
    uploadedAt: new Date().toISOString()
  };
  // Await Supabase upload FIRST so we never save a broken resume reference
  if (remoteDb.isRemoteEnabled()) {
    await remoteDb.pushRemoteFile(meta, buffer);
  }
  fs.writeFileSync(path.join(UPLOADS_DIR, storedName), buffer);
  return meta;
}

function getCompanyCooldownWarnings(db, contact, overrideDays) {
  const days = overrideDays !== undefined
    ? Number(overrideDays)
    : Math.max(0, getSettingNum(db, "Company Cooldown Days", 7));
  if (!days || days <= 0) return [];
  const targetCompany = String(contact.company || "").trim().toLowerCase();
  if (!targetCompany) return [];
  const now = Date.now();
  const windowMs = days * 86400000;

  const recent = (db.contacts || []).filter((other) => {
    if (other.id === contact.id) return false;
    if (String(other.company || "").trim().toLowerCase() !== targetCompany) return false;
    if (!other.sentAt) return false;
    const elapsed = now - new Date(other.sentAt).getTime();
    return Number.isFinite(elapsed) && elapsed >= 0 && elapsed < windowMs;
  });

  if (!recent.length) return [];
  return recent.map((other) => {
    const agoDays = Math.max(0, Math.floor((now - new Date(other.sentAt).getTime()) / 86400000));
    const when = agoDays === 0 ? "today" : `${agoDays} day${agoDays === 1 ? "" : "s"} ago`;
    return `Company cooldown (${days}d): ${other.contactName || other.email} at ${other.company} was already emailed ${when}.`;
  });
}

function csvCell(value) {
  const s = String(value == null ? "" : value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildCsvExport(contacts) {
  const headers = [
    "ID", "Company", "Role", "Job URL", "Contact Name", "Contact Type", "Email",
    "Template Profile", "Resume Type", "Send?", "Email Status", "Sent At",
    "Reply Status", "Replied At", "Follow-up 1?", "Follow-up 1 Sent At",
    "Follow-up 2?", "Follow-up 2 Sent At", "Scheduled At", "Notes", "Created At"
  ];
  const lines = [headers.map(csvCell).join(",")];
  for (const c of contacts || []) {
    lines.push([
      c.id, c.company, c.role, c.jobUrl, c.contactName, c.contactType, c.email,
      c.templateProfile, c.resumeType || "Default", c.send, c.emailStatus, c.sentAt,
      c.replyStatus, c.repliedAt || "", c.followUp1, c.followUp1SentAt,
      c.followUp2, c.followUp2SentAt, c.scheduledAt || "", c.notes, c.createdAt
    ].map(csvCell).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

function computeReplyInsights(contacts) {
  const byContactType = {};
  const byProfile = {};
  const byHour = {};
  const responseHours = [];

  for (const c of contacts || []) {
    if (c.emailStatus !== "SENT") continue;
    const isReplied = c.replyStatus === "REPLIED";
    const ct = c.contactType || "Unspecified";
    if (!byContactType[ct]) byContactType[ct] = { label: ct, sent: 0, replied: 0 };
    byContactType[ct].sent++;
    if (isReplied) byContactType[ct].replied++;

    const pf = c.templateProfile || "AUTO";
    if (!byProfile[pf]) byProfile[pf] = { label: pf, sent: 0, replied: 0 };
    byProfile[pf].sent++;
    if (isReplied) byProfile[pf].replied++;

    if (c.sentAt) {
      const sentDate = new Date(c.sentAt);
      if (Number.isFinite(sentDate.getTime())) {
        const hr = sentDate.getHours();
        if (!byHour[hr]) byHour[hr] = { hour: hr, sent: 0, replied: 0 };
        byHour[hr].sent++;
        if (isReplied) byHour[hr].replied++;
        if (isReplied && c.repliedAt) {
          const repDate = new Date(c.repliedAt);
          const diffH = (repDate.getTime() - sentDate.getTime()) / 3600000;
          if (Number.isFinite(diffH) && diffH >= 0) responseHours.push(diffH);
        }
      }
    }
  }

  const withRate = (map) => Object.values(map)
    .map((x) => ({ ...x, rate: x.sent ? Number(((x.replied / x.sent) * 100).toFixed(1)) : 0 }))
    .sort((a, b) => b.rate - a.rate || b.sent - a.sent);

  const hourStats = Object.values(byHour)
    .map((x) => ({
      hour: x.hour,
      label: `${String(x.hour).padStart(2, "0")}:00`,
      sent: x.sent,
      replied: x.replied,
      rate: x.sent ? Number(((x.replied / x.sent) * 100).toFixed(1)) : 0
    }))
    .sort((a, b) => b.rate - a.rate || b.sent - a.sent);

  const avgResponseHours = responseHours.length
    ? Number((responseHours.reduce((s, v) => s + v, 0) / responseHours.length).toFixed(1))
    : null;

  return {
    byContactType: withRate(byContactType),
    byProfile: withRate(byProfile),
    bestHour: hourStats[0] || null,
    hourStats: hourStats.sort((a, b) => a.hour - b.hour),
    avgResponseHours
  };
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
  encryptSecret,
  decryptSecret,
  getDatePartsInTz,
  getSendWindowTimes,
  isRemoteDbEnabled: remoteDb.isRemoteEnabled,
  getCompanyCooldownWarnings,
  buildCsvExport,
  computeReplyInsights,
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
