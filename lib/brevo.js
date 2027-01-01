/*
 * Zero-dependency Brevo (formerly Sendinblue) transactional HTTP API client.
 * Sends over HTTPS port 443 — bypasses Render Free outbound SMTP port blocks (25/465/587).
 * Supports HTML body, plain-text body, PDF attachments, and Reply-To / threading headers.
 */

const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";
const BREVO_ACCOUNT_ENDPOINT = "https://api.brevo.com/v3/account";

async function verifyBrevoApiKey(apiKey) {
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("Enter your Brevo API Key (starts with xkeysib-).");
  const res = await fetch(BREVO_ACCOUNT_ENDPOINT, {
    method: "GET",
    headers: {
      "api-key": key,
      Accept: "application/json"
    }
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Brevo verification failed (${res.status}): ${body.slice(0, 220)}`);
  }
  const data = await res.json();
  return {
    ok: true,
    email: data.email || "",
    plan: (data.plan && data.plan[0] && data.plan[0].type) || "free"
  };
}

async function sendBrevoEmail({
  apiKey,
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
  const key = String(apiKey || "").trim();
  if (!key) throw new Error("Brevo API Key is not configured in Settings -> Email & SMTP.");
  if (!fromEmail) throw new Error("Sender email (My Email) is required in Settings -> Sender & Signature.");

  const payload = {
    sender: {
      name: String(fromName || fromEmail).trim(),
      email: String(fromEmail).trim()
    },
    to: [{ email: String(toEmail).trim() }],
    subject: String(subject || ""),
    htmlContent: String(htmlBody || ""),
    textContent: String(plainBody || "")
  };

  const headers = {};
  if (inReplyTo) headers["In-Reply-To"] = inReplyTo;
  if (references) headers["References"] = references;
  if (Object.keys(headers).length) payload.headers = headers;

  if (attachment && attachment.buffer) {
    payload.attachment = [{
      name: String(attachment.fileName || "resume.pdf"),
      content: attachment.buffer.toString("base64")
    }];
  }

  const res = await fetch(BREVO_ENDPOINT, {
    method: "POST",
    headers: {
      "api-key": key,
      "Content-Type": "application/json",
      Accept: "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Brevo send failed (${res.status}): ${errText.slice(0, 300)}`);
  }

  const data = await res.json();
  return {
    messageId: data.messageId || `<brevo-${Date.now()}@referral-studio>`,
    response: "202 Accepted (Brevo HTTPS)"
  };
}

module.exports = { verifyBrevoApiKey, sendBrevoEmail };
