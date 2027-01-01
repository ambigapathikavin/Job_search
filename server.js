const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {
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
  isRemoteDbEnabled,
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
  getSendWindowTimes,
  resolveResume,
  renderEmail,
  getSafeSettings,
  getProfileNames,
  saveUploadedPdf,
  todayKey
} = require("./lib/store");
const { sendSmtpEmail, verifySmtpConnection } = require("./lib/smtp");
const { sendBrevoEmail, verifyBrevoApiKey } = require("./lib/brevo");
const { checkGmailReplies } = require("./lib/imap");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const APP_USERNAME = String(process.env.APP_USERNAME || "admin").trim();
const APP_PASSWORD = String(process.env.APP_PASSWORD || "");
const SESSION_COOKIE = "rs_session";
const SESSION_SECRET = process.env.SESSION_SECRET ||
  crypto.createHash("sha256").update("referral-studio:" + APP_USERNAME + ":" + APP_PASSWORD).digest("hex");
const PUBLIC_DIR = path.join(__dirname, "public");

function isAuthRequired(db) {
  if (APP_PASSWORD) return true;
  const users = db && Array.isArray(db.users) ? db.users : [];
  return users.length > 0;
}

function parseCookies(req) {
  const header = String(req.headers.cookie || "");
  const out = {};
  header.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

function signSession(username, exp) {
  const payload = Buffer.from(JSON.stringify({ u: String(username || APP_USERNAME), e: exp }), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

function getSessionUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  const a = Buffer.from(sig || "", "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!Number.isFinite(data.e) || Date.now() > data.e) return null;
    return String(data.u || APP_USERNAME);
  } catch {
    return null;
  }
}

function isAuthenticated(req, db) {
  if (!isAuthRequired(db)) return true;
  return Boolean(getSessionUser(req));
}

function safePasswordEqual(input, expected) {
  const a = crypto.createHash("sha256").update(String(input || "")).digest();
  const b = crypto.createHash("sha256").update(String(expected || "")).digest();
  return crypto.timingSafeEqual(a, b);
}

// Per-contact in-flight lock to prevent duplicate sends from concurrent manual + scheduler calls
const inFlightContactIds = new Set();

// Per-IP sliding-window login rate limiter (max 5 failed attempts per 15 min)
const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_FAILS = 5;

function getClientIp(req) {
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return fwd || req.socket.remoteAddress || "unknown";
}

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const list = (loginAttempts.get(ip) || []).filter((t) => now - t < LOGIN_WINDOW_MS);
  loginAttempts.set(ip, list);
  return list.length < LOGIN_MAX_FAILS;
}

function recordLoginFailure(ip) {
  const now = Date.now();
  const list = (loginAttempts.get(ip) || []).filter((t) => now - t < LOGIN_WINDOW_MS);
  list.push(now);
  loginAttempts.set(ip, list);
}

// Built-in background scheduler state (zero dependency on Apps Script / Google Sheets)
const SCHEDULER_STATE = {
  running: false,
  lastRunAt: null,
  nextRunAt: null,
  lastResult: ""
};

function getSchedulerIntervalMs(db) {
  const allowed = [1, 5, 10, 15, 30];
  const val = Math.floor(getSettingNum(db, "Scheduler Interval Minutes", 15));
  const mins = allowed.includes(val) ? val : 15;
  return mins * 60 * 1000;
}

function isContactDueNow(contact, nowMs) {
  if (!contact.scheduledAt) return true;
  const ts = new Date(contact.scheduledAt).getTime();
  if (!Number.isFinite(ts)) return true;
  return nowMs >= ts;
}

async function runSchedulerTick(reason = "AUTO") {
  if (SCHEDULER_STATE.running) {
    return { ok: false, error: "Scheduler tick is already running." };
  }
  SCHEDULER_STATE.running = true;
  const nowMs = Date.now();
  SCHEDULER_STATE.lastRunAt = new Date(nowMs).toISOString();

  try {
    const db = loadDb();
    const enabled = getSettingBool(db, "Scheduler Enabled", false);
    const intervalMs = getSchedulerIntervalMs(db);
    SCHEDULER_STATE.nextRunAt = new Date(nowMs + intervalMs).toISOString();

    if (reason === "AUTO" && !enabled) {
      SCHEDULER_STATE.lastResult = "Paused (Scheduler Enabled = NO)";
      return { ok: true, skipped: true, message: SCHEDULER_STATE.lastResult };
    }

    if (!isWithinSendWindow(db)) {
      const win = getSendWindowTimes(db);
      SCHEDULER_STATE.lastResult = `Outside send window (${win.startTime}–${win.endTime})`;
      addLog(db, { action: "SCHEDULER_TICK", result: "SKIPPED", details: SCHEDULER_STATE.lastResult });
      saveDb(db);
      return { ok: true, skipped: true, message: SCHEDULER_STATE.lastResult };
    }

    const quota = getDailyQuota(db);
    if (quota.blocked || quota.used >= quota.budget) {
      SCHEDULER_STATE.lastResult = quota.blocked ? "Quota circuit breaker active" : `Daily budget reached (${quota.used}/${quota.budget})`;
      addLog(db, { action: "SCHEDULER_TICK", result: "SKIPPED", details: SCHEDULER_STATE.lastResult });
      saveDb(db);
      return { ok: true, skipped: true, message: SCHEDULER_STATE.lastResult };
    }

    let fuSent = 0, initSent = 0, repliesFound = 0;

    // 0. Automatic Gmail IMAP reply check (isolated so errors never block sending)
    if (getSettingBool(db, "Auto Reply Check Enabled", true)) {
      const smtpUser = getSetting(db, "SMTP User", "") || getSetting(db, "My Email", "");
      const smtpPass = getSetting(db, "SMTP App Password", "");
      const pendingReply = db.contacts.filter((c) => c.emailStatus === "SENT" && c.replyStatus !== "REPLIED");
      if (smtpUser && smtpPass && pendingReply.length > 0) {
        try {
          const rep = await checkGmailReplies({ user: smtpUser, pass: smtpPass, contacts: pendingReply, maxChecks: 10 });
          const nowIso = new Date().toISOString();
          const freshDb = loadDb();
          for (const rid of rep.repliedIds) {
            const target = freshDb.contacts.find((c) => c.id === rid);
            if (target && target.replyStatus !== "REPLIED") {
              target.replyStatus = "REPLIED";
              target.repliedAt = target.repliedAt || nowIso;
              repliesFound++;
              addLog(freshDb, { action: "AUTO_REPLY_DETECTED", contactId: target.id, company: target.company, role: target.role, email: target.email, result: "OK", details: "Reply found in Gmail INBOX; follow-ups stopped." });
            }
          }
          if (repliesFound > 0) saveDb(freshDb);
        } catch (imapErr) {
          const freshDb = loadDb();
          addLog(freshDb, { action: "CHECK_REPLIES", result: "SKIPPED", error: imapErr.message, details: "IMAP reply check skipped; scheduler continued." });
          saveDb(freshDb);
        }
      }
    }

    // 1. Due Follow-ups
    const fuCap = Math.min(2, Math.max(1, Math.floor(getSettingNum(db, "Max Follow-ups Per Run", 2))));
    const fu1Days = getSettingNum(db, "Follow-up 1 Days", 7);
    const fu2Days = getSettingNum(db, "Follow-up 2 Days", 3);
    const allowFu1 = getSettingBool(db, "Send Follow-up 1", true);
    const allowFu2 = getSettingBool(db, "Send Follow-up 2", true);
    let fuAttempted = 0;

    for (const c of db.contacts) {
      if (fuAttempted >= fuCap) break;
      if (c.emailStatus !== "SENT" || c.replyStatus === "REPLIED") continue;
      let stage = "";
      if (allowFu1 && c.followUp1 === "Yes" && !c.followUp1SentAt && c.sentAt) {
        if ((nowMs - new Date(c.sentAt).getTime()) / 86400000 >= fu1Days) stage = "FOLLOW_UP_1";
      } else if (allowFu2 && c.followUp2 === "Yes" && c.followUp1SentAt && !c.followUp2SentAt) {
        if ((nowMs - new Date(c.followUp1SentAt).getTime()) / 86400000 >= fu2Days) stage = "FOLLOW_UP_2";
      }
      if (!stage) continue;
      fuAttempted++;
      const r = await processSendOne(c.id, stage);
      if (r.ok) fuSent++;
    }

    // 2. Queued & due Initial Emails (honors optional per-contact scheduledAt)
    const initCap = Math.min(3, Math.max(1, Math.floor(getSettingNum(db, "Max Initial Emails Per Run", 3))));
    const retryEnabled = getSettingBool(db, "Retry Failed Emails", true);
    let initAttempted = 0;

    for (const c of db.contacts) {
      if (initAttempted >= initCap) break;
      if (c.send !== "Yes" || c.emailStatus === "SENT") continue;
      if (!isContactDueNow(c, nowMs)) continue;
      if (c.emailStatus === "FAILED" && (!retryEnabled || !isRetryAllowed(db, `INITIAL:${c.id}`))) continue;
      initAttempted++;
      const r = await processSendOne(c.id, "INITIAL");
      if (r.ok) initSent++;
    }

    SCHEDULER_STATE.lastResult = `Tick OK — Initial: ${initSent}/${initAttempted}, Follow-ups: ${fuSent}/${fuAttempted}, Replies: ${repliesFound}`;
    const finalDb = loadDb();
    addLog(finalDb, { action: "SCHEDULER_TICK", result: "OK", details: SCHEDULER_STATE.lastResult });
    saveDb(finalDb);
    return { ok: true, initialSent: initSent, followUpsSent: fuSent, message: SCHEDULER_STATE.lastResult };
  } catch (err) {
    SCHEDULER_STATE.lastResult = "Error: " + String(err && err.message || err);
    return { ok: false, error: SCHEDULER_STATE.lastResult };
  } finally {
    SCHEDULER_STATE.running = false;
  }
}

// Poll every 30s so setting changes take effect immediately without restarting
setInterval(() => {
  const db = loadDb();
  if (!getSettingBool(db, "Scheduler Enabled", false)) {
    SCHEDULER_STATE.nextRunAt = null;
    return;
  }
  if (!SCHEDULER_STATE.nextRunAt || Date.now() >= new Date(SCHEDULER_STATE.nextRunAt).getTime()) {
    runSchedulerTick("AUTO");
  }
}, 30 * 1000).unref();

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 16 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        return reject(new Error("Request body too large."));
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON request body."));
      }
    });
    req.on("error", reject);
  });
}

function buildBootstrap(db, currentUser = null) {
  const quota = getDailyQuota(db);
  const dryRun = getSettingBool(db, "Dry Run", true);
  const withinWindow = isWithinSendWindow(db);
  const maxInitial = Math.min(3, Math.max(1, Math.floor(getSettingNum(db, "Max Initial Emails Per Run", 3))));
  const maxFollowUps = Math.min(2, Math.max(1, Math.floor(getSettingNum(db, "Max Follow-ups Per Run", 2))));
  const fu1Days = getSettingNum(db, "Follow-up 1 Days", 7);
  const fu2Days = getSettingNum(db, "Follow-up 2 Days", 3);
  const provider = getSetting(db, "Email Provider", "SMTP").trim().toUpperCase();
  const brevoReady = Boolean(getSetting(db, "Brevo API Key", ""));
  const smtpReady = Boolean(getSetting(db, "SMTP User", "") && getSetting(db, "SMTP App Password", ""));
  const smtpConfigured = provider === "BREVO" ? brevoReady : (smtpReady || brevoReady);

  const now = Date.now();
  let sent = 0, notSent = 0, failed = 0, replied = 0, queued = 0, followUpsDue = 0;
  for (const c of db.contacts) {
    if (c.emailStatus === "SENT") sent++;
    else if (c.emailStatus === "FAILED") failed++;
    else notSent++;
    if (c.replyStatus === "REPLIED") replied++;
    if (c.send === "Yes" && c.emailStatus !== "SENT") queued++;
    if (c.emailStatus === "SENT" && c.replyStatus !== "REPLIED") {
      if (c.followUp1 === "Yes" && !c.followUp1SentAt && c.sentAt) {
        const days = (now - new Date(c.sentAt).getTime()) / 86400000;
        if (days >= fu1Days) followUpsDue++;
      } else if (c.followUp2 === "Yes" && c.followUp1SentAt && !c.followUp2SentAt) {
        const days = (now - new Date(c.followUp1SentAt).getTime()) / 86400000;
        if (days >= fu2Days) followUpsDue++;
      }
    }
  }

  const winTimes = getSendWindowTimes(db);
  return {
    version: db.updatedAt || "",
    status: {
      authEnabled: isAuthRequired(db),
      currentUser: currentUser || null,
      storageMode: isRemoteDbEnabled() ? "supabase" : "local",
      dryRun,
      withinWindow,
      sendWindow: `${winTimes.startTime}–${winTimes.endTime}`,
      allowManualOutsideWindow: getSettingBool(db, "Allow Manual Send Outside Window", true),
      timezone: getSetting(db, "Timezone", "Asia/Kolkata"),
      smtpConfigured,
      scheduler: {
        enabled: getSettingBool(db, "Scheduler Enabled", false),
        intervalMinutes: Math.max(1, Math.floor(getSettingNum(db, "Scheduler Interval Minutes", 15))),
        running: SCHEDULER_STATE.running,
        lastRunAt: SCHEDULER_STATE.lastRunAt,
        nextRunAt: SCHEDULER_STATE.nextRunAt,
        lastResult: SCHEDULER_STATE.lastResult
      },
      quota,
      maxInitial,
      maxFollowUps,
      counts: {
        total: db.contacts.length,
        queued,
        sent,
        notSent,
        failed,
        replied,
        followUpsDue
      }
    },
    profiles: getProfileNames(db),
    contactTypes: CONTACT_TYPES,
    resumeTypes: RESUME_TYPES,
    contacts: db.contacts,
    settings: getSafeSettings(db),
    resumes: db.resumes,
    templates: db.templates,
    replyInsights: computeReplyInsights(db.contacts),
    logs: db.logs.slice(0, 100)
  };
}

function isRetryAllowed(db, key) {
  const last = db.retryTimestamps[key];
  if (!last) return true;
  const delayHours = Math.max(0, getSettingNum(db, "Retry Delay Hours", 4));
  return Date.now() - Number(last) >= delayHours * 3600000;
}

async function processSendOne(contactId, stage = "INITIAL", options = {}) {
  const isManual = Boolean(options && options.manual);
  const id = Number(contactId);
  if (inFlightContactIds.has(id)) {
    return { ok: false, error: "This contact is already being sent right now. Please wait." };
  }
  inFlightContactIds.add(id);

  try {
    const db = loadDb();
    const contact = db.contacts.find((x) => x.id === id);
    if (!contact) return { ok: false, error: "Contact not found." };

    const isInitial = stage === "INITIAL";
    if (isInitial && contact.emailStatus === "SENT") {
      return { ok: false, error: "This contact is already marked SENT." };
    }
    if (!isInitial && contact.replyStatus === "REPLIED") {
      return { ok: false, error: "Contact has already replied; follow-up skipped." };
    }
    const allowManualOutside = getSettingBool(db, "Allow Manual Send Outside Window", true);
    if (!isWithinSendWindow(db) && !(isManual && allowManualOutside)) {
      const win = getSendWindowTimes(db);
      return { ok: false, error: `Outside sending window (${win.startTime} – ${win.endTime} ${getSetting(db, "Timezone", "Asia/Kolkata")}). Enable "Allow Manual Send Outside Window" in Settings to send now.` };
    }
    if (isInitial && !getSettingBool(db, "Send Initial Emails", true)) {
      return { ok: false, error: "Send Initial Emails is disabled in RC Settings." };
    }

    const validation = validateContact(db, contact);
    if (!validation.ok) {
      addLog(db, {
        action: stage,
        contactId: contact.id,
        company: contact.company,
        role: contact.role,
        email: contact.email,
        result: "SKIPPED",
        error: validation.errors.join("; ")
      });
      saveDb(db);
      return { ok: false, error: validation.errors.join("; ") };
    }

    if (isInitial) {
      const key = contactKey(contact);
      const dup = db.contacts.find((other) => other.id !== contact.id && contactKey(other) === key);
      if (dup) {
        return { ok: false, error: `Duplicate Job + Email exists (contact #${dup.id}).` };
      }
    }

    const dryRun = getSettingBool(db, "Dry Run", true);
    const rendered = renderEmail(db, contact, stage);
    let resume = null;
    if (isInitial) {
      resume = resolveResume(db, contact);
    }

    if (dryRun) {
      addLog(db, {
        action: stage,
        contactId: contact.id,
        company: contact.company,
        role: contact.role,
        email: validation.email,
        result: "DRY_RUN",
        details: `Dry Run validated | Profile: ${rendered.templateProfile}` +
          (resume ? ` | Resume: ${resume.fileName} (${resume.source})` : "")
      });
      saveDb(db);
      return {
        ok: true,
        mode: "DRY_RUN",
        message: `Dry Run passed for ${validation.email}` +
          (resume ? ` with ${resume.fileName} (${resume.source})` : "") +
          `. Nothing was sent.`
      };
    }

    const quota = getDailyQuota(db);
    if (quota.blocked) {
      return { ok: false, error: "Daily quota circuit breaker is ACTIVE: " + (quota.blockedReason || "blocked today") };
    }
    if (quota.used >= quota.budget) {
      return { ok: false, error: `Daily send budget reached (${quota.used} / ${quota.budget}).` };
    }

    const provider = getSetting(db, "Email Provider", "SMTP").trim().toUpperCase();
    const brevoKey = getSetting(db, "Brevo API Key", "");
    const useBrevo = provider === "BREVO" || (!getSetting(db, "SMTP App Password", "") && Boolean(brevoKey));
    const smtpUser = getSetting(db, "SMTP User", "") || getSetting(db, "My Email", "");
    const smtpPass = getSetting(db, "SMTP App Password", "");
    const smtpHost = getSetting(db, "SMTP Host", "smtp.gmail.com");
    const smtpPort = Number(getSettingNum(db, "SMTP Port", 465));
    const fromName = getSetting(db, "My Name", "");
    const fromEmail = getSetting(db, "My Email", "") || smtpUser;

    const attachment = resume
      ? { fileName: resume.fileName, mimeType: "application/pdf", buffer: await readPdfBuffer(resume.storedName) }
      : null;
    if (resume && (!attachment || !attachment.buffer)) {
      return { ok: false, error: `Resume file "${resume.fileName}" could not be loaded from storage.` };
    }

    try {
      const result = useBrevo
        ? await sendBrevoEmail({
            apiKey: brevoKey,
            fromName,
            fromEmail,
            toEmail: validation.email,
            subject: rendered.subject,
            plainBody: rendered.plainBody,
            htmlBody: rendered.htmlBody,
            attachment,
            inReplyTo: !isInitial ? contact.messageId : undefined,
            references: !isInitial ? contact.messageId : undefined
          })
        : await sendSmtpEmail({
            host: smtpHost,
            port: smtpPort,
            user: smtpUser,
            pass: smtpPass,
            fromName,
            fromEmail,
            toEmail: validation.email,
            subject: rendered.subject,
            plainBody: rendered.plainBody,
            htmlBody: rendered.htmlBody,
            attachment,
            inReplyTo: !isInitial ? contact.messageId : undefined,
            references: !isInitial ? contact.messageId : undefined
          });

      // Reload fresh DB immediately before persisting so concurrent edits are never lost
      const freshDb = loadDb();
      const freshContact = freshDb.contacts.find((x) => x.id === id);
      const freshQuota = getDailyQuota(freshDb);
      freshDb.quota.count = freshQuota.used + 1;
      const nowIso = new Date().toISOString();
      if (freshContact) {
        if (isInitial) {
          freshContact.send = "Yes";
          freshContact.emailStatus = "SENT";
          freshContact.sentAt = nowIso;
          freshContact.messageId = result.messageId;
          freshContact.initialSubject = rendered.subject;
          freshContact.replyStatus = freshContact.replyStatus || "No Reply";
          freshContact.followUp1 = "Yes";
          freshContact.followUp2 = "Yes";
        } else if (stage === "FOLLOW_UP_1") {
          freshContact.followUp1SentAt = nowIso;
        } else if (stage === "FOLLOW_UP_2") {
          freshContact.followUp2SentAt = nowIso;
        }
      }
      delete freshDb.retryTimestamps[`${stage}:${id}`];

      addLog(freshDb, {
        action: stage,
        contactId: id,
        company: contact.company,
        role: contact.role,
        email: validation.email,
        result: "SENT",
        details: `Message-ID: ${result.messageId} | Profile: ${rendered.templateProfile}` +
          (resume ? ` | Resume: ${resume.fileName}` : "")
      });
      saveDb(freshDb);
      return {
        ok: true,
        mode: "SENT",
        message: `Sent ${stage} to ${validation.email}` + (resume ? ` with ${resume.fileName}` : "") + "."
      };
    } catch (err) {
      const msg = String(err && err.message || err);
      const freshDb = loadDb();
      const freshContact = freshDb.contacts.find((x) => x.id === id);
      if (/quota|rate limit|daily limit|too many|limit exceeded/i.test(msg)) {
        freshDb.quota.blockedDate = todayKey(freshDb);
        freshDb.quota.blockedReason = msg.slice(0, 300);
      }
      if (isInitial && freshContact) freshContact.emailStatus = "FAILED";
      freshDb.retryTimestamps[`${stage}:${id}`] = Date.now();
      addLog(freshDb, {
        action: stage,
        contactId: id,
        company: contact.company,
        role: contact.role,
        email: validation.email,
        result: "FAILED",
        error: msg
      });
      saveDb(freshDb);
      return { ok: false, error: msg };
    }
  } finally {
    inFlightContactIds.delete(id);
  }
}

function answerLocalQuestion(db, question) {
  const q = String(question || "").trim().toLowerCase();
  const boot = buildBootstrap(db);
  const st = boot.status;
  const c = st.counts;
  const contacts = db.contacts || [];
  const ri = boot.replyInsights || {};
  const tz = getSetting(db, "Timezone", "Asia/Kolkata");
  const startH = getSettingNum(db, "Send Window Start Hour", 10);
  const endH = getSettingNum(db, "Send Window End Hour", 17);
  const folders = [...new Set((db.templates || []).map((t) => t.profile || "General"))];

  // Check if user asks about a specific company in their pipeline
  const companyMatch = contacts.find((x) => {
    const co = String(x.company || "").trim().toLowerCase();
    return co.length >= 3 && q.includes(co);
  });
  if (companyMatch && !/summary|overview|how many total/.test(q)) {
    const coLower = companyMatch.company.toLowerCase();
    const rows = contacts.filter((x) => String(x.company || "").trim().toLowerCase() === coLower);
    const list = rows.slice(0, 8).map((r) =>
      `• ${r.contactName || "—"} (${r.contactType}) — ${r.email} · ${r.emailStatus}${r.replyStatus === "REPLIED" ? " · REPLIED" : ""}`
    ).join("\n");
    return `Found **${rows.length}** contact(s) at **${companyMatch.company}**:\n${list}${rows.length > 8 ? `\n…and ${rows.length - 8} more.` : ""}`;
  }

  if (/fail|error|bounce|retry/.test(q)) {
    const failed = contacts.filter((x) => x.emailStatus === "FAILED");
    if (!failed.length) return "You currently have **0 failed emails**. Everything looks clean!";
    const list = failed.slice(0, 8).map((f) => `• ${f.company} — ${f.email}`).join("\n");
    return `You have **${failed.length}** failed contact(s):\n${list}\n\nGo to **Activity Log** to see error details or click **Reset Retry Timers**.`;
  }

  if (/replied|reply rate|response|best (time|hour)/.test(q)) {
    const rate = c.sent ? ((c.replied / c.sent) * 100).toFixed(1) : "0.0";
    const avg = ri.avgResponseHours !== null && ri.avgResponseHours !== undefined
      ? (ri.avgResponseHours >= 24 ? `${(ri.avgResponseHours / 24).toFixed(1)} days` : `${ri.avgResponseHours} hrs`)
      : "waiting for replies";
    const best = ri.bestHour ? `${ri.bestHour.label} (${ri.bestHour.rate}% reply rate)` : "not enough sent data yet";
    return `**Reply Performance**\n• Replied: **${c.replied}** of **${c.sent}** sent (**${rate}%**)\n• Avg Response Time: **${avg}**\n• Best Send Hour: **${best}**\n\nTip: Click **Check Replies** in Pipeline (or enable **Auto Reply Check Enabled**) to detect Gmail replies automatically via IMAP.`;
  }

  if (/top compan|most contact|target compan/.test(q)) {
    const counts = {};
    contacts.forEach((x) => {
      const k = String(x.company || "").trim();
      if (k) counts[k] = (counts[k] || 0) + 1;
    });
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8);
    if (!top.length) return "Your pipeline is empty — add or bulk-import contacts first.";
    return `**Top Target Companies**\n` + top.map(([name, n]) => `• **${name}**: ${n} contact${n === 1 ? "" : "s"}`).join("\n");
  }

  if (/resume|pdf|upload|analyst|scientist/.test(q)) {
    const r = db.resumes || {};
    const line = (label, meta) => `• **${label}:** ${meta ? `Ready (${meta.originalName})` : "Missing — upload in Resumes tab"}`;
    return `**Resume Library Status**\n${line("Data Analyst", r.DATA_ANALYST)}\n${line("Data Scientist", r.DATA_SCIENTIST)}\n${line("Default Fallback", r.DEFAULT)}\n\nSet each contact's **Resume Type** to \`DATA ANALYST\`, \`DATA SCIENTIST\`, \`CUSTOM\`, or leave blank to use Default.`;
  }

  if (/template|folder|follow[- ]?up/.test(q)) {
    return `**Templates & Follow-ups**\n• Folders: **${folders.join(", ")}** (${(db.templates || []).length} templates total)\n• Follow-up 1: after **${getSettingNum(db, "Follow-up 1 Days", 7)} days**\n• Follow-up 2: after **${getSettingNum(db, "Follow-up 2 Days", 3)} days** after FU1\n• Due right now: **${c.followUpsDue}** follow-up(s)\n\nOpen **Templates** → **+ New Folder / Template** to create custom folders or edit Initial / Follow-up 1 / Follow-up 2 copy.`;
  }

  if (/smtp|app password|gmail|setup|check my setup|config|setting/.test(q)) {
    return `**Setup Checklist**\n• Mode: **${st.dryRun ? "Dry Run (safe test)" : "Live Send"}**\n• Gmail SMTP: **${st.smtpConfigured ? "Configured & Ready" : "Not set yet"}**\n• Scheduler: **${st.scheduler.enabled ? `ON (every ${st.scheduler.intervalMinutes} min)` : "OFF"}**\n• Send Window: **${startH}:00–${endH}:00 ${tz}** (${st.withinWindow ? "Open now" : "Closed now"})\n• Storage: **${st.storageMode === "supabase" ? "Supabase Cloud DB (persistent)" : "Local JSON"}**\n\nTo get a Gmail App Password: Google Account → Security → **2-Step Verification ON** → **App passwords** → create for *Referral Studio*.`;
  }

  if (/bulk|paste|csv|excel|sheet|import|how to add/.test(q)) {
    return `**How to Add Contacts**\n• **One contact:** Click **+ Add Contact** in the Pipeline top bar.\n• **Bulk from Sheets/Excel:** Open **Add & Bulk Import → Bulk Paste (Sheets / CSV)**, pick your column format (\`Simple\`, \`Full Sheet A–S\`, or \`Contacts only\`), paste rows, check green **Valid** tags, and click **Import**.\n• **Backup:** Click **Export CSV** in Pipeline anytime to download all contacts.`;
  }

  if (/budget|limit|quota|cap|window|schedule|when|time/.test(q)) {
    return `**Limits & Schedule**\n• Daily Budget: **${st.quota.used} / ${st.quota.budget}** used today (${st.quota.blocked ? "BLOCKED by circuit breaker" : "OK"})\n• Per-run caps: **${st.maxInitial} initial**, **${st.maxFollowUps} follow-ups**\n• Send Window: **${startH}:00–${endH}:00 ${tz}** (${st.withinWindow ? "currently OPEN" : "currently CLOSED"})\n• Scheduler: **${st.scheduler.enabled ? `ON (${st.scheduler.intervalMinutes}m)` : "OFF"}**\n• Gmail's own limit: ~**500 emails/24h** (personal \`@gmail.com\`) or **2,000/24h** (Google Workspace).`;
  }

  if (/summary|status|pipeline|how many|count|due|today|overview/.test(q) || q.length < 18) {
    const sentPct = c.total ? ((c.sent / c.total) * 100).toFixed(1) : "0.0";
    return `**Live Pipeline Summary**\n• Total Contacts: **${c.total}**\n• Queued (ready to send): **${c.queued}**\n• Sent: **${c.sent}** (${sentPct}%)\n• Not Sent: **${c.notSent}**\n• Failed: **${c.failed}**\n• Replied: **${c.replied}**\n• Follow-ups Due: **${c.followUpsDue}**\n• Daily Budget: **${st.quota.used} / ${st.quota.budget}**\n• Mode: **${st.dryRun ? "Dry Run" : "Live Send"}** · Window: **${st.withinWindow ? "Open" : "Closed"} (${tz})**\n\nAsk me about any **company**, **failed sends**, **resumes**, **templates**, **reply rate**, **limits**, or **how-to steps**!`;
  }

  return `I answered using your live local app data. Here's your quick snapshot:\n• **${c.total}** total contacts · **${c.queued}** queued · **${c.sent}** sent · **${c.replied}** replied · **${c.followUpsDue}** follow-ups due\n• Budget: **${st.quota.used}/${st.quota.budget}** · SMTP: **${st.smtpConfigured ? "Ready" : "Not set"}** · Mode: **${st.dryRun ? "Dry Run" : "Live Send"}**\n\nFor open-ended AI answers (like writing custom emails or interview prep), add a free **Gemini API Key** in **Settings → AI Assistant**.`;
}

async function askGeminiAssistant(apiKey, db, question, history = []) {
  const boot = buildBootstrap(db);
  const st = boot.status;
  const c = st.counts;
  const folders = [...new Set((db.templates || []).map((t) => t.profile || "General"))];
  const systemPrompt = [
    "You are the built-in assistant for Referral Studio, a personal job referral outreach web app.",
    "Be concise, practical, and honest. Never fabricate data.",
    `Live workspace snapshot: total=${c.total}, queued=${c.queued}, sent=${c.sent}, notSent=${c.notSent}, failed=${c.failed}, replied=${c.replied}, followUpsDue=${c.followUpsDue}, dailyBudget=${st.quota.used}/${st.quota.budget}, dryRun=${st.dryRun}, smtpConfigured=${st.smtpConfigured}, schedulerEnabled=${st.scheduler.enabled}, intervalMin=${st.scheduler.intervalMinutes}, withinSendWindow=${st.withinWindow}, timezone=${getSetting(db, "Timezone", "Asia/Kolkata")}, storageMode=${st.storageMode}, templateFolders=[${folders.join(", ")}], resumesReady={DA:${Boolean(db.resumes.DATA_ANALYST)},DS:${Boolean(db.resumes.DATA_SCIENTIST)},Default:${Boolean(db.resumes.DEFAULT)}}.`
  ].join("\n");

  const contents = [];
  for (const h of (history || []).slice(-6)) {
    contents.push({
      role: h.role === "assistant" ? "model" : "user",
      parts: [{ text: String(h.text || "").slice(0, 1500) }]
    });
  }
  contents.push({ role: "user", parts: [{ text: String(question || "").slice(0, 2000) }] });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.4, maxOutputTokens: 600 }
    })
  });
  if (!res.ok) {
    throw new Error(`Gemini API error (${res.status})`);
  }
  const data = await res.json();
  const text = data && data.candidates && data.candidates[0] &&
    data.candidates[0].content && data.candidates[0].content.parts &&
    data.candidates[0].content.parts.map((p) => p.text || "").join("").trim();
  if (!text) throw new Error("Empty response from Gemini API.");
  return text;
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = urlObj.pathname;
  const method = req.method;

  try {
    // Public health check for cloud hosts (Render / Railway)
    if (method === "GET" && pathname === "/api/health") {
      return sendJson(res, 200, { ok: true, time: new Date().toISOString() });
    }

    // Public PWA assets so phones can install the app cleanly
    if (method === "GET" && (pathname === "/manifest.json" || pathname === "/sw.js" || pathname === "/icon.svg")) {
      const mimeMap = {
        "/manifest.json": "application/manifest+json; charset=utf-8",
        "/sw.js": "application/javascript; charset=utf-8",
        "/icon.svg": "image/svg+xml"
      };
      const file = fs.readFileSync(path.join(PUBLIC_DIR, pathname.slice(1)));
      res.writeHead(200, { "Content-Type": mimeMap[pathname], "Cache-Control": "no-cache" });
      return res.end(file);
    }

    // Auth endpoints (username + password + rate limiting)
    if (method === "POST" && pathname === "/api/auth/login") {
      const db = loadDb();
      if (!isAuthRequired(db)) return sendJson(res, 200, { ok: true, username: "local" });
      const clientIp = getClientIp(req);
      if (!checkLoginRateLimit(clientIp)) {
        return sendJson(res, 429, { ok: false, error: "Too many failed login attempts. Try again in 15 minutes." });
      }
      const body = await readJsonBody(req);
      const inputUser = String(body.username || "").trim();
      const inputPass = String(body.password || "");
      let matchedUser = null;

      // Check stored users (scrypt hashed)
      if (Array.isArray(db.users) && db.users.length > 0) {
        const u = db.users.find((x) => x.username.toLowerCase() === inputUser.toLowerCase());
        if (u && verifyPassword(inputPass, u.passwordHash)) matchedUser = u.username;
      }
      // Check env APP_USERNAME / APP_PASSWORD
      if (!matchedUser && APP_PASSWORD) {
        const envUserOk = !APP_USERNAME || inputUser.toLowerCase() === APP_USERNAME.toLowerCase();
        if (envUserOk && safePasswordEqual(inputPass, APP_PASSWORD)) matchedUser = APP_USERNAME || "admin";
      }

      if (!matchedUser) {
        recordLoginFailure(clientIp);
        return sendJson(res, 401, { ok: false, error: "Invalid username or password." });
      }
      loginAttempts.delete(clientIp);
      const exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
      const token = signSession(matchedUser, exp);
      const secureFlag = req.headers["x-forwarded-proto"] === "https" ? "; Secure" : "";
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${7 * 86400}${secureFlag}`
      });
      return res.end(JSON.stringify({ ok: true, username: matchedUser }));
    }

    if (method === "POST" && pathname === "/api/auth/logout") {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`
      });
      return res.end(JSON.stringify({ ok: true }));
    }

    const reqDb = loadDb();

    // Static frontend (shows login screen if auth is enabled and not signed in)
    if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      if (!isAuthenticated(req, reqDb)) {
        const loginHtml = fs.readFileSync(path.join(PUBLIC_DIR, "login.html"), "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        return res.end(loginHtml);
      }
      const html = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html);
    }

    // Require session for all remaining API routes and uploaded PDFs
    if (!isAuthenticated(req, reqDb)) {
      return sendJson(res, 401, { ok: false, error: "Authentication required." });
    }

    // Lightweight version endpoint for automatic cross-device sync polling
    if (method === "GET" && pathname === "/api/version") {
      return sendJson(res, 200, { version: reqDb.updatedAt || "", storageMode: isRemoteDbEnabled() ? "supabase" : "local" });
    }

    // Serve uploaded PDF safely (local disk or Supabase fallback)
    if (method === "GET" && pathname.startsWith("/uploads/")) {
      const safeName = path.basename(decodeURIComponent(pathname.slice("/uploads/".length)));
      const buf = await readPdfBuffer(safeName);
      if (!buf) return sendJson(res, 404, { ok: false, error: "File not found." });
      res.writeHead(200, {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${safeName}"`
      });
      return res.end(buf);
    }

    // Built-in Referral Studio Chatbot (answers live app questions locally or via optional Gemini API)
    if (method === "POST" && pathname === "/api/chat") {
      const body = await readJsonBody(req);
      const question = String(body.message || "").trim();
      if (!question) return sendJson(res, 400, { ok: false, error: "Please enter a question." });
      const db = loadDb();
      const apiKey = getSetting(db, "Gemini API Key", "");
      if (apiKey) {
        try {
          const reply = await askGeminiAssistant(apiKey, db, question, body.history);
          return sendJson(res, 200, { ok: true, mode: "gemini", reply });
        } catch (err) {
          const fallback = answerLocalQuestion(db, question);
          return sendJson(res, 200, { ok: true, mode: "local", reply: fallback + `\n\n*(Gemini unavailable: ${err.message})*` });
        }
      }
      return sendJson(res, 200, { ok: true, mode: "local", reply: answerLocalQuestion(db, question) });
    }

    // Bootstrap
    if (method === "GET" && pathname === "/api/bootstrap") {
      const db = loadDb();
      return sendJson(res, 200, buildBootstrap(db, getSessionUser(req)));
    }

    // Add single contact
    if (method === "POST" && pathname === "/api/contacts") {
      const body = await readJsonBody(req);
      const db = loadDb();
      const contact = {
        id: db.nextContactId++,
        jobUrl: String(body.jobUrl || "").trim(),
        company: String(body.company || "").trim(),
        role: String(body.role || "").trim(),
        contactName: String(body.contactName || "").trim(),
        contactType: normalizeContactType(body.contactType),
        email: normalizeEmail(body.email),
        send: String(body.send || "No").toUpperCase() === "YES" ? "Yes" : "No",
        emailStatus: "NOT SENT",
        sentAt: "",
        messageId: "",
        initialSubject: "",
        replyStatus: "",
        followUp1: "",
        followUp1SentAt: "",
        followUp2: "",
        followUp2SentAt: "",
        notes: String(body.notes || "").trim(),
        templateProfile: String(body.templateProfile || "AUTO").trim() || "AUTO",
        resumeType: normalizeResumeType(body.resumeType),
        scheduledAt: String(body.scheduledAt || "").trim(),
        customResume: null,
        createdAt: new Date().toISOString()
      };

      const v = validateContact(db, contact);
      if (!v.ok) return sendJson(res, 400, { ok: false, error: v.errors.join("; ") });

      const key = contactKey(contact);
      if (db.contacts.some((c) => contactKey(c) === key)) {
        return sendJson(res, 409, { ok: false, error: "Duplicate Job + Email already exists." });
      }

      db.contacts.unshift(contact);
      addLog(db, {
        action: "ADD_CONTACT",
        contactId: contact.id,
        company: contact.company,
        role: contact.role,
        email: contact.email,
        result: "OK",
        details: "Added via website form."
      });
      saveDb(db);
      return sendJson(res, 201, { ok: true, contact });
    }

    // Bulk import contacts
    if (method === "POST" && pathname === "/api/contacts/bulk") {
      const body = await readJsonBody(req);
      const rows = Array.isArray(body.rows) ? body.rows : [];
      const skipDuplicates = body.skipDuplicates !== false;
      if (!rows.length) return sendJson(res, 400, { ok: false, error: "No rows provided." });

      const db = loadDb();
      const seen = new Set(db.contacts.map((c) => contactKey(c)));
      let added = 0, skipped = 0;
      const details = [];

      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        const contact = {
          id: db.nextContactId,
          jobUrl: String(r.jobUrl || "").trim(),
          company: String(r.company || "").trim(),
          role: String(r.role || "").trim(),
          contactName: String(r.contactName || "").trim(),
          contactType: normalizeContactType(r.contactType),
          email: normalizeEmail(r.email),
          send: String(r.send || "No").toUpperCase() === "YES" ? "Yes" : "No",
          emailStatus: "NOT SENT",
          sentAt: "",
          messageId: "",
          initialSubject: "",
          replyStatus: "",
          followUp1: "",
          followUp1SentAt: "",
          followUp2: "",
          followUp2SentAt: "",
          notes: String(r.notes || "").trim(),
          templateProfile: String(r.templateProfile || "AUTO").trim() || "AUTO",
          resumeType: normalizeResumeType(r.resumeType),
          customResume: null,
          createdAt: new Date().toISOString()
        };

        const v = validateContact(db, contact);
        if (!v.ok) {
          skipped++;
          details.push({ index: i + 1, email: contact.email, status: "INVALID", reason: v.errors.join("; ") });
          continue;
        }
        const key = contactKey(contact);
        if (skipDuplicates && seen.has(key)) {
          skipped++;
          details.push({ index: i + 1, email: contact.email, status: "DUPLICATE", reason: "Duplicate Job + Email" });
          continue;
        }
        seen.add(key);
        db.nextContactId++;
        db.contacts.push(contact);
        added++;
        details.push({ index: i + 1, email: contact.email, status: "ADDED", reason: "OK" });
      }

      addLog(db, {
        action: "BULK_IMPORT",
        result: "OK",
        details: `Added: ${added} | Skipped: ${skipped}`
      });
      saveDb(db);
      return sendJson(res, 200, { ok: true, added, skipped, details });
    }

    // One-click full JSON backup download (contacts, templates, resumes metadata, settings without secrets)
    if (method === "GET" && pathname === "/api/backup.json") {
      const db = loadDb();
      const backup = {
        exportedAt: new Date().toISOString(),
        contacts: db.contacts,
        templates: db.templates,
        resumes: db.resumes,
        settings: getSafeSettings(db),
        logs: db.logs
      };
      const filename = `referral-studio-backup-${todayKey(db)}.json`;
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store"
      });
      return res.end(JSON.stringify(backup, null, 2));
    }

    // Multi-select bulk actions (queue, unqueue, set resumeType, set templateProfile, delete)
    if (method === "POST" && pathname === "/api/contacts/bulk-action") {
      const body = await readJsonBody(req);
      const ids = Array.isArray(body.ids) ? body.ids.map(Number).filter(Number.isFinite) : [];
      const action = String(body.action || "").trim().toUpperCase();
      if (!ids.length) return sendJson(res, 400, { ok: false, error: "No contacts selected." });
      const idSet = new Set(ids);
      const db = loadDb();
      let affected = 0;

      if (action === "DELETE") {
        const before = db.contacts.length;
        db.contacts = db.contacts.filter((c) => !idSet.has(c.id));
        affected = before - db.contacts.length;
      } else {
        for (const c of db.contacts) {
          if (!idSet.has(c.id)) continue;
          if (action === "QUEUE") c.send = "Yes";
          else if (action === "UNQUEUE") c.send = "No";
          else if (action === "SET_RESUME") c.resumeType = normalizeResumeType(body.value);
          else if (action === "SET_TEMPLATE") c.templateProfile = String(body.value || "AUTO").trim() || "AUTO";
          else if (action === "SET_STAGE") c.outcomeStage = String(body.value || "").trim();
          else return sendJson(res, 400, { ok: false, error: "Unknown bulk action: " + action });
          affected++;
        }
      }

      addLog(db, { action: "BULK_" + action, result: "OK", details: `Updated ${affected} selected contact(s)` });
      saveDb(db);
      return sendJson(res, 200, { ok: true, affected });
    }

    // One-click CSV export for backup & Excel / Power BI analysis
    if (method === "GET" && pathname === "/api/contacts/export.csv") {
      const db = loadDb();
      const csv = buildCsvExport(db.contacts);
      const filename = `referral-studio-contacts-${todayKey(db)}.csv`;
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store"
      });
      return res.end(csv);
    }

    // Manual Gmail IMAP reply detection check
    if (method === "POST" && pathname === "/api/replies/check") {
      const db = loadDb();
      const smtpUser = getSetting(db, "SMTP User", "") || getSetting(db, "My Email", "");
      const smtpPass = getSetting(db, "SMTP App Password", "");
      if (!smtpUser || !smtpPass) {
        return sendJson(res, 400, { ok: false, error: "Gmail SMTP/IMAP credentials are not configured in Settings." });
      }
      const pending = db.contacts.filter((c) => c.emailStatus === "SENT" && c.replyStatus !== "REPLIED");
      if (!pending.length) {
        return sendJson(res, 200, { ok: true, checked: 0, newlyReplied: 0, message: "No sent contacts awaiting replies." });
      }
      const result = await checkGmailReplies({ user: smtpUser, pass: smtpPass, contacts: pending, maxChecks: 25 });
      const nowIso = new Date().toISOString();
      let newlyReplied = 0;
      for (const rid of result.repliedIds) {
        const target = db.contacts.find((c) => c.id === rid);
        if (target && target.replyStatus !== "REPLIED") {
          target.replyStatus = "REPLIED";
          target.repliedAt = target.repliedAt || nowIso;
          newlyReplied++;
          addLog(db, { action: "AUTO_REPLY_DETECTED", contactId: target.id, company: target.company, role: target.role, email: target.email, result: "OK", details: "Detected via Gmail IMAP; follow-ups paused." });
        }
      }
      addLog(db, { action: "CHECK_REPLIES", result: "OK", details: `Checked: ${result.checked} | Newly replied: ${newlyReplied}` });
      saveDb(db);
      return sendJson(res, 200, {
        ok: true,
        checked: result.checked,
        newlyReplied,
        message: `Checked ${result.checked} sent contact(s) — ${newlyReplied} new repl${newlyReplied === 1 ? "y" : "ies"} detected.`
      });
    }

    // Delete all contacts (optional ?status=NOT_SENT|FAILED|SENT)
    if (method === "DELETE" && pathname === "/api/contacts") {
      const statusFilter = String(urlObj.searchParams.get("status") || "").trim().toUpperCase();
      const db = loadDb();
      const before = db.contacts.length;
      if (!statusFilter || statusFilter === "ALL") {
        db.contacts = [];
        db.retryTimestamps = {};
        db.nextContactId = 1;
      } else {
        db.contacts = db.contacts.filter((c) => {
          const st = String(c.emailStatus || "").toUpperCase();
          if (statusFilter === "NOT_SENT") return st === "SENT" || st === "FAILED";
          return st !== statusFilter;
        });
      }
      const deleted = before - db.contacts.length;
      addLog(db, {
        action: "DELETE_ALL_CONTACTS",
        result: "OK",
        details: `Deleted ${deleted} contact(s)` + (statusFilter && statusFilter !== "ALL" ? ` (filter: ${statusFilter})` : "")
      });
      saveDb(db);
      return sendJson(res, 200, { ok: true, deleted, remaining: db.contacts.length });
    }

    // Update or delete a single contact
    const contactMatch = pathname.match(/^\/api\/contacts\/(\d+)$/);
    if (contactMatch) {
      const id = Number(contactMatch[1]);
      const db = loadDb();
      const idx = db.contacts.findIndex((c) => c.id === id);
      if (idx === -1) return sendJson(res, 404, { ok: false, error: "Contact not found." });

      if (method === "PATCH") {
        const body = await readJsonBody(req);
        const c = { ...db.contacts[idx] };
        if (body.company !== undefined) c.company = String(body.company).trim();
        if (body.role !== undefined) c.role = String(body.role).trim();
        if (body.jobUrl !== undefined) c.jobUrl = String(body.jobUrl).trim();
        if (body.contactName !== undefined) c.contactName = String(body.contactName).trim();
        if (body.contactType !== undefined) c.contactType = normalizeContactType(body.contactType);
        if (body.email !== undefined) c.email = normalizeEmail(body.email);
        if (body.send !== undefined) c.send = String(body.send).toUpperCase() === "YES" ? "Yes" : "No";
        if (body.notes !== undefined) c.notes = String(body.notes).trim();
        if (body.templateProfile !== undefined) c.templateProfile = String(body.templateProfile).trim() || "AUTO";
        if (body.resumeType !== undefined) c.resumeType = normalizeResumeType(body.resumeType);
        if (body.scheduledAt !== undefined) c.scheduledAt = String(body.scheduledAt).trim();
        if (body.outcomeStage !== undefined) c.outcomeStage = String(body.outcomeStage).trim();
        if (body.replyStatus !== undefined) {
          c.replyStatus = String(body.replyStatus).trim();
          if (c.replyStatus.toUpperCase() === "REPLIED" && !c.repliedAt) c.repliedAt = new Date().toISOString();
          if (!c.replyStatus) c.repliedAt = "";
        }
        const v = validateContact(db, c);
        if (!v.ok) return sendJson(res, 400, { ok: false, error: v.errors.join("; ") });
        const key = contactKey(c);
        if (db.contacts.some((other) => other.id !== c.id && contactKey(other) === key)) {
          return sendJson(res, 409, { ok: false, error: "Another contact with the same Job + Email already exists." });
        }
        db.contacts[idx] = c;
        saveDb(db);
        return sendJson(res, 200, { ok: true, contact: c });
      }

      if (method === "DELETE") {
        const [removed] = db.contacts.splice(idx, 1);
        addLog(db, {
          action: "DELETE_CONTACT",
          contactId: id,
          company: removed.company,
          role: removed.role,
          email: removed.email,
          result: "OK"
        });
        saveDb(db);
        return sendJson(res, 200, { ok: true });
      }
    }

    // Preview email for a contact
    const previewMatch = pathname.match(/^\/api\/contacts\/(\d+)\/preview$/);
    if (method === "GET" && previewMatch) {
      const id = Number(previewMatch[1]);
      const stage = urlObj.searchParams.get("stage") || "INITIAL";
      const db = loadDb();
      const c = db.contacts.find((x) => x.id === id);
      if (!c) return sendJson(res, 404, { ok: false, error: "Contact not found." });

      const validation = validateContact(db, c);
      const warnings = validation.errors.slice();
      let resume = { source: "", fileName: "", storedName: "", error: "" };
      if (stage === "INITIAL") {
        try {
          const r = resolveResume(db, c);
          resume = { source: r.source, fileName: r.fileName, storedName: r.storedName, error: "" };
        } catch (err) {
          resume.error = err.message;
          warnings.push(err.message);
        }
      }
      if (getSettingBool(db, "Dry Run", true)) warnings.push("Dry Run is ON (no real email will be sent).");
      if (!isWithinSendWindow(db)) {
        const win = getSendWindowTimes(db);
        const allowMan = getSettingBool(db, "Allow Manual Send Outside Window", true);
        warnings.push(`Outside send window (${win.startTime}–${win.endTime} ${getSetting(db, "Timezone", "Asia/Kolkata")}).` + (allowMan ? " Manual send is allowed." : " Sending is paused."));
      }
      if (getDailyQuota(db).blocked) warnings.push("Daily quota circuit breaker is ACTIVE.");
      getCompanyCooldownWarnings(db, c).forEach((w) => warnings.push(w));

      const rendered = renderEmail(db, c, stage);
      return sendJson(res, 200, {
        ok: true,
        contactId: c.id,
        stage,
        to: normalizeEmail(c.email),
        company: c.company,
        role: c.role,
        resumeType: c.resumeType || "Default",
        resume,
        templateId: rendered.templateId,
        templateProfile: rendered.templateProfile,
        subject: rendered.subject,
        plainBody: rendered.plainBody,
        htmlBody: rendered.htmlBody,
        warnings
      });
    }

    // Send single email
    const sendMatch = pathname.match(/^\/api\/contacts\/(\d+)\/send$/);
    if (method === "POST" && sendMatch) {
      const id = Number(sendMatch[1]);
      const body = await readJsonBody(req);
      const stage = String(body.stage || "INITIAL").toUpperCase();
      const db = loadDb();
      const c = db.contacts.find((x) => x.id === id);
      if (!c) return sendJson(res, 404, { ok: false, error: "Contact not found." });
      const result = await processSendOne(id, stage, { manual: true });
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    // Batch send initial queued emails (respects cap)
    if (method === "POST" && pathname === "/api/send/batch") {
      const db = loadDb();
      const cap = Math.min(3, Math.max(1, Math.floor(getSettingNum(db, "Max Initial Emails Per Run", 3))));
      const retryEnabled = getSettingBool(db, "Retry Failed Emails", true);
      let attempted = 0, succeeded = 0;
      const results = [];

      for (const c of db.contacts) {
        if (attempted >= cap) break;
        if (c.send !== "Yes" || c.emailStatus === "SENT") continue;
        if (c.emailStatus === "FAILED" && (!retryEnabled || !isRetryAllowed(db, `INITIAL:${c.id}`))) continue;
        attempted++;
        const r = await processSendOne(c.id, "INITIAL");
        if (r.ok) succeeded++;
        results.push({ id: c.id, email: c.email, ...r });
      }

      return sendJson(res, 200, {
        ok: true,
        attempted,
        succeeded,
        message: attempted ? `Batch finished: ${succeeded}/${attempted} succeeded (cap: ${cap}).` : "No eligible queued contacts found.",
        results
      });
    }

    // Batch send due follow-ups
    if (method === "POST" && pathname === "/api/followups/run") {
      const db = loadDb();
      const cap = Math.min(2, Math.max(1, Math.floor(getSettingNum(db, "Max Follow-ups Per Run", 2))));
      const fu1Days = getSettingNum(db, "Follow-up 1 Days", 7);
      const fu2Days = getSettingNum(db, "Follow-up 2 Days", 3);
      const allowFu1 = getSettingBool(db, "Send Follow-up 1", true);
      const allowFu2 = getSettingBool(db, "Send Follow-up 2", true);
      const now = Date.now();
      let attempted = 0, succeeded = 0;

      for (const c of db.contacts) {
        if (attempted >= cap) break;
        if (c.emailStatus !== "SENT" || c.replyStatus === "REPLIED") continue;

        let stage = "";
        if (allowFu1 && c.followUp1 === "Yes" && !c.followUp1SentAt && c.sentAt) {
          if ((now - new Date(c.sentAt).getTime()) / 86400000 >= fu1Days) stage = "FOLLOW_UP_1";
        } else if (allowFu2 && c.followUp2 === "Yes" && c.followUp1SentAt && !c.followUp2SentAt) {
          if ((now - new Date(c.followUp1SentAt).getTime()) / 86400000 >= fu2Days) stage = "FOLLOW_UP_2";
        }
        if (!stage) continue;

        attempted++;
        const r = await processSendOne(c.id, stage);
        if (r.ok) succeeded++;
      }

      return sendJson(res, 200, {
        ok: true,
        attempted,
        succeeded,
        message: attempted ? `Follow-ups finished: ${succeeded}/${attempted} succeeded (cap: ${cap}).` : "No follow-ups due right now."
      });
    }

    // Upload PDF resume (DEFAULT / DATA_ANALYST / DATA_SCIENTIST / CONTACT)
    if (method === "POST" && pathname === "/api/resumes/upload") {
      const body = await readJsonBody(req, 16 * 1024 * 1024);
      const target = String(body.target || "").trim().toUpperCase();
      const db = loadDb();
      const meta = await saveUploadedPdf(body.fileName, body.base64Data);

      if (target === "DEFAULT" || target === "DATA_ANALYST" || target === "DATA_SCIENTIST") {
        db.resumes[target] = meta;
      } else if (target === "CONTACT") {
        const contactId = Number(body.contactId);
        const c = db.contacts.find((x) => x.id === contactId);
        if (!c) return sendJson(res, 404, { ok: false, error: "Contact not found." });
        c.customResume = meta;
        c.resumeType = "CUSTOM";
      } else {
        return sendJson(res, 400, { ok: false, error: "Unknown upload target." });
      }

      addLog(db, {
        action: "UPLOAD_RESUME",
        contactId: body.contactId || "",
        result: "OK",
        details: `Target: ${target} | File: ${meta.originalName} (${Math.round(meta.size / 1024)} KB)`
      });
      saveDb(db);
      return sendJson(res, 200, { ok: true, target, resume: meta });
    }

    // Live Email connection tester (Brevo HTTPS API or Gmail SMTP — does NOT send an email)
    if (method === "POST" && pathname === "/api/smtp/test") {
      const body = await readJsonBody(req);
      const db = loadDb();
      const provider = String(body.provider || getSetting(db, "Email Provider", "SMTP")).trim().toUpperCase();
      if (provider === "BREVO") {
        const apiKey = body.brevoApiKey && body.brevoApiKey !== "••••••••"
          ? String(body.brevoApiKey).trim()
          : getSetting(db, "Brevo API Key", "");
        try {
          const info = await verifyBrevoApiKey(apiKey);
          addLog(db, { action: "BREVO_TEST", result: "OK", details: `Connected to Brevo API (${info.email || "verified"}, plan: ${info.plan})` });
          saveDb(db);
          return sendJson(res, 200, { ok: true, message: `Connected to Brevo HTTPS API (${info.email || "verified"}, plan: ${info.plan})! Ready to send from Render.` });
        } catch (err) {
          addLog(db, { action: "BREVO_TEST", result: "FAILED", error: err.message });
          saveDb(db);
          return sendJson(res, 400, { ok: false, error: err.message });
        }
      }
      const host = String(body.host || getSetting(db, "SMTP Host", "smtp.gmail.com")).trim();
      const port = Number(body.port || getSettingNum(db, "SMTP Port", 465));
      const user = String(body.user || getSetting(db, "SMTP User", "") || getSetting(db, "My Email", "")).trim();
      const pass = body.pass && body.pass !== "••••••••"
        ? String(body.pass)
        : getSetting(db, "SMTP App Password", "");
      try {
        await verifySmtpConnection({ host, port, user, pass });
        addLog(db, { action: "SMTP_TEST", result: "OK", details: `Connected successfully to ${host}:${port} as ${user}` });
        saveDb(db);
        return sendJson(res, 200, { ok: true, message: `Connected to ${host}:${port} as ${user}! Gmail SMTP is ready.` });
      } catch (err) {
        addLog(db, { action: "SMTP_TEST", result: "FAILED", error: err.message });
        saveDb(db);
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }

    // Save RC Settings
    if (method === "POST" && pathname === "/api/settings") {
      const body = await readJsonBody(req);
      const entries = Array.isArray(body.entries) ? body.entries : [];
      const db = loadDb();
      let updated = 0;

      for (const item of entries) {
        const key = String(item && item.key || "").trim();
        if (!key) continue;
        const val = String(item.value == null ? "" : item.value).trim();
        const existing = db.settings.find((s) => s.key === key);
        if (existing) {
          // Do not overwrite secret with masked placeholder
          if (existing.secret && (val === "••••••••" || val === "")) {
            if (item.clearSecret) existing.value = "";
            continue;
          }
          existing.value = existing.secret ? encryptSecret(val) : val;
        } else {
          db.settings.push({ key, value: val, description: "Custom setting" });
        }
        updated++;
      }

      addLog(db, { action: "SAVE_SETTINGS", result: "OK", details: `Updated ${updated} setting(s).` });
      if (getSettingBool(db, "Scheduler Enabled", false)) {
        SCHEDULER_STATE.nextRunAt = new Date(Date.now() + getSchedulerIntervalMs(db)).toISOString();
      } else {
        SCHEDULER_STATE.nextRunAt = null;
      }
      saveDb(db);
      return sendJson(res, 200, { ok: true, updated });
    }

    // Manual trigger for a scheduler tick (tests exact scheduled flow)
    if (method === "POST" && pathname === "/api/scheduler/run") {
      const result = await runSchedulerTick("MANUAL");
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    // Create new template (inside any existing or new Profile folder)
    if (method === "POST" && pathname === "/api/templates") {
      const body = await readJsonBody(req);
      const profile = String(body.profile || "").trim();
      const contactType = normalizeContactType(body.contactType || "Hiring Manager") || "Hiring Manager";
      if (!profile) return sendJson(res, 400, { ok: false, error: "Folder / Profile name is required." });

      const db = loadDb();
      let id = String(body.id || "").trim().toUpperCase().replace(/[^A-Z0-9_]+/g, "_");
      if (!id) {
        const pSlug = profile.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "") || "CUSTOM";
        const cSlug = contactType.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_|_$/g, "") || "ROLE";
        id = `${pSlug}_${cSlug}_V1`;
      }
      if (db.templates.some((t) => t.id === id)) {
        id = `${id}_${Date.now().toString().slice(-4)}`;
      }

      const tpl = {
        id,
        profile,
        contactType,
        active: String(body.active || "YES").toUpperCase() === "NO" ? "NO" : "YES",
        priority: Number(body.priority) || 100,
        subject: String(body.subject || "Application for {{Role}} at {{Company}}"),
        initialBody: String(body.initialBody || "Hi {{FirstName}},\n\nI came across the {{Role}} opportunity at {{Company}}.\n\n{{JobPosting}}\n\n{{Signature}}"),
        followUp1Subject: String(body.followUp1Subject || "{{ThreadSubject}}"),
        followUp1Body: String(body.followUp1Body || "Hi {{FirstName}},\n\nFollowing up on my earlier email regarding the {{Role}} opportunity at {{Company}}.\n\n{{Signature}}"),
        followUp2Subject: String(body.followUp2Subject || "{{ThreadSubject}}"),
        followUp2Body: String(body.followUp2Body || "Hi {{FirstName}},\n\nFinal follow-up regarding the {{Role}} opportunity at {{Company}}.\n\n{{Signature}}")
      };
      db.templates.push(tpl);
      addLog(db, { action: "CREATE_TEMPLATE", result: "OK", details: `Created ${tpl.id} in folder ${tpl.profile}` });
      saveDb(db);
      return sendJson(res, 201, { ok: true, template: tpl });
    }

    // Update or delete template
    if (pathname.startsWith("/api/templates/")) {
      const tplId = decodeURIComponent(pathname.slice("/api/templates/".length));
      const db = loadDb();
      const idx = db.templates.findIndex((t) => t.id === tplId);
      if (idx === -1) return sendJson(res, 404, { ok: false, error: "Template not found." });

      if (method === "DELETE") {
        const [removed] = db.templates.splice(idx, 1);
        addLog(db, { action: "DELETE_TEMPLATE", result: "OK", details: `Deleted ${removed.id} (${removed.profile})` });
        saveDb(db);
        return sendJson(res, 200, { ok: true });
      }

      if (method === "PUT") {
        const body = await readJsonBody(req);
        const tpl = db.templates[idx];
        if (body.profile !== undefined) tpl.profile = String(body.profile).trim() || tpl.profile;
        if (body.contactType !== undefined) tpl.contactType = normalizeContactType(body.contactType) || tpl.contactType;
        if (body.priority !== undefined) tpl.priority = Number(body.priority) || 100;
        if (body.subject !== undefined) tpl.subject = String(body.subject);
        if (body.initialBody !== undefined) tpl.initialBody = String(body.initialBody);
        if (body.followUp1Subject !== undefined) tpl.followUp1Subject = String(body.followUp1Subject);
        if (body.followUp1Body !== undefined) tpl.followUp1Body = String(body.followUp1Body);
        if (body.followUp2Subject !== undefined) tpl.followUp2Subject = String(body.followUp2Subject);
        if (body.followUp2Body !== undefined) tpl.followUp2Body = String(body.followUp2Body);
        if (body.active !== undefined) tpl.active = String(body.active).toUpperCase() === "NO" ? "NO" : "YES";
        addLog(db, { action: "SAVE_TEMPLATE", result: "OK", details: `Updated ${tplId}` });
        saveDb(db);
        return sendJson(res, 200, { ok: true, template: tpl });
      }
    }

    // Reset retries / quota breaker
    if (method === "POST" && pathname === "/api/actions/reset-retries") {
      const db = loadDb();
      const count = Object.keys(db.retryTimestamps).length;
      db.retryTimestamps = {};
      addLog(db, { action: "RESET_RETRIES", result: "OK", details: `Cleared ${count} retry timer(s).` });
      saveDb(db);
      return sendJson(res, 200, { ok: true, message: `Cleared ${count} retry timer(s).` });
    }

    if (method === "POST" && pathname === "/api/actions/reset-quota") {
      const db = loadDb();
      db.quota.blockedDate = "";
      db.quota.blockedReason = "";
      db.quota.count = 0;
      addLog(db, { action: "RESET_QUOTA", result: "OK", details: "Internal daily counter & circuit breaker reset." });
      saveDb(db);
      return sendJson(res, 200, { ok: true, message: "Internal quota counter & circuit breaker reset." });
    }

    return sendJson(res, 404, { ok: false, error: "Not found: " + method + " " + pathname });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: String(err && err.message || err) });
  }
});

initStorage().then((storage) => {
  server.listen(PORT, HOST, () => {
    console.log(`Referral Studio running at http://${HOST}:${PORT}`);
    console.log(`Storage mode: ${storage.mode}`);
    if (!APP_PASSWORD) {
      console.log("Note: APP_USERNAME/APP_PASSWORD not set (auth disabled for local use). Set them on Render before sharing publicly.");
    } else {
      console.log(`Username/password protection: ENABLED (user: ${APP_USERNAME})`);
      if (!process.env.SESSION_SECRET) {
        console.log("Security tip: set SESSION_SECRET in Render env vars for a dedicated signing key.");
      }
    }
  });
});
