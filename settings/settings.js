import {
  getSettings,
  saveSettings,
  getBlocklist,
  saveBlocklist,
  addOrUpdateBlocklistEntry,
  removeBlocklistEntry
} from '../shared/storage.js';
import { BLOCKING_LEVELS, BLOCKING_LEVEL_LABELS, MESSAGE_TYPES } from '../shared/constants.js';

let settings = null;
let blocklist = [];
let currentSection = 'general';
let setupMode = false;

// ── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  [settings, blocklist] = await Promise.all([getSettings(), getBlocklist()]);
  setupMode = settings.setupComplete === false ? true : !settings.setupComplete;
  // setupComplete = false means setup mode is ON (can edit)
  setupMode = !settings.setupComplete;

  loadSettingsIntoUI();
  renderBlocklist();
  setupEventListeners();
  showSection('general');
}

// ── Load Settings → UI ───────────────────────────────────────────────────────

function loadSettingsIntoUI() {
  document.getElementById('apiKey').value = settings.apiKey || '';
  document.getElementById('modelInput').value = settings.model || 'gemini-2.0-flash';
  document.getElementById('setupMode').checked = !settings.setupComplete;

  const sched = settings.workSchedule;
  document.getElementById('scheduleEnabled').checked = sched.enabled;
  document.getElementById('startTime').value = sched.startTime;
  document.getElementById('endTime').value = sched.endTime;
  document.querySelectorAll('[name="day"]').forEach(cb => {
    cb.checked = sched.days.includes(parseInt(cb.value));
  });
  toggleScheduleOptions(sched.enabled);

  document.getElementById('workDuration').value = settings.focusWorkDuration;
  document.getElementById('breakDuration').value = settings.focusBreakDuration;
  document.getElementById('emergencyLimit').value = settings.emergencyOverrideLimit;

  updateSetupUI();
}

function updateSetupUI() {
  const isSetupMode = !settings.setupComplete;
  const addBtn = document.getElementById('addSiteBtn');
  const lockedMsg = document.getElementById('setupLockedMsg');
  const setupWarning = document.getElementById('setupWarning');

  if (isSetupMode) {
    addBtn.style.display = 'inline-block';
    lockedMsg.style.display = 'none';
    setupWarning.style.display = 'none';
  } else {
    addBtn.style.display = 'none';
    lockedMsg.style.display = 'block';
    setupWarning.style.display = 'block';
  }
}

// ── Blocklist Rendering ──────────────────────────────────────────────────────

function renderBlocklist() {
  const tbody = document.getElementById('blocklistBody');
  const isSetupMode = !settings.setupComplete;

  if (blocklist.length === 0) {
    tbody.innerHTML = '<tr class="loading-row"><td colspan="5">No sites in blocklist. Add some above!</td></tr>';
    return;
  }

  tbody.innerHTML = blocklist.map(entry => {
    const date = entry.addedDate ? new Date(entry.addedDate).toLocaleDateString() : '—';
    const actions = isSetupMode
      ? `<button class="tbl-btn edit-btn" data-domain="${entry.domain}">Edit</button>
         <button class="tbl-btn delete delete-btn" data-domain="${entry.domain}">Delete</button>`
      : `<span style="color:var(--text-secondary);font-size:12px">🔒 Locked</span>`;

    return `<tr class="${isSetupMode ? '' : 'readonly-row'}">
      <td><strong>${escapeHtml(entry.domain)}</strong></td>
      <td><span class="badge badge-${entry.level}">${BLOCKING_LEVEL_LABELS[entry.level] || entry.level}</span></td>
      <td style="color:var(--text-secondary)">${escapeHtml(entry.reason || '—')}</td>
      <td style="color:var(--text-secondary)">${date}</td>
      <td>${actions}</td>
    </tr>`;
  }).join('');

  // Attach action listeners
  tbody.querySelectorAll('.edit-btn').forEach(btn => {
    btn.addEventListener('click', () => openEditModal(btn.dataset.domain));
  });
  tbody.querySelectorAll('.delete-btn').forEach(btn => {
    btn.addEventListener('click', () => deleteSite(btn.dataset.domain));
  });
}

// ── Event Listeners ──────────────────────────────────────────────────────────

function setupEventListeners() {
  // Navigation
  document.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => showSection(item.dataset.section));
  });

  // Save button
  document.getElementById('saveBtn').addEventListener('click', saveAllSettings);

  // API key toggle
  document.getElementById('toggleApiKey').addEventListener('click', () => {
    const input = document.getElementById('apiKey');
    const btn = document.getElementById('toggleApiKey');
    if (input.type === 'password') {
      input.type = 'text';
      btn.textContent = 'Hide';
    } else {
      input.type = 'password';
      btn.textContent = 'Show';
    }
  });

  // Test API
  document.getElementById('testApiBtn').addEventListener('click', testApiConnection);

  // Setup mode toggle
  document.getElementById('setupMode').addEventListener('change', e => {
    settings.setupComplete = !e.target.checked;
    updateSetupUI();
    renderBlocklist();
  });

  // Schedule toggle
  document.getElementById('scheduleEnabled').addEventListener('change', e => {
    toggleScheduleOptions(e.target.checked);
  });

  // Add site
  document.getElementById('addSiteBtn').addEventListener('click', () => {
    document.getElementById('addSiteForm').style.display = 'block';
    document.getElementById('addSiteBtn').style.display = 'none';
  });

  document.getElementById('cancelAddSite').addEventListener('click', () => {
    document.getElementById('addSiteForm').style.display = 'none';
    document.getElementById('addSiteBtn').style.display = 'inline-block';
    clearAddForm();
  });

  document.getElementById('saveNewSite').addEventListener('click', saveNewSite);

  // Edit modal
  document.getElementById('cancelEdit').addEventListener('click', closeEditModal);
  document.getElementById('saveEdit').addEventListener('click', saveEditedSite);

  // Data management
  document.getElementById('clearHistoryBtn').addEventListener('click', async () => {
    if (confirm('Clear all chat history?')) {
      await chrome.storage.local.remove('chatHistory');
      showSaveStatus('Chat history cleared');
    }
  });

  document.getElementById('clearStatsBtn').addEventListener('click', async () => {
    if (confirm('Clear all statistics?')) {
      await chrome.storage.local.set({ stats: { blocks: [], focusSessions: [] } });
      showSaveStatus('Statistics cleared');
    }
  });

  document.getElementById('resetAllBtn').addEventListener('click', async () => {
    if (confirm('Reset ALL data? This cannot be undone.')) {
      await chrome.storage.local.clear();
      showSaveStatus('All data reset');
      setTimeout(() => location.reload(), 1000);
    }
  });
}

function toggleScheduleOptions(enabled) {
  document.getElementById('scheduleOptions').style.display = enabled ? 'block' : 'none';
}

// ── Save Settings ────────────────────────────────────────────────────────────

async function saveAllSettings() {
  const newSettings = {
    apiKey: document.getElementById('apiKey').value.trim(),
    model: document.getElementById('modelInput').value.trim() || 'gemini-2.0-flash',
    setupComplete: !document.getElementById('setupMode').checked,
    workSchedule: {
      enabled: document.getElementById('scheduleEnabled').checked,
      days: [...document.querySelectorAll('[name="day"]:checked')].map(cb => parseInt(cb.value)),
      startTime: document.getElementById('startTime').value,
      endTime: document.getElementById('endTime').value
    },
    focusWorkDuration: parseInt(document.getElementById('workDuration').value) || 25,
    focusBreakDuration: parseInt(document.getElementById('breakDuration').value) || 5,
    emergencyOverrideLimit: parseInt(document.getElementById('emergencyLimit').value) || 3
  };

  await saveSettings(newSettings);
  settings = newSettings;

  // Rebuild rules in service worker
  sendMsg({ type: MESSAGE_TYPES.REBUILD_RULES });

  showSaveStatus('✓ Settings saved');
}

// ── Add/Edit/Delete Sites ────────────────────────────────────────────────────

async function saveNewSite() {
  const domain = document.getElementById('newDomain').value.trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
  const level = document.getElementById('newLevel').value;
  const reason = document.getElementById('newReason').value.trim();

  if (!domain) {
    alert('Please enter a domain name');
    return;
  }

  await addOrUpdateBlocklistEntry({ domain, level, reason });
  blocklist = await getBlocklist();
  renderBlocklist();
  clearAddForm();
  document.getElementById('addSiteForm').style.display = 'none';
  document.getElementById('addSiteBtn').style.display = 'inline-block';
  sendMsg({ type: MESSAGE_TYPES.REBUILD_RULES });
  showSaveStatus('✓ Site added');
}

function clearAddForm() {
  document.getElementById('newDomain').value = '';
  document.getElementById('newReason').value = '';
  document.getElementById('newLevel').value = 'always_block';
}

function openEditModal(domain) {
  const entry = blocklist.find(e => e.domain === domain);
  if (!entry) return;

  document.getElementById('editDomain').value = domain;
  document.getElementById('editDomainDisplay').value = domain;
  document.getElementById('editLevel').value = entry.level;
  document.getElementById('editReason').value = entry.reason || '';
  document.getElementById('editModal').classList.add('active');
}

function closeEditModal() {
  document.getElementById('editModal').classList.remove('active');
}

async function saveEditedSite() {
  const domain = document.getElementById('editDomain').value;
  const level = document.getElementById('editLevel').value;
  const reason = document.getElementById('editReason').value.trim();

  await addOrUpdateBlocklistEntry({ domain, level, reason });
  blocklist = await getBlocklist();
  renderBlocklist();
  closeEditModal();
  sendMsg({ type: MESSAGE_TYPES.REBUILD_RULES });
  showSaveStatus('✓ Site updated');
}

async function deleteSite(domain) {
  if (!confirm(`Remove ${domain} from blocklist?`)) return;
  await removeBlocklistEntry(domain);
  blocklist = await getBlocklist();
  renderBlocklist();
  sendMsg({ type: MESSAGE_TYPES.REBUILD_RULES });
  showSaveStatus('✓ Site removed');
}

// ── API Test ─────────────────────────────────────────────────────────────────

async function testApiConnection() {
  const apiKey = document.getElementById('apiKey').value.trim();
  const model = document.getElementById('modelInput').value.trim() || 'gemini-2.0-flash';
  const resultEl = document.getElementById('testResult');
  const btn = document.getElementById('testApiBtn');

  if (!apiKey) {
    resultEl.style.color = 'var(--warning)';
    resultEl.textContent = '⚠️ Enter an API key first';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Testing...';
  resultEl.textContent = '';

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'Reply with just the word "OK"' }] }]
        })
      }
    );

    if (response.ok) {
      const data = await response.json();
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text || 'Response received';
      resultEl.style.color = 'var(--success)';
      resultEl.textContent = `✓ Connected! Model responded: "${text.slice(0, 60)}"`;
    } else {
      const err = await response.json();
      resultEl.style.color = 'var(--danger)';
      resultEl.textContent = `✗ Error ${response.status}: ${err.error?.message || 'Unknown error'}`;
    }
  } catch (err) {
    resultEl.style.color = 'var(--danger)';
    resultEl.textContent = `✗ Network error: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Test API Connection';
  }
}

// ── Section Nav ──────────────────────────────────────────────────────────────

function showSection(name) {
  currentSection = name;
  document.querySelectorAll('.settings-section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  const sectionEl = document.getElementById(`section-${name}`);
  const navEl = document.querySelector(`[data-section="${name}"]`);
  if (sectionEl) sectionEl.classList.add('active');
  if (navEl) navEl.classList.add('active');

  const titles = {
    general: 'General Settings',
    schedule: 'Work Schedule',
    blocklist: 'Blocklist',
    focus: 'Focus Sessions',
    advanced: 'Advanced'
  };
  document.getElementById('sectionTitle').textContent = titles[name] || name;
}

// ── Utilities ────────────────────────────────────────────────────────────────

function showSaveStatus(msg) {
  const el = document.getElementById('saveStatus');
  el.textContent = msg;
  el.classList.add('visible');
  setTimeout(() => el.classList.remove('visible'), 2500);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function sendMsg(msg) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage(msg, response => {
      if (chrome.runtime.lastError) {
        console.warn(chrome.runtime.lastError);
      }
      resolve(response);
    });
  });
}

init().catch(console.error);
