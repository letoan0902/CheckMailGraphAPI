// API Configuration
const API_BASE_URL = 'https://tools.dongvanfb.net/api';
const DECODE_API_URL = 'https://emaildecodert.web.app/api/decode';
const LOOKUP_API_URL = 'https://emaildecodert.web.app/api/lookup';

// Store decoded emails
let decodedEmails = [];

// Parse credentials from format: email|password|refresh_token|client_id
function parseCredentials(credentialLine) {
    credentialLine = credentialLine.trim();

    if (!credentialLine) {
        return null;
    }

    const parts = credentialLine.split('|').map(p => p.trim());

    if (parts.length < 1 || !parts[0]) {
        throw new Error('Invalid format. Required: email|password|refresh_token|client_id');
    }

    const email = parts[0];
    if (!email.includes('@')) {
        throw new Error('Invalid email: ' + email);
    }

    const password = parts[1] || null; // Optional
    const refreshToken = parts[2] || null;
    const clientId = parts[3] || null;

    if (!refreshToken) {
        throw new Error('refresh_token is required (3rd part)');
    }

    if (!clientId) {
        throw new Error('client_id is required (4th part)');
    }

    return {
        email,
        password, // Store but don't send in API
        refreshToken,
        clientId,
        raw: credentialLine
    };
}

// Get messages from API
async function getMessages(email, refreshToken, clientId) {
    const response = await fetch(`${API_BASE_URL}/graph_messages`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            email: email,
            refresh_token: refreshToken,
            client_id: clientId
            // Don't send password
        })
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API Error: ${response.status} - ${errorText}`);
    }

    const data = await response.json();

    if (!data.status) {
        throw new Error(data.message || 'Error getting emails');
    }

    return data;
}

// Get code from API
async function getCode(email, refreshToken, clientId, type = 'all') {
    const response = await fetch(`${API_BASE_URL}/graph_code`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            email: email,
            refresh_token: refreshToken,
            client_id: clientId,
            type: type
            // Don't send password
        })
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`API Error: ${response.status} - ${errorText}`);
    }

    const data = await response.json();

    if (!data.status) {
        throw new Error(data.message || 'Error getting code');
    }

    return data;
}

// Store all email data for modal
let allEmailData = [];

// Read emails from API - Support multiple emails
async function readEmails() {
    const loadingEl = document.getElementById('loading');
    const resultsSection = document.getElementById('resultsSection');
    const emailTableBody = document.getElementById('emailTableBody');
    const credentialsInput = document.getElementById('credentialsInput').value.trim();

    try {
        if (!credentialsInput) {
            throw new Error('Please enter credentials in textarea. Format: email|password|refresh_token|client_id');
        }

        loadingEl.style.display = 'block';
        resultsSection.style.display = 'none';
        if (emailTableBody) {
            emailTableBody.innerHTML = '';
        }

        // Parse all lines
        const lines = credentialsInput.split('\n').filter(line => line.trim());

        if (lines.length === 0) {
            throw new Error('Please enter at least one line of credentials');
        }

        // Reset email data
        allEmailData = [];
        const allResults = [];

        // Process each line
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            let credential;
            let error = null;

            // Try to parse credentials
            try {
                credential = parseCredentials(line);
            } catch (err) {
                error = err.message;
            }

            if (error) {
                // Invalid line - show error in table
                allResults.push({
                    email: line.substring(0, 50) + (line.length > 50 ? '...' : ''),
                    error: error,
                    isValid: false,
                    lineIndex: i + 1
                });
                continue;
            }

            // Valid line - call API
            try {
                const data = await getMessages(credential.email, credential.refreshToken, credential.clientId);

                if (data.status && data.messages) {
                    // Store email data for modal
                    data.messages.forEach(msg => {
                        allEmailData.push({
                            email: credential.email,
                            message: msg
                        });
                    });

                    // Add to results
                    data.messages.forEach((msg, msgIndex) => {
                        allResults.push({
                            email: credential.email,
                            message: msg,
                            isValid: true,
                            lineIndex: i + 1,
                            messageIndex: allEmailData.length - data.messages.length + msgIndex
                        });
                    });
                } else {
                    // API returned error
                    allResults.push({
                        email: credential.email,
                        error: data.message || 'No emails found',
                        isValid: false,
                        lineIndex: i + 1
                    });
                }
            } catch (apiError) {
                // API call failed
                allResults.push({
                    email: credential.email,
                    error: apiError.message,
                    isValid: false,
                    lineIndex: i + 1
                });
            }
        }

        // Display all results
        displayEmails(allResults);
        resultsSection.style.display = 'block';

        const successCount = allResults.filter(r => r.isValid).length;
        const errorCount = allResults.filter(r => !r.isValid).length;

        if (successCount > 0) {
            showSuccess(`Successfully loaded ${successCount} email(s)${errorCount > 0 ? `, ${errorCount} error(s)` : ''}!`);
        } else {
            showError(`All failed (${errorCount} error(s))`);
        }

    } catch (error) {
        showError('Error reading emails: ' + error.message);
    } finally {
        loadingEl.style.display = 'none';
    }
}

// Get code from emails - Support multiple emails
async function getCodeFromEmails() {
    const loadingEl = document.getElementById('loading');
    const resultsSection = document.getElementById('resultsSection');
    const emailTableBody = document.getElementById('emailTableBody');
    const credentialsInput = document.getElementById('credentialsInput').value.trim();
    const selectedType = getSelectedType();

    try {
        if (!credentialsInput) {
            throw new Error('Please enter credentials in textarea. Format: email|password|refresh_token|client_id');
        }

        loadingEl.style.display = 'block';
        resultsSection.style.display = 'none';
        if (emailTableBody) {
            emailTableBody.innerHTML = '';
        }

        // Parse all lines
        const lines = credentialsInput.split('\n').filter(line => line.trim());

        if (lines.length === 0) {
            throw new Error('Please enter at least one line of credentials');
        }

        const allResults = [];

        // Process each line
        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            let credential;
            let error = null;

            // Try to parse credentials
            try {
                credential = parseCredentials(line);
            } catch (err) {
                error = err.message;
            }

            if (error) {
                // Invalid line - show error in table
                allResults.push({
                    email: line.substring(0, 50) + (line.length > 50 ? '...' : ''),
                    error: error,
                    isValid: false,
                    lineIndex: i + 1
                });
                continue;
            }

            // Valid line - call API
            try {
                const data = await getCode(credential.email, credential.refreshToken, credential.clientId, selectedType);

                if (data.status && data.code) {
                    // Success - found code
                    allResults.push({
                        email: credential.email,
                        code: data.code,
                        content: data.content || '',
                        date: data.date || '',
                        isValid: true,
                        lineIndex: i + 1
                    });
                } else {
                    // No code found
                    allResults.push({
                        email: credential.email,
                        error: data.message || 'Code not found',
                        isValid: false,
                        lineIndex: i + 1
                    });
                }
            } catch (apiError) {
                // API call failed
                allResults.push({
                    email: credential.email,
                    error: apiError.message,
                    isValid: false,
                    lineIndex: i + 1
                });
            }
        }

        // Display all results
        displayCodes(allResults, selectedType);
        resultsSection.style.display = 'block';

        const successCount = allResults.filter(r => r.isValid).length;
        const errorCount = allResults.filter(r => !r.isValid).length;

        if (successCount > 0) {
            showSuccess(`Successfully got ${successCount} code(s)${errorCount > 0 ? `, ${errorCount} error(s)` : ''}!`);
        } else {
            showError(`No codes found (${errorCount} error(s))`);
        }

    } catch (error) {
        showError('Error getting code: ' + error.message);
    } finally {
        loadingEl.style.display = 'none';
    }
}

// Display codes in table format
function displayCodes(results, type) {
    const emailTableBody = document.getElementById('emailTableBody');

    if (!results || results.length === 0) {
        emailTableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 20px; color: #a0aec0;">No results found.</td></tr>';
        return;
    }

    let sttCounter = 1;

    emailTableBody.innerHTML = results.map((result, index) => {
        // If error row
        if (!result.isValid) {
            return `
                <tr class="error-row">
                    <td class="email-address">
                        <div class="email-address-cell">
                            <span class="email-icon">❌</span>
                            ${escapeHtml(result.email)}
                        </div>
                    </td>
                    <td class="stt">${result.lineIndex || '-'}</td>
                    <td class="from" colspan="3" style="color: #e53e3e;">
                        <strong>Error:</strong> ${escapeHtml(result.error || 'Invalid')}
                    </td>
                    <td class="code">-</td>
                </tr>
            `;
        }

        // Valid code row
        const date = result.date || '';
        const content = result.content || '';

        return `
            <tr>
                <td class="email-address">
                    <div class="email-address-cell">
                        <span class="email-icon">📧</span>
                        ${escapeHtml(result.email)}
                    </div>
                </td>
                <td class="stt">${sttCounter++}</td>
                <td class="from">Type: ${escapeHtml(type)}</td>
                <td class="time">${escapeHtml(date)}</td>
                <td class="content">
                    <div class="content-preview">
                        ${escapeHtml(content)}
                    </div>
                </td>
                <td class="code">
                    <span class="code-badge">${escapeHtml(result.code)}</span>
                </td>
            </tr>
        `;
    }).join('');
}

// Display emails in table format
function displayEmails(results) {
    const emailTableBody = document.getElementById('emailTableBody');

    if (!results || results.length === 0) {
        emailTableBody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 20px; color: #a0aec0;">No emails found.</td></tr>';
        return;
    }

    let sttCounter = 1;

    emailTableBody.innerHTML = results.map((result, index) => {
        // If error row
        if (!result.isValid) {
            return `
                <tr class="error-row">
                    <td class="email-address">
                        <div class="email-address-cell">
                            <span class="email-icon">❌</span>
                            ${escapeHtml(result.email)}
                        </div>
                    </td>
                    <td class="stt">${result.lineIndex || '-'}</td>
                    <td class="from" colspan="4" style="color: #e53e3e;">
                        <strong>Error:</strong> ${escapeHtml(result.error || 'Invalid')}
                    </td>
                </tr>
            `;
        }

        // Valid email row
        const message = result.message;
        const from = message.from && message.from[0] ? message.from[0] : {};
        const date = new Date(message.date);
        const timeStr = date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
        const dateStr = date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
        const fullDate = `${timeStr} - ${dateStr}`;

        // Get content preview
        let contentPreview = '';
        let fullContent = '';
        if (message.message) {
            // Remove HTML tags for preview
            const tempDiv = document.createElement('div');
            tempDiv.innerHTML = message.message;
            contentPreview = tempDiv.textContent || tempDiv.innerText || '';
            fullContent = contentPreview;
            contentPreview = contentPreview.substring(0, 100) + (contentPreview.length > 100 ? '...' : '');
        }

        const subject = message.subject || '(No subject)';
        const displayContent = `${subject} - ${contentPreview}`;
        const hasLongContent = fullContent.length > 100;
        const messageDataIndex = result.messageIndex;

        return `
            <tr>
                <td class="email-address">
                    <div class="email-address-cell">
                        <span class="email-icon">📧</span>
                        ${escapeHtml(result.email)}
                    </div>
                </td>
                <td class="stt">${sttCounter++}</td>
                <td class="from">${escapeHtml(from.address || 'Unknown')}</td>
                <td class="time">${fullDate}</td>
                <td class="content">
                    <div class="content-preview">
                        ${escapeHtml(displayContent)}
                        ${hasLongContent ? `<button class="view-more-btn" onclick="showEmailModal(${messageDataIndex})">Xem thêm >></button>` : ''}
                    </div>
                </td>
                <td class="code">
                    ${message.code ? `<span class="code-badge">${escapeHtml(message.code)}</span>` : '-'}
                </td>
            </tr>
        `;
    }).join('');
}

// Show email modal
function showEmailModal(messageIndex) {
    if (messageIndex < 0 || messageIndex >= allEmailData.length) {
        return;
    }

    const emailData = allEmailData[messageIndex];
    const message = emailData.message;

    const from = message.from && message.from[0] ? message.from[0] : {};
    const date = new Date(message.date);
    const timeStr = date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    const dateStr = date.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
    const fullDate = `${timeStr} - ${dateStr}`;

    // Get message content
    let messageContent = message.message || '';

    // Create modal
    const modal = document.createElement('div');
    modal.className = 'email-modal';
    modal.innerHTML = `
        <div class="modal-content">
                <div class="modal-header">
                <h2>Email Details</h2>
                <button class="modal-close" onclick="closeEmailModal()">&times;</button>
            </div>
            <div class="modal-body">
                <div class="modal-info">
                    <p><strong>Email:</strong> ${escapeHtml(emailData.email)}</p>
                    <p><strong>From:</strong> ${escapeHtml(from.name || '')} &lt;${escapeHtml(from.address || 'Unknown')}&gt;</p>
                    <p><strong>Subject:</strong> ${escapeHtml(message.subject || '(No subject)')}</p>
                    <p><strong>Time:</strong> ${fullDate}</p>
                    ${message.code ? `<p><strong>Code:</strong> <span class="code-badge">${escapeHtml(message.code)}</span></p>` : ''}
                </div>
                <div class="modal-message">
                    <h3>Content:</h3>
                    <div class="message-content">${messageContent}</div>
                </div>
            </div>
        </div>
    `;

    document.body.appendChild(modal);

    // Close on background click
    modal.addEventListener('click', (e) => {
        if (e.target === modal) {
            closeEmailModal();
        }
    });

    // Close on ESC key
    document.addEventListener('keydown', function escHandler(e) {
        if (e.key === 'Escape') {
            closeEmailModal();
            document.removeEventListener('keydown', escHandler);
        }
    });
}

// Close email modal
function closeEmailModal() {
    const modal = document.querySelector('.email-modal');
    if (modal) {
        modal.remove();
    }
}

// Get selected type for code API
function getSelectedType() {
    const checkboxes = document.querySelectorAll('.platform-checkboxes input[type="checkbox"]:checked');
    const checked = Array.from(checkboxes).map(cb => cb.value);

    // If auto is checked or nothing checked, return 'all'
    if (checked.length === 0 || checked.includes('auto')) {
        return 'all';
    }

    // Return first checked type (excluding 'auto')
    const types = checked.filter(t => t !== 'auto');
    return types.length > 0 ? types[0] : 'all';
}

// Clear results
function clearResults() {
    const resultsSection = document.getElementById('resultsSection');
    const emailTableBody = document.getElementById('emailTableBody');
    if (resultsSection) {
        resultsSection.style.display = 'none';
    }
    if (emailTableBody) {
        emailTableBody.innerHTML = '';
    }
}

// Show error message
function showError(message) {
    const existingError = document.querySelector('.error-message');
    if (existingError) {
        existingError.remove();
    }

    const errorDiv = document.createElement('div');
    errorDiv.className = 'error-message';
    errorDiv.textContent = message;
    document.querySelector('.container').appendChild(errorDiv);

    setTimeout(() => {
        errorDiv.remove();
    }, 5000);
}

// Show success message
function showSuccess(message) {
    const existingSuccess = document.querySelector('.success-message');
    if (existingSuccess) {
        existingSuccess.remove();
    }

    const successDiv = document.createElement('div');
    successDiv.className = 'success-message';
    successDiv.textContent = message;
    document.querySelector('.container').appendChild(successDiv);

    setTimeout(() => {
        successDiv.remove();
    }, 5000);
}

// Escape HTML to prevent XSS
function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ============================================
// DECODE FUNCTIONS
// ============================================

// Call decode API from EmailDecoder
async function decodeComboCode(code) {
    const response = await fetch(DECODE_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim() })
    });
    return await response.json();
}

// Check if line is direct credentials format (contains | separator and email)
function isDirectCredentials(line) {
    const parts = line.split('|');
    // Must have at least 4 parts and first part looks like email
    return parts.length >= 4 && parts[0].includes('@');
}

// Check if line is combo code format (15 chars: 8 digits + 7 alphanumeric)
function isComboCode(line) {
    const trimmed = line.trim();
    if (trimmed.length !== 15) return false;
    const datePart = trimmed.substring(0, 8);
    const randomPart = trimmed.substring(8);
    return /^\d{8}$/.test(datePart) && /^[A-Za-z0-9]{7}$/.test(randomPart);
}

// Check if line is email-only format (contains @ but no | separator)
function isEmailOnly(line) {
    const trimmed = line.trim();
    return trimmed.includes('@') && !trimmed.includes('|');
}

// Lookup email from database via API
async function lookupEmail(email) {
    const response = await fetch(LOOKUP_API_URL, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: email.trim() })
    });

    if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || 'Email not found');
    }

    return await response.json();
}

// Decode all codes or load direct credentials from textarea
async function decodeAllCodes() {
    const comboCodeInput = document.getElementById('comboCodeInput');
    const decodeStatus = document.getElementById('decodeStatus');
    const decodedSection = document.getElementById('decodedSection');
    const loadingEl = document.getElementById('loading');

    const lines = comboCodeInput.value.trim().split('\n').filter(c => c.trim());

    if (lines.length === 0) {
        decodeStatus.textContent = '❌ Please enter combo codes or credentials';
        decodeStatus.className = 'decode-status error';
        return;
    }

    try {
        loadingEl.style.display = 'block';
        decodeStatus.textContent = '⏳ Processing...';
        decodeStatus.className = 'decode-status loading';
        decodedEmails = [];

        let decodedCount = 0;
        let directCount = 0;
        let lookupCount = 0;
        let errorCount = 0;

        for (const line of lines) {
            const trimmedLine = line.trim();
            
            // Check if direct credentials format
            if (isDirectCredentials(trimmedLine)) {
                try {
                    const parts = trimmedLine.split('|');
                    decodedEmails.push({
                        email: parts[0].trim(),
                        password: parts[1] ? parts[1].trim() : '',
                        token: parts[2] ? parts[2].trim() : '',
                        clientId: parts[3] ? parts[3].trim() : '',
                        forwardEmail: parts[4] ? parts[4].trim() : ''
                    });
                    directCount++;
                } catch (err) {
                    errorCount++;
                }
            }
            // Check if combo code format
            else if (isComboCode(trimmedLine)) {
                try {
                    const result = await decodeComboCode(trimmedLine);

                    if (result.success && result.emails) {
                        result.emails.forEach(email => {
                            decodedEmails.push({
                                email: email.email,
                                password: email.password || '',
                                token: email.token,
                                clientId: email.clientId,
                                forwardEmail: email.forwardEmail || ''
                            });
                        });
                        decodedCount += result.emails.length;
                    } else {
                        errorCount++;
                    }
                } catch (err) {
                    errorCount++;
                }
            }
            // Check if email-only format (lookup from database)
            else if (isEmailOnly(trimmedLine)) {
                try {
                    const result = await lookupEmail(trimmedLine);

                    if (result.success && result.email) {
                        decodedEmails.push({
                            email: result.email.email,
                            password: result.email.password || '',
                            token: result.email.token || '',
                            clientId: result.email.clientId || '',
                            forwardEmail: result.email.forwardEmail || ''
                        });
                        lookupCount++;
                    } else {
                        errorCount++;
                    }
                } catch (err) {
                    errorCount++;
                }
            }
            // Unknown format
            else {
                errorCount++;
            }
        }

        if (decodedEmails.length > 0) {
            displayDecodedEmails();
            decodedSection.style.display = 'block';
            
            // Build status message
            let statusParts = [];
            if (decodedCount > 0) statusParts.push(`${decodedCount} decoded`);
            if (directCount > 0) statusParts.push(`${directCount} loaded`);
            if (lookupCount > 0) statusParts.push(`${lookupCount} found`);
            if (errorCount > 0) statusParts.push(`${errorCount} errors`);
            
            decodeStatus.textContent = `✓ ${decodedEmails.length} emails (${statusParts.join(', ')})`;
            decodeStatus.className = 'decode-status';
        } else {
            decodeStatus.textContent = '❌ No valid emails found. Check your input format.';
            decodeStatus.className = 'decode-status error';
            decodedSection.style.display = 'none';
        }

    } catch (error) {
        decodeStatus.textContent = '❌ Failed: ' + error.message;
        decodeStatus.className = 'decode-status error';
    } finally {
        loadingEl.style.display = 'none';
    }
}

// Display decoded emails in list
function displayDecodedEmails() {
    const listEl = document.getElementById('decodedEmailList');
    
    listEl.innerHTML = decodedEmails.map((email, index) => `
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
    `).join('');
}

// Show result modal
function showResultModal(title, content) {
    const modal = document.getElementById('resultModal');
    const modalTitle = document.getElementById('modalTitle');
    const modalBody = document.getElementById('modalBody');
    
    modalTitle.textContent = title;
    modalBody.innerHTML = content;
    modal.style.display = 'flex';
}

// Close result modal
function closeResultModal() {
    const modal = document.getElementById('resultModal');
    modal.style.display = 'none';
}

// Store current email messages for viewing full content
let currentEmailMessages = [];

// Read mailbox for single email - show in modal with loading
async function readSingleEmail(index) {
    if (index < 0 || index >= decodedEmails.length) return;

    const email = decodedEmails[index];
    
    // Show modal immediately with loading spinner
    showResultModal(`📧 Mailbox: ${email.email}`, `
        <div class="modal-loading">
            <div class="spinner"></div>
            <p>Loading emails...</p>
        </div>
    `);
    
    try {
        const data = await getMessages(email.email, email.token, email.clientId);
        
        // Store messages for later viewing
        currentEmailMessages = data.messages || [];
        
        let content = '';
        if (data.status && currentEmailMessages.length > 0) {
            content = `<div class="modal-email-count">Found ${currentEmailMessages.length} email(s)</div>`;
            content += '<div class="modal-email-list">';
            currentEmailMessages.forEach((msg, i) => {
                const from = msg.from && msg.from[0] ? msg.from[0] : {};
                const date = new Date(msg.date);
                const timeStr = date.toLocaleString('vi-VN');
                const subject = msg.subject || '(No subject)';
                
                // Get content preview
                let msgContent = '';
                if (msg.message) {
                    const tempDiv = document.createElement('div');
                    tempDiv.innerHTML = msg.message;
                    msgContent = tempDiv.textContent || tempDiv.innerText || '';
                }
                
                content += `
                    <div class="modal-email-item">
                        <div class="modal-email-header">
                            <strong>${escapeHtml(subject)}</strong>
                            <span class="modal-email-time">${timeStr}</span>
                        </div>
                        <div class="modal-email-from">From: ${escapeHtml(from.address || 'Unknown')}</div>
                        <div class="modal-email-content">${escapeHtml(msgContent.substring(0, 200))}${msgContent.length > 200 ? '...' : ''}</div>
                        ${msg.code ? `<div class="modal-email-code">Code: <span class="code-badge">${escapeHtml(msg.code)}</span></div>` : ''}
                        <div class="modal-email-actions-row">
                            <button class="btn-small btn-view-full" onclick="viewFullEmail(${i})">📄 View Full</button>
                            ${msg.code ? `<button class="btn-small btn-copy-modal" onclick="copyToClipboardSimple('${escapeHtml(msg.code)}')">📋 Copy Code</button>` : ''}
                        </div>
                    </div>
                `;
            });
            content += '</div>';
        } else {
            content = '<p class="modal-no-data">No emails found.</p>';
        }
        
        // Update modal content
        document.getElementById('modalBody').innerHTML = content;
        
    } catch (error) {
        document.getElementById('modalBody').innerHTML = `<p class="modal-error">Failed to read emails: ${escapeHtml(error.message)}</p>`;
    }
}

// View full email content
function viewFullEmail(messageIndex) {
    if (messageIndex < 0 || messageIndex >= currentEmailMessages.length) return;
    
    const msg = currentEmailMessages[messageIndex];
    const from = msg.from && msg.from[0] ? msg.from[0] : {};
    const date = new Date(msg.date);
    const timeStr = date.toLocaleString('vi-VN');
    const subject = msg.subject || '(No subject)';
    
    const content = `
        <div class="full-email-view">
            <div class="full-email-meta">
                <p><strong>Subject:</strong> ${escapeHtml(subject)}</p>
                <p><strong>From:</strong> ${escapeHtml(from.address || 'Unknown')}</p>
                <p><strong>Date:</strong> ${timeStr}</p>
                ${msg.code ? `<p><strong>Code:</strong> <span class="code-badge">${escapeHtml(msg.code)}</span> <button class="btn-small btn-copy-modal" onclick="copyToClipboardSimple('${escapeHtml(msg.code)}')">📋</button></p>` : ''}
            </div>
            <div class="full-email-body">
                ${msg.message || '<p class="modal-no-data">No content</p>'}
            </div>
            <div class="full-email-actions">
                <button class="btn-action btn-back" onclick="goBackToEmailList()">← Back to list</button>
            </div>
        </div>
    `;
    
    document.getElementById('modalTitle').textContent = `📧 ${escapeHtml(subject)}`;
    document.getElementById('modalBody').innerHTML = content;
}

// Go back to email list from full view
function goBackToEmailList() {
    // Re-render the email list
    if (currentEmailMessages.length > 0) {
        let content = `<div class="modal-email-count">Found ${currentEmailMessages.length} email(s)</div>`;
        content += '<div class="modal-email-list">';
        currentEmailMessages.forEach((msg, i) => {
            const from = msg.from && msg.from[0] ? msg.from[0] : {};
            const date = new Date(msg.date);
            const timeStr = date.toLocaleString('vi-VN');
            const subject = msg.subject || '(No subject)';
            
            let msgContent = '';
            if (msg.message) {
                const tempDiv = document.createElement('div');
                tempDiv.innerHTML = msg.message;
                msgContent = tempDiv.textContent || tempDiv.innerText || '';
            }
            
            content += `
                <div class="modal-email-item">
                    <div class="modal-email-header">
                        <strong>${escapeHtml(subject)}</strong>
                        <span class="modal-email-time">${timeStr}</span>
                    </div>
                    <div class="modal-email-from">From: ${escapeHtml(from.address || 'Unknown')}</div>
                    <div class="modal-email-content">${escapeHtml(msgContent.substring(0, 200))}${msgContent.length > 200 ? '...' : ''}</div>
                    ${msg.code ? `<div class="modal-email-code">Code: <span class="code-badge">${escapeHtml(msg.code)}</span></div>` : ''}
                    <div class="modal-email-actions-row">
                        <button class="btn-small btn-view-full" onclick="viewFullEmail(${i})">📄 View Full</button>
                        ${msg.code ? `<button class="btn-small btn-copy-modal" onclick="copyToClipboardSimple('${escapeHtml(msg.code)}')">📋 Copy Code</button>` : ''}
                    </div>
                </div>
            `;
        });
        content += '</div>';
        
        document.getElementById('modalTitle').textContent = '📧 Mailbox';
        document.getElementById('modalBody').innerHTML = content;
    }
}

// Get code for single email - show in modal with loading
async function getCodeSingle(index) {
    if (index < 0 || index >= decodedEmails.length) return;

    const email = decodedEmails[index];
    
    // Show modal immediately with loading spinner
    showResultModal(`🔑 Code: ${email.email}`, `
        <div class="modal-loading">
            <div class="spinner"></div>
            <p>Getting code...</p>
        </div>
    `);
    
    try {
        const data = await getCode(email.email, email.token, email.clientId, 'all');
        
        let content = '';
        if (data.status && data.code) {
            content = `
                <div class="modal-code-result">
                    <p>Found code for <strong>${escapeHtml(email.email)}</strong></p>
                    <div class="modal-code-display">
                        <span class="code-badge-large">${escapeHtml(data.code)}</span>
                        <button class="btn-small btn-copy-modal" onclick="copyToClipboardSimple('${escapeHtml(data.code)}')">📋 Copy</button>
                    </div>
                    ${data.content ? `<p class="modal-code-context">${escapeHtml(data.content.substring(0, 200))}</p>` : ''}
                </div>
            `;
        } else {
            content = `<p class="modal-no-data">No code found for this email.</p>`;
        }
        
        // Update modal content
        document.getElementById('modalBody').innerHTML = content;
        
    } catch (error) {
        document.getElementById('modalBody').innerHTML = `<p class="modal-error">Failed to get code: ${escapeHtml(error.message)}</p>`;
    }
}

// Copy full format for single email - show in modal
function copyFormatSingle(index) {
    if (index < 0 || index >= decodedEmails.length) return;

    const email = decodedEmails[index];
    const format = `${email.email}|${email.password}|${email.token}|${email.clientId}`;
    
    const content = `
        <div class="modal-format-result">
            <p>Full format for <strong>${escapeHtml(email.email)}</strong>:</p>
            <div class="modal-format-display">
                <code class="format-code">${escapeHtml(format)}</code>
            </div>
            <button class="btn-action btn-copy-format" onclick="copyToClipboardSimple(\`${escapeHtml(format)}\`)">📋 Copy to Clipboard</button>
        </div>
    `;
    
    showResultModal(`📋 Format: ${email.email}`, content);
}

// Simple copy to clipboard
function copyToClipboardSimple(text) {
    navigator.clipboard.writeText(text).then(() => {
        showSuccess('Copied to clipboard!');
    }).catch(() => {
        showError('Failed to copy');
    });
}



// Initialize on page load
document.addEventListener('DOMContentLoaded', () => {

    // Set up decode button
    const decodeBtn = document.getElementById('decodeBtn');
    if (decodeBtn) {
        decodeBtn.addEventListener('click', decodeAllCodes);
    }

    // Close modal on background click
    const resultModal = document.getElementById('resultModal');
    if (resultModal) {
        resultModal.addEventListener('click', (e) => {
            if (e.target === resultModal) {
                closeResultModal();
            }
        });
    }

    // Close modal on ESC key
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeResultModal();
        }
    });
});

