/*
 * Zero-dependency IMAP-over-TLS client for automatic Gmail reply detection.
 * Uses the same Gmail address + 16-character App Password saved for SMTP.
 * Checks only sent, non-replied contacts with a conservative per-run cap.
 */

const tls = require("tls");

function formatImapDate(date) {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const d = new Date(date);
  return `${String(d.getDate()).padStart(2, "0")}-${months[d.getMonth()]}-${d.getFullYear()}`;
}

function escapeImapString(str) {
  return String(str || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Checks Gmail INBOX for any message FROM each contact's email on or after contact.sentAt.
 * contacts: Array<{ id, email, sentAt }>
 * Returns: { checked: number, repliedIds: number[] }
 */
function checkGmailReplies({
  host = "imap.gmail.com",
  port = 993,
  user,
  pass,
  contacts = [],
  maxChecks = 10,
  timeoutMs = 20000
}) {
  return new Promise((resolve, reject) => {
    const cleanPass = String(pass || "").replace(/\s+/g, "");
    if (!user || !cleanPass) {
      return reject(new Error("Gmail SMTP/IMAP credentials are not configured."));
    }
    const queue = contacts.slice(0, Math.max(1, maxChecks));
    if (!queue.length) return resolve({ checked: 0, repliedIds: [] });

    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: true });
    socket.setTimeout(timeoutMs);

    let buffer = "";
    let tagSeq = 0;
    let settled = false;
    const repliedIds = [];
    let checked = 0;
    let currentWaiter = null;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      try { socket.end(); } catch {}
      if (err) reject(err);
      else resolve(val);
    };

    socket.on("timeout", () => finish(new Error("IMAP connection timed out.")));
    socket.on("error", (err) => finish(new Error("IMAP error: " + err.message)));

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line || !currentWaiter) continue;
        currentWaiter.lines.push(line);
        if (!currentWaiter.tag && /^\* (OK|PREAUTH)/i.test(line)) {
          const w = currentWaiter;
          currentWaiter = null;
          w.resolve(w.lines);
        } else if (currentWaiter.tag && line.startsWith(currentWaiter.tag + " ")) {
          const w = currentWaiter;
          currentWaiter = null;
          if (line.startsWith(w.tag + " OK")) w.resolve(w.lines);
          else w.reject(new Error(line));
        }
      }
    });

    const waitGreeting = () => new Promise((res, rej) => {
      currentWaiter = { tag: null, lines: [], resolve: res, reject: rej };
    });

    const sendCmd = (cmd) => new Promise((res, rej) => {
      const tag = `A${++tagSeq}`;
      currentWaiter = { tag, lines: [], resolve: res, reject: rej };
      socket.write(`${tag} ${cmd}\r\n`);
    });

    (async () => {
      try {
        await waitGreeting();
        await sendCmd(`LOGIN "${escapeImapString(user)}" "${escapeImapString(cleanPass)}"`);
        await sendCmd(`SELECT INBOX`);

        for (const c of queue) {
          const email = String(c.email || "").trim().toLowerCase();
          if (!email) continue;
          checked++;
          const sinceDate = c.sentAt ? formatImapDate(c.sentAt) : formatImapDate(Date.now() - 30 * 86400000);
          const respLines = await sendCmd(`SEARCH FROM "${escapeImapString(email)}" SINCE ${sinceDate}`);
          const searchLine = respLines.find((l) => l.startsWith("* SEARCH"));
          if (searchLine) {
            const ids = searchLine.replace("* SEARCH", "").trim().split(/\s+/).filter(Boolean);
            // Filter out automated bounces / out-of-office auto-replies
            let realReplyFound = false;
            for (const msgId of ids.slice(-3)) {
              try {
                const hdrLines = await sendCmd(`FETCH ${msgId} BODY.PEEK[HEADER.FIELDS (FROM SUBJECT AUTO-SUBMITTED)]`);
                const hdrText = hdrLines.join("\n").toLowerCase();
                if (/auto-submitted:\s*(auto-replied|auto-generated)/i.test(hdrText)) continue;
                if (/mailer-daemon|postmaster|noreply|no-reply|out of office|automatic reply|undeliverable/i.test(hdrText)) continue;
                realReplyFound = true;
                break;
              } catch {
                realReplyFound = true;
                break;
              }
            }
            if (realReplyFound) repliedIds.push(c.id);
          }
        }

        try { await sendCmd("LOGOUT"); } catch {}
        finish(null, { checked, repliedIds });
      } catch (err) {
        finish(err);
      }
    })();
  });
}

module.exports = { checkGmailReplies, formatImapDate };
