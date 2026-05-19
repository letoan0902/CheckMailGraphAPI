// ============================================
// CONFIG
// ============================================
const PROXY_API_URL = "https://tools.dongvanfb.net/api";
const DECODE_API_URL = "https://emaildecodert.web.app/api/decode";
const LOOKUP_API_URL = "https://emaildecodert.web.app/api/lookup";

// Per-endpoint timeout (ms)
const FETCH_TIMEOUT_MS = 25000;

// ============================================
// STATE
// ============================================
let decodedEmails = [];
let currentEmailMessages = [];
let currentEmailAddress = "";

// ============================================
// CREDENTIAL PARSING (multi-separator)
// ============================================
function detectSeparator(line) {
  if (line.includes("|")) return "|";
  if (line.includes("\t")) return "\t";
  if (line.includes(";")) {
    const parts = line.split(";");
    if (parts.length >= 4 && parts[0].includes("@")) return ";";
  }
  if (line.includes(":")) {
    const parts = line.split(":");
    if (parts.length >= 4 && parts[0].includes("@")) return ":";
  }
  if (line.includes(",")) {
    const parts = line.split(",");
    if (parts.length >= 4 && parts[0].includes("@")) return ",";
  }
  return null;
}

function parseCredentials(credentialLine) {
  credentialLine = credentialLine.trim();
  if (!credentialLine) return null;

  const sep = detectSeparator(credentialLine);
  if (!sep) {
    throw new Error("No separator detected. Use | : ; , or tab");
  }

  const parts = credentialLine.split(sep).map((p) => p.trim());
  if (parts.length < 1 || !parts[0]) {
    throw new Error("Invalid format");
  }

  const email = parts[0];
  if (!email.includes("@")) {
    throw new Error("Invalid email: " + email);
  }

  const password = parts[1] || null;
  const refreshToken = parts[2] || null;
  const clientId = parts[3] || null;
  const forwardEmail = parts[4] || null;

  if (!refreshToken) throw new Error("refresh_token is required (3rd part)");
  if (!clientId) throw new Error("client_id is required (4th part)");

  return {
    email,
    password,
    refreshToken,
    clientId,
    forwardEmail,
    raw: credentialLine,
  };
}

// ============================================
// HTTP HELPERS
// ============================================
async function fetchWithTimeout(
  url,
  options = {},
  timeoutMs = FETCH_TIMEOUT_MS,
) {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(tid);
  }
}

async function postJson(url, payload) {
  const res = await fetchWithTimeout(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    let detail = "";
    try {
      detail = await res.text();
    } catch (_) {}
    throw new Error(`HTTP ${res.status}: ${detail || res.statusText}`);
  }
  return res.json();
}

// ============================================
// EMAIL READING APIs
// graph_* = Microsoft Graph (faster, modern)
// oauth2_* = IMAP via OAuth2 (fallback when Graph fails)
// ============================================
async function readMessagesGraph(email, refreshToken, clientId) {
  const data = await postJson(`${PROXY_API_URL}/graph_messages`, {
    email,
    refresh_token: refreshToken,
    client_id: clientId,
    list_mail: "all",
  });
  if (!data.status) throw new Error(data.message || "graph_messages failed");
  return data;
}

async function readMessagesOAuth2(email, refreshToken, clientId) {
  const data = await postJson(`${PROXY_API_URL}/get_messages_oauth2`, {
    email,
    refresh_token: refreshToken,
    client_id: clientId,
    list_mail: "all",
  });
  if (!data.status)
    throw new Error(data.message || "get_messages_oauth2 failed");
  return data;
}

async function readCodeGraph(email, refreshToken, clientId, type = "all") {
  const data = await postJson(`${PROXY_API_URL}/graph_code`, {
    email,
    refresh_token: refreshToken,
    client_id: clientId,
    type,
  });
  if (!data.status) throw new Error(data.message || "graph_code failed");
  return data;
}

async function readCodeOAuth2(email, refreshToken, clientId, type = "all") {
  const data = await postJson(`${PROXY_API_URL}/get_code_oauth2`, {
    email,
    refresh_token: refreshToken,
    client_id: clientId,
    type,
  });
  if (!data.status) throw new Error(data.message || "get_code_oauth2 failed");
  return data;
}

// ============================================
// HIGH-LEVEL: pick API based on user's selection, with auto fallback
// ============================================
function getApiMode() {
  return document.getElementById("apiMode")?.value || "auto";
}

async function getMessages(email, refreshToken, clientId) {
  const mode = getApiMode();
  if (mode === "graph") return readMessagesGraph(email, refreshToken, clientId);
  if (mode === "oauth2")
    return readMessagesOAuth2(email, refreshToken, clientId);
  // auto: try graph first, fallback to oauth2
  try {
    return await readMessagesGraph(email, refreshToken, clientId);
  } catch (graphErr) {
    try {
      return await readMessagesOAuth2(email, refreshToken, clientId);
    } catch (oauthErr) {
      throw new Error(
        `Graph: ${graphErr.message} | OAuth2: ${oauthErr.message}`,
      );
    }
  }
}

async function getCode(email, refreshToken, clientId, type = "all") {
  const mode = getApiMode();
  if (mode === "graph")
    return readCodeGraph(email, refreshToken, clientId, type);
  if (mode === "oauth2")
    return readCodeOAuth2(email, refreshToken, clientId, type);
  // auto
  try {
    return await readCodeGraph(email, refreshToken, clientId, type);
  } catch (graphErr) {
    try {
      return await readCodeOAuth2(email, refreshToken, clientId, type);
    } catch (oauthErr) {
      throw new Error(
        `Graph: ${graphErr.message} | OAuth2: ${oauthErr.message}`,
      );
    }
  }
}

// ============================================
// DECODE / LOOKUP
// ============================================
async function decodeComboCode(code) {
  const response = await fetchWithTimeout(DECODE_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: code.trim() }),
  });
  return response.json();
}

function isDirectCredentials(line) {
  const sep = detectSeparator(line);
  if (!sep) return false;
  const parts = line.split(sep);
  return parts.length >= 4 && parts[0].includes("@");
}

function isComboCode(line) {
  const trimmed = line.trim();
  if (trimmed.length !== 15) return false;
  const datePart = trimmed.substring(0, 8);
  const randomPart = trimmed.substring(8);
  return /^\d{8}$/.test(datePart) && /^[A-Za-z0-9]{7}$/.test(randomPart);
}

function isEmailOnly(line) {
  const trimmed = line.trim();
  return trimmed.includes("@") && detectSeparator(trimmed) === null;
}

async function lookupEmail(email) {
  const response = await fetchWithTimeout(LOOKUP_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: email.trim() }),
  });
  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || "Email not found");
  }
  return response.json();
}

async function decodeAllCodes() {
  const comboCodeInput = document.getElementById("comboCodeInput");
  const decodeStatus = document.getElementById("decodeStatus");
  const decodedSection = document.getElementById("decodedSection");
  const loadingEl = document.getElementById("loading");

  const lines = comboCodeInput.value
    .trim()
    .split("\n")
    .filter((c) => c.trim());

  if (lines.length === 0) {
    decodeStatus.textContent = "❌ Please enter combo codes or credentials";
    decodeStatus.className = "decode-status error";
    return;
  }

  try {
    loadingEl.style.display = "block";
    decodeStatus.textContent = "⏳ Processing...";
    decodeStatus.className = "decode-status loading";
    decodedEmails = [];

    let decodedCount = 0,
      directCount = 0,
      lookupCount = 0,
      errorCount = 0;

    for (const line of lines) {
      const trimmedLine = line.trim();

      if (isDirectCredentials(trimmedLine)) {
        try {
          const cred = parseCredentials(trimmedLine);
          decodedEmails.push({
            email: cred.email,
            password: cred.password || "",
            token: cred.refreshToken || "",
            clientId: cred.clientId || "",
            forwardEmail: cred.forwardEmail || "",
          });
          directCount++;
        } catch (err) {
          errorCount++;
        }
      } else if (isComboCode(trimmedLine)) {
        try {
          const result = await decodeComboCode(trimmedLine);
          if (result.success && result.emails) {
            result.emails.forEach((email) => {
              decodedEmails.push({
                email: email.email,
                password: email.password || "",
                token: email.token,
                clientId: email.clientId,
                forwardEmail: email.forwardEmail || "",
              });
            });
            decodedCount += result.emails.length;
          } else {
            errorCount++;
          }
        } catch (err) {
          errorCount++;
        }
      } else if (isEmailOnly(trimmedLine)) {
        try {
          const result = await lookupEmail(trimmedLine);
          if (result.success && result.email) {
            decodedEmails.push({
              email: result.email.email,
              password: result.email.password || "",
              token: result.email.token || "",
              clientId: result.email.clientId || "",
              forwardEmail: result.email.forwardEmail || "",
            });
            lookupCount++;
          } else {
            errorCount++;
          }
        } catch (err) {
          errorCount++;
        }
      } else {
        errorCount++;
      }
    }

    if (decodedEmails.length > 0) {
      displayDecodedEmails();
      decodedSection.style.display = "block";
      const statusParts = [];
      if (decodedCount > 0) statusParts.push(`${decodedCount} decoded`);
      if (directCount > 0) statusParts.push(`${directCount} loaded`);
      if (lookupCount > 0) statusParts.push(`${lookupCount} found`);
      if (errorCount > 0) statusParts.push(`${errorCount} errors`);
      decodeStatus.textContent = `✓ ${decodedEmails.length} emails (${statusParts.join(", ")})`;
      decodeStatus.className = "decode-status";
    } else {
      decodeStatus.textContent =
        "❌ No valid emails found. Check input format.";
      decodeStatus.className = "decode-status error";
      decodedSection.style.display = "none";
    }
  } catch (error) {
    decodeStatus.textContent = "❌ Failed: " + error.message;
    decodeStatus.className = "decode-status error";
  } finally {
    loadingEl.style.display = "none";
  }
}

// ============================================
// FORMATTING (separator + fields selector)
// ============================================
function getActiveSeparator() {
  const sel = document.getElementById("separatorSelect");
  if (!sel) return "|";
  let v = sel.value;
  if (v === "custom") {
    const custom = document.getElementById("customSeparator");
    v = custom?.value || "|";
  } else if (v === "\\t") {
    v = "\t";
  }
  return v || "|";
}

function getActiveFieldsMode() {
  return document.getElementById("fieldsSelect")?.value || "full";
}

function buildEmailLine(emailObj, sep, mode) {
  let parts;
  switch (mode) {
    case "all":
      parts = [
        emailObj.email,
        emailObj.password,
        emailObj.token,
        emailObj.clientId,
        emailObj.forwardEmail,
      ];
      break;
    case "ep":
      parts = [emailObj.email, emailObj.password];
      break;
    case "epfwd":
      parts = [emailObj.email, emailObj.password, emailObj.forwardEmail];
      break;
    case "etc":
      parts = [emailObj.email, emailObj.token, emailObj.clientId];
      break;
    case "full":
    default:
      parts = [
        emailObj.email,
        emailObj.password,
        emailObj.token,
        emailObj.clientId,
      ];
  }
  return parts.map((p) => (p == null ? "" : String(p))).join(sep);
}

function buildAllEmailsText(sep, mode) {
  return decodedEmails.map((e) => buildEmailLine(e, sep, mode)).join("\n");
}

// ============================================
// UI - DECODED LIST
// ============================================
function displayDecodedEmails() {
  const listEl = document.getElementById("decodedEmailList");
  listEl.innerHTML = decodedEmails
    .map(
      (email, index) => `
        <div class="decoded-email-row">
            <div class="decoded-email-info">
                <input type="checkbox" class="decoded-email-checkbox" data-index="${index}" checked>
                <span class="decoded-email-address">${escapeHtml(email.email)}</span>
            </div>
            <div class="decoded-email-actions">
                <button class="btn-small btn-read-small" onclick="readSingleEmail(${index})">📧 Read</button>
                <button class="btn-small btn-code-small" onclick="getCodeSingle(${index})">🔑 Code</button>
                <button class="btn-small btn-format-small" onclick="copyFormatSingle(${index})">📋 Format</button>
            </div>
        </div>
    `,
    )
    .join("");
}

// ============================================
// MODALS
// ============================================
function showResultModal(title, content) {
  document.getElementById("modalTitle").textContent = title;
  document.getElementById("modalBody").innerHTML = content;
  document.getElementById("resultModal").style.display = "flex";
}

function closeResultModal() {
  document.getElementById("resultModal").style.display = "none";
}

// ============================================
// SINGLE-ROW ACTIONS
// ============================================
async function readSingleEmail(index) {
  if (index < 0 || index >= decodedEmails.length) return;
  const email = decodedEmails[index];
  currentEmailAddress = email.email;

  showResultModal(
    `📧 Mailbox: ${email.email}`,
    `<div class="modal-loading"><div class="spinner"></div><p>Loading emails...</p></div>`,
  );

  try {
    const data = await getMessages(email.email, email.token, email.clientId);
    currentEmailMessages = data.messages || [];
    renderEmailListInModal(email.email, currentEmailMessages);
  } catch (error) {
    document.getElementById("modalBody").innerHTML =
      `<p class="modal-error">Failed to read emails: ${escapeHtml(error.message)}</p>`;
  }
}

function renderEmailListInModal(emailAddr, messages) {
  if (!messages || messages.length === 0) {
    document.getElementById("modalBody").innerHTML =
      '<p class="modal-no-data">No emails found.</p>';
    return;
  }
  let content = `<div class="modal-email-count">Found ${messages.length} email(s) for ${escapeHtml(emailAddr)}</div>`;
  content += '<div class="modal-email-list">';
  messages.forEach((msg, i) => {
    const from = msg.from && msg.from[0] ? msg.from[0] : {};
    const date = msg.date ? new Date(msg.date) : null;
    const timeStr = date ? date.toLocaleString("vi-VN") : "";
    const subject = msg.subject || "(No subject)";

    let msgContent = "";
    if (msg.message) {
      const tempDiv = document.createElement("div");
      tempDiv.innerHTML = msg.message;
      msgContent = tempDiv.textContent || tempDiv.innerText || "";
    }
    const codeStr = msg.code ? String(msg.code).replace(/'/g, "\\'") : "";
    content += `
        <div class="modal-email-item">
            <div class="modal-email-header">
                <strong>${escapeHtml(subject)}</strong>
                <span class="modal-email-time">${escapeHtml(timeStr)}</span>
            </div>
            <div class="modal-email-from">From: ${escapeHtml(from.address || from.name || "Unknown")}</div>
            <div class="modal-email-content">${escapeHtml(msgContent.substring(0, 200))}${msgContent.length > 200 ? "..." : ""}</div>
            ${msg.code ? `<div class="modal-email-code">Code: <span class="code-badge">${escapeHtml(msg.code)}</span></div>` : ""}
            <div class="modal-email-actions-row">
                <button class="btn-small btn-view-full" onclick="viewFullEmail(${i})">📄 View Full</button>
                ${msg.code ? `<button class="btn-small btn-copy-modal" onclick="copyToClipboardSimple('${codeStr}')">📋 Copy Code</button>` : ""}
            </div>
        </div>
    `;
  });
  content += "</div>";
  document.getElementById("modalTitle").textContent =
    `📧 Mailbox: ${emailAddr}`;
  document.getElementById("modalBody").innerHTML = content;
}

function viewFullEmail(messageIndex) {
  if (messageIndex < 0 || messageIndex >= currentEmailMessages.length) return;
  const msg = currentEmailMessages[messageIndex];
  const from = msg.from && msg.from[0] ? msg.from[0] : {};
  const date = msg.date ? new Date(msg.date) : null;
  const timeStr = date ? date.toLocaleString("vi-VN") : "";
  const subject = msg.subject || "(No subject)";
  const codeStr = msg.code ? String(msg.code).replace(/'/g, "\\'") : "";

  const content = `
        <div class="full-email-view">
            <div class="full-email-meta">
                <p><strong>Subject:</strong> ${escapeHtml(subject)}</p>
                <p><strong>From:</strong> ${escapeHtml(from.address || from.name || "Unknown")}</p>
                <p><strong>Date:</strong> ${escapeHtml(timeStr)}</p>
                ${msg.code ? `<p><strong>Code:</strong> <span class="code-badge">${escapeHtml(msg.code)}</span> <button class="btn-small btn-copy-modal" onclick="copyToClipboardSimple('${codeStr}')">📋</button></p>` : ""}
            </div>
            <div class="full-email-body">${msg.message || '<p class="modal-no-data">No content</p>'}</div>
            <div class="full-email-actions">
                <button class="btn-action btn-back" onclick="goBackToEmailList()">← Back to list</button>
            </div>
        </div>
    `;
  document.getElementById("modalTitle").textContent = `📧 ${subject}`;
  document.getElementById("modalBody").innerHTML = content;
}

function goBackToEmailList() {
  if (currentEmailMessages.length > 0) {
    renderEmailListInModal(currentEmailAddress, currentEmailMessages);
  }
}

async function getCodeSingle(index) {
  if (index < 0 || index >= decodedEmails.length) return;
  const email = decodedEmails[index];

  showResultModal(
    `🔑 Code: ${email.email}`,
    `<div class="modal-loading"><div class="spinner"></div><p>Getting code...</p></div>`,
  );

  try {
    const data = await getCode(email.email, email.token, email.clientId, "all");
    let content = "";
    if (data.status && data.code) {
      const safeCode = String(data.code).replace(/'/g, "\\'");
      content = `
                <div class="modal-code-result">
                    <p>Found code for <strong>${escapeHtml(email.email)}</strong></p>
                    <div class="modal-code-display">
                        <span class="code-badge-large">${escapeHtml(data.code)}</span>
                        <button class="btn-small btn-copy-modal" onclick="copyToClipboardSimple('${safeCode}')">📋 Copy</button>
                    </div>
                    ${data.content ? `<p class="modal-code-context">${escapeHtml(String(data.content).substring(0, 300))}</p>` : ""}
                </div>
            `;
    } else {
      content = `<p class="modal-no-data">No code found for this email.</p>`;
    }
    document.getElementById("modalBody").innerHTML = content;
  } catch (error) {
    document.getElementById("modalBody").innerHTML =
      `<p class="modal-error">Failed to get code: ${escapeHtml(error.message)}</p>`;
  }
}

function copyFormatSingle(index) {
  if (index < 0 || index >= decodedEmails.length) return;
  const sep = getActiveSeparator();
  const mode = getActiveFieldsMode();
  const format = buildEmailLine(decodedEmails[index], sep, mode);
  const safe = format.replace(/`/g, "\\`").replace(/\$/g, "\\$");

  const content = `
        <div class="modal-format-result">
            <p>Format for <strong>${escapeHtml(decodedEmails[index].email)}</strong>:</p>
            <div class="modal-format-display">
                <code class="format-code">${escapeHtml(format)}</code>
            </div>
            <button class="btn-action btn-copy-format" onclick="copyToClipboardSimple(\`${safe}\`)">📋 Copy to Clipboard</button>
        </div>
    `;
  showResultModal(`📋 Format: ${decodedEmails[index].email}`, content);
}

// ============================================
// BULK ACTIONS
// ============================================
function copyAllFormatted() {
  if (decodedEmails.length === 0) return showError("No emails to copy");
  const text = buildAllEmailsText(getActiveSeparator(), getActiveFieldsMode());
  copyToClipboardSimple(text);
}

function downloadAllFormatted() {
  if (decodedEmails.length === 0) return showError("No emails to download");
  const text = buildAllEmailsText(getActiveSeparator(), getActiveFieldsMode());
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `emails_${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  showSuccess(`Downloaded ${decodedEmails.length} email(s)`);
}

async function readAllInboxes() {
  if (decodedEmails.length === 0) return showError("No emails to read");

  showResultModal(
    `📧 Reading ${decodedEmails.length} mailbox(es)`,
    `<div class="modal-loading"><div class="spinner"></div><p>Reading inboxes...</p></div>`,
  );

  const results = [];
  let done = 0;
  const total = decodedEmails.length;

  const updateProgress = () => {
    const body = document.getElementById("modalBody");
    if (body && body.querySelector(".modal-loading")) {
      body.innerHTML = `
                <div class="modal-loading">
                    <div class="spinner"></div>
                    <p>Reading inboxes... (${done}/${total})</p>
                </div>
            `;
    }
  };

  // Run in parallel batches of 5
  const BATCH = 5;
  for (let i = 0; i < decodedEmails.length; i += BATCH) {
    const slice = decodedEmails.slice(i, i + BATCH);
    await Promise.all(
      slice.map(async (email) => {
        try {
          const data = await getMessages(
            email.email,
            email.token,
            email.clientId,
          );
          results.push({
            email: email.email,
            ok: true,
            messages: data.messages || [],
          });
        } catch (err) {
          results.push({ email: email.email, ok: false, error: err.message });
        } finally {
          done++;
          updateProgress();
        }
      }),
    );
  }

  renderBulkReadResults(results);
}

function renderBulkReadResults(results) {
  const okCount = results.filter((r) => r.ok).length;
  const totalMsgs = results.reduce(
    (s, r) => s + (r.ok ? r.messages.length : 0),
    0,
  );
  let content = `
        <div class="modal-email-count">
            ✓ ${okCount}/${results.length} mailbox(es) — ${totalMsgs} total message(s)
        </div>
        <div class="modal-email-list">
    `;
  results.forEach((r) => {
    if (!r.ok) {
      content += `
                <div class="modal-email-item" style="border-left-color:#e53e3e;">
                    <div class="modal-email-header">
                        <strong>❌ ${escapeHtml(r.email)}</strong>
                    </div>
                    <div class="modal-email-content" style="color:#fca5a5;">${escapeHtml(r.error || "Failed")}</div>
                </div>
            `;
      return;
    }
    const codes = r.messages.filter((m) => m.code).map((m) => m.code);
    const latest = r.messages[0];
    const latestSubject = latest?.subject || "(No subject)";
    content += `
            <div class="modal-email-item">
                <div class="modal-email-header">
                    <strong>📧 ${escapeHtml(r.email)} (${r.messages.length} msg)</strong>
                    ${codes.length ? `<span class="code-badge">${escapeHtml(codes[0])}</span>` : ""}
                </div>
                <div class="modal-email-content">Latest: ${escapeHtml(latestSubject)}</div>
                ${codes.length > 1 ? `<div class="modal-email-from">All codes: ${escapeHtml(codes.join(", "))}</div>` : ""}
            </div>
        `;
  });
  content += "</div>";
  document.getElementById("modalBody").innerHTML = content;
}

async function getCodeAll() {
  if (decodedEmails.length === 0) return showError("No emails");

  showResultModal(
    `🔑 Getting codes for ${decodedEmails.length} email(s)`,
    `<div class="modal-loading"><div class="spinner"></div><p>Getting codes...</p></div>`,
  );

  const results = [];
  let done = 0;
  const total = decodedEmails.length;
  const updateProgress = () => {
    const body = document.getElementById("modalBody");
    if (body && body.querySelector(".modal-loading")) {
      body.innerHTML = `
                <div class="modal-loading">
                    <div class="spinner"></div>
                    <p>Getting codes... (${done}/${total})</p>
                </div>
            `;
    }
  };

  const BATCH = 5;
  for (let i = 0; i < decodedEmails.length; i += BATCH) {
    const slice = decodedEmails.slice(i, i + BATCH);
    await Promise.all(
      slice.map(async (email) => {
        try {
          const data = await getCode(
            email.email,
            email.token,
            email.clientId,
            "all",
          );
          results.push({
            email: email.email,
            ok: data.status && !!data.code,
            code: data.code || null,
            content: data.content || "",
          });
        } catch (err) {
          results.push({ email: email.email, ok: false, error: err.message });
        } finally {
          done++;
          updateProgress();
        }
      }),
    );
  }

  renderBulkCodeResults(results);
}

function renderBulkCodeResults(results) {
  const okCount = results.filter((r) => r.ok).length;
  // Stash on window for the copy-all button
  window.__lastBulkCodeResults = results;
  let content = `
        <div class="modal-email-count">
            ✓ ${okCount}/${results.length} code(s) found
            <button class="btn-small btn-copy-modal" style="float:right;" onclick="copyAllCodesFromCache()">📋 Copy All Codes</button>
        </div>
        <div class="modal-email-list">
    `;
  results.forEach((r) => {
    if (!r.ok) {
      content += `
                <div class="modal-email-item" style="border-left-color:#e53e3e;">
                    <div class="modal-email-header">
                        <strong>❌ ${escapeHtml(r.email)}</strong>
                    </div>
                    <div class="modal-email-content" style="color:#fca5a5;">${escapeHtml(r.error || "No code")}</div>
                </div>
            `;
      return;
    }
    const safeCode = String(r.code).replace(/'/g, "\\'");
    content += `
            <div class="modal-email-item">
                <div class="modal-email-header">
                    <strong>📧 ${escapeHtml(r.email)}</strong>
                    <span class="code-badge">${escapeHtml(r.code)}</span>
                </div>
                <div class="modal-email-actions-row">
                    <button class="btn-small btn-copy-modal" onclick="copyToClipboardSimple('${safeCode}')">📋 Copy</button>
                </div>
            </div>
        `;
  });
  content += "</div>";
  document.getElementById("modalBody").innerHTML = content;
}

function copyAllCodesFromCache() {
  const results = window.__lastBulkCodeResults || [];
  const codes = results
    .filter((r) => r.ok && r.code)
    .map((r) => `${r.email}: ${r.code}`)
    .join("\n");
  if (!codes) return showError("No codes to copy");
  copyToClipboardSimple(codes);
}

// ============================================
// MISC HELPERS
// ============================================
function copyToClipboardSimple(text) {
  if (!text) return showError("Nothing to copy");
  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard
      .writeText(text)
      .then(() => showSuccess("Copied to clipboard!"))
      .catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.position = "fixed";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand("copy");
    showSuccess("Copied to clipboard!");
  } catch (_) {
    showError("Failed to copy");
  }
  document.body.removeChild(ta);
}

function showError(message) {
  document.querySelectorAll(".error-message").forEach((el) => el.remove());
  const div = document.createElement("div");
  div.className = "error-message";
  div.textContent = message;
  document.querySelector(".container").appendChild(div);
  setTimeout(() => div.remove(), 5000);
}

function showSuccess(message) {
  document.querySelectorAll(".success-message").forEach((el) => el.remove());
  const div = document.createElement("div");
  div.className = "success-message";
  div.textContent = message;
  document.querySelector(".container").appendChild(div);
  setTimeout(() => div.remove(), 5000);
}

function escapeHtml(text) {
  if (text == null) return "";
  const div = document.createElement("div");
  div.textContent = String(text);
  return div.innerHTML;
}

// ============================================
// INIT
// ============================================
document.addEventListener("DOMContentLoaded", () => {
  document
    .getElementById("decodeBtn")
    ?.addEventListener("click", decodeAllCodes);
  document
    .getElementById("readAllBtn")
    ?.addEventListener("click", readAllInboxes);
  document.getElementById("codeAllBtn")?.addEventListener("click", getCodeAll);
  document
    .getElementById("copyAllBtn")
    ?.addEventListener("click", copyAllFormatted);
  document
    .getElementById("downloadAllBtn")
    ?.addEventListener("click", downloadAllFormatted);

  // Custom separator toggle
  const sepSelect = document.getElementById("separatorSelect");
  const sepCustom = document.getElementById("customSeparator");
  sepSelect?.addEventListener("change", () => {
    if (sepSelect.value === "custom") {
      sepCustom.style.display = "inline-block";
      sepCustom.focus();
    } else {
      sepCustom.style.display = "none";
    }
  });

  // Modal close
  document.getElementById("resultModal")?.addEventListener("click", (e) => {
    if (e.target.id === "resultModal") closeResultModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeResultModal();
  });
});
