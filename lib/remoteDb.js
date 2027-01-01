/*
 * Zero-dependency Supabase PostgREST persistence layer.
 * Active ONLY when SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_KEY) are set.
 * Falls back cleanly to local data/db.json + uploads/ when unset.
 */

const SUPABASE_URL = String(process.env.SUPABASE_URL || "").trim().replace(/\/+$/, "");
const SUPABASE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY || "").trim();
const STATE_ROW_ID = String(process.env.RS_STATE_ID || "main").trim();

function isRemoteEnabled() {
  return Boolean(SUPABASE_URL && SUPABASE_KEY);
}

function headers(extra = {}) {
  return {
    apikey: SUPABASE_KEY,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    "Content-Type": "application/json",
    ...extra
  };
}

async function fetchRemoteState() {
  if (!isRemoteEnabled()) return null;
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/rs_state?id=eq.${encodeURIComponent(STATE_ROW_ID)}&select=data,updated_at`,
    { headers: headers() }
  );
  if (!res.ok) {
    throw new Error(`Supabase state fetch failed (${res.status}): ${await res.text()}`);
  }
  const rows = await res.json();
  return rows && rows[0] ? rows[0].data : null;
}

async function pushRemoteState(data) {
  if (!isRemoteEnabled()) return false;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rs_state?on_conflict=id`, {
    method: "POST",
    headers: headers({ Prefer: "resolution=merge-duplicates,return=minimal" }),
    body: JSON.stringify([{
      id: STATE_ROW_ID,
      data,
      updated_at: new Date().toISOString()
    }])
  });
  if (!res.ok) {
    throw new Error(`Supabase state save failed (${res.status}): ${await res.text()}`);
  }
  return true;
}

async function pushRemoteFile(meta, buffer) {
  if (!isRemoteEnabled()) return false;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rs_files?on_conflict=stored_name`, {
    method: "POST",
    headers: headers({ Prefer: "resolution=merge-duplicates,return=minimal" }),
    body: JSON.stringify([{
      stored_name: meta.storedName,
      original_name: meta.originalName,
      mime_type: "application/pdf",
      size_bytes: meta.size || buffer.length,
      content_base64: buffer.toString("base64")
    }])
  });
  if (!res.ok) {
    throw new Error(`Supabase file upload failed (${res.status}): ${await res.text()}`);
  }
  return true;
}

async function fetchRemoteFile(storedName) {
  if (!isRemoteEnabled()) return null;
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/rs_files?stored_name=eq.${encodeURIComponent(storedName)}&select=original_name,mime_type,content_base64`,
    { headers: headers() }
  );
  if (!res.ok) {
    throw new Error(`Supabase file fetch failed (${res.status}): ${await res.text()}`);
  }
  const rows = await res.json();
  if (!rows || !rows[0]) return null;
  return {
    originalName: rows[0].original_name,
    mimeType: rows[0].mime_type || "application/pdf",
    buffer: Buffer.from(rows[0].content_base64, "base64")
  };
}

module.exports = {
  isRemoteEnabled,
  fetchRemoteState,
  pushRemoteState,
  pushRemoteFile,
  fetchRemoteFile
};
