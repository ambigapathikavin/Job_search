const tls = require("tls");
const crypto = require("crypto");

function wrapBase64(b64) {
  return b64.replace(/.{1,76}/g, "$&\r\n").replace(/\r\n$/, "");
}

function encodeHeader(str) {
  const s = String(str || "");
  if (/^[\x20-\x7E]*$/.test(s)) return s;
  return "=?UTF-8?B?" + Buffer.from(s, "utf8").toString("base64") + "?=";
}

function escapeDotStuffing(mime) {
  return mime.replace(/\r?\n\./g, "\r\n..");
}

function buildMimeMessage({
  fromName,
  fromEmail,
  toEmail,
  subject,
  plainBody,
  htmlBody,
  attachment,
  inReplyTo,
  references
}) {
  const mixedBoundary = "----=_Mixed_" + crypto.randomBytes(12).toString("hex");
  const altBoundary = "----=_Alt_" + crypto.randomBytes(12).toString("hex");
  const domain = (String(fromEmail || "").split("@")[1] || "gmail.com").trim();
  const messageId = `<${crypto.randomBytes(16).toString("hex")}@${domain}>`;
  const fromHeader = fromName ? `${encodeHeader(fromName)} <${fromEmail}>` : fromEmail;

  const headers = [
    `From: ${fromHeader}`,
    `To: ${toEmail}`,
    `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${messageId}`,
    `MIME-Version: 1.0`
  ];
  if (inReplyTo) headers.push(`In-Reply-To: ${inReplyTo}`);
  if (references) headers.push(`References: ${references}`);

  const parts = [];
  const altPart = [
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    "",
    `--${altBoundary}`,
    `Content-Type: text/plain; charset="UTF-8"`,
    `Content-Transfer-Encoding: base64`,
    "",
    wrapBase64(Buffer.from(String(plainBody || ""), "utf8").toString("base64")),
    "",
    `--${altBoundary}`,
    `Content-Type: text/html; charset="UTF-8"`,
    `Content-Transfer-Encoding: base64`,
    "",
    wrapBase64(Buffer.from(String(htmlBody || ""), "utf8").toString("base64")),
    "",
    `--${altBoundary}--`
  ].join("\r\n");

  if (attachment && attachment.buffer) {
    headers.push(`Content-Type: multipart/mixed; boundary="${mixedBoundary}"`);
    parts.push(`--${mixedBoundary}`);
    parts.push(altPart);
    parts.push("");
    const safeName = String(attachment.fileName || "resume.pdf").replace(/["\r\n]/g, "_");
    parts.push(`--${mixedBoundary}`);
    parts.push(`Content-Type: ${attachment.mimeType || "application/pdf"}; name="${safeName}"`);
    parts.push(`Content-Disposition: attachment; filename="${safeName}"`);
    parts.push(`Content-Transfer-Encoding: base64`);
    parts.push("");
    parts.push(wrapBase64(attachment.buffer.toString("base64")));
    parts.push("");
    parts.push(`--${mixedBoundary}--`);
  } else {
    headers.push(`Content-Type: multipart/alternative; boundary="${altBoundary}"`);
    parts.push(`--${altBoundary}`);
    parts.push(`Content-Type: text/plain; charset="UTF-8"`);
    parts.push(`Content-Transfer-Encoding: base64`);
    parts.push("");
    parts.push(wrapBase64(Buffer.from(String(plainBody || ""), "utf8").toString("base64")));
    parts.push("");
    parts.push(`--${altBoundary}`);
    parts.push(`Content-Type: text/html; charset="UTF-8"`);
    parts.push(`Content-Transfer-Encoding: base64`);
    parts.push("");
    parts.push(wrapBase64(Buffer.from(String(htmlBody || ""), "utf8").toString("base64")));
    parts.push("");
    parts.push(`--${altBoundary}--`);
  }

  return {
    messageId,
    raw: headers.join("\r\n") + "\r\n\r\n" + parts.join("\r\n") + "\r\n"
  };
}

function formatNetError(err) {
  if (!err) return "Unknown network error";
  if (err.message) return err.message;
  if (Array.isArray(err.errors) && err.errors.length) {
    return err.errors.map((e) => e.message || e.code || String(e)).join(" | ");
  }
  return err.code || String(err);
}

/**
 * Minimal SMTP over implicit TLS client (smtp.gmail.com:465) using Node built-in tls.
 */
function sendSmtpEmail({
  host = "smtp.gmail.com",
  port = 465,
  user,
  pass,
  fromName,
  fromEmail,
  toEmail,
  subject,
  plainBody,
  htmlBody,
  attachment,
  inReplyTo,
  references,
  timeoutMs = 20000
}) {
  return new Promise((resolve, reject) => {
    const cleanPass = String(pass || "").replace(/\s+/g, "");
    if (!user || !cleanPass) {
      return reject(new Error("Gmail SMTP credentials are not configured. Enter Gmail address and App Password in RC Settings."));
    }

    const mime = buildMimeMessage({
      fromName,
      fromEmail: fromEmail || user,
      toEmail,
      subject,
      plainBody,
      htmlBody,
      attachment,
      inReplyTo,
      references
    });

    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: true });
    socket.setTimeout(timeoutMs);

    let buffer = "";
    let step = "GREETING";
    let settled = false;

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      try { socket.end(); } catch {}
      if (err) reject(err);
      else resolve(value);
    };

    const sendLine = (line) => {
      socket.write(line + "\r\n");
    };

    socket.on("timeout", () => finish(new Error("SMTP connection timed out (outbound port 465 may be blocked on Render Free).")));
    socket.on("error", (err) => finish(new Error("SMTP error: " + formatNetError(err))));

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line) continue;
        // Wait until final line of multi-line SMTP response (code followed by space)
        if (/^\d{3}-/.test(line)) continue;
        const match = line.match(/^(\d{3})[\s]?(.*)$/);
        if (!match) continue;
        const code = Number(match[1]);

        if (step === "GREETING") {
          if (code !== 220) return finish(new Error("Unexpected SMTP greeting: " + line));
          step = "EHLO";
          sendLine("EHLO localhost");
        } else if (step === "EHLO") {
          if (code !== 250) return finish(new Error("EHLO failed: " + line));
          step = "AUTH";
          sendLine("AUTH LOGIN");
        } else if (step === "AUTH") {
          if (code !== 334) return finish(new Error("AUTH LOGIN rejected: " + line));
          step = "USER";
          sendLine(Buffer.from(user, "utf8").toString("base64"));
        } else if (step === "USER") {
          if (code !== 334) return finish(new Error("SMTP username rejected: " + line));
          step = "PASS";
          sendLine(Buffer.from(cleanPass, "utf8").toString("base64"));
        } else if (step === "PASS") {
          if (code !== 235) return finish(new Error("SMTP authentication failed. Check your Gmail App Password: " + line));
          step = "MAIL_FROM";
          sendLine(`MAIL FROM:<${fromEmail || user}>`);
        } else if (step === "MAIL_FROM") {
          if (code !== 250) return finish(new Error("MAIL FROM failed: " + line));
          step = "RCPT_TO";
          sendLine(`RCPT TO:<${toEmail}>`);
        } else if (step === "RCPT_TO") {
          if (code !== 250 && code !== 251) return finish(new Error("RCPT TO failed: " + line));
          step = "DATA";
          sendLine("DATA");
        } else if (step === "DATA") {
          if (code !== 354) return finish(new Error("DATA command failed: " + line));
          step = "DATA_END";
          socket.write(escapeDotStuffing(mime.raw) + "\r\n.\r\n");
        } else if (step === "DATA_END") {
          if (code !== 250) return finish(new Error("Message rejected by SMTP server: " + line));
          step = "QUIT";
          sendLine("QUIT");
          return finish(null, { messageId: mime.messageId, response: line });
        }
      }
    });
  });
}

/**
 * Verifies SMTP TLS connection & Gmail App Password authentication without sending an email.
 */
function verifySmtpConnection({ host = "smtp.gmail.com", port = 465, user, pass, timeoutMs = 15000 }) {
  return new Promise((resolve, reject) => {
    const cleanPass = String(pass || "").replace(/\s+/g, "");
    if (!user || !cleanPass) {
      return reject(new Error("Enter both SMTP User (Gmail address) and SMTP App Password first."));
    }
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: true });
    socket.setTimeout(timeoutMs);
    let buffer = "";
    let step = "GREETING";
    let settled = false;

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      try { socket.end(); } catch {}
      if (err) reject(err);
      else resolve(value);
    };

    socket.on("timeout", () => finish(new Error("SMTP connection timed out (outbound port 465 may be blocked on Render Free).")));
    socket.on("error", (err) => finish(new Error("SMTP connection error: " + formatNetError(err))));

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line || /^\d{3}-/.test(line)) continue;
        const m = line.match(/^(\d{3})[\s]?(.*)$/);
        if (!m) continue;
        const code = Number(m[1]);
        if (step === "GREETING") {
          if (code !== 220) return finish(new Error("Unexpected SMTP greeting: " + line));
          step = "EHLO"; socket.write("EHLO localhost\r\n");
        } else if (step === "EHLO") {
          if (code !== 250) return finish(new Error("EHLO failed: " + line));
          step = "AUTH"; socket.write("AUTH LOGIN\r\n");
        } else if (step === "AUTH") {
          if (code !== 334) return finish(new Error("AUTH LOGIN rejected: " + line));
          step = "USER"; socket.write(Buffer.from(user, "utf8").toString("base64") + "\r\n");
        } else if (step === "USER") {
          if (code !== 334) return finish(new Error("SMTP username rejected: " + line));
          step = "PASS"; socket.write(Buffer.from(cleanPass, "utf8").toString("base64") + "\r\n");
        } else if (step === "PASS") {
          if (code !== 235) return finish(new Error("Authentication failed. Check your 16-char Google App Password: " + line));
          socket.write("QUIT\r\n");
          return finish(null, { ok: true, host, port, user });
        }
      }
    });
  });
}

module.exports = { sendSmtpEmail, buildMimeMessage, verifySmtpConnection };
