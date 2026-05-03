import { MESSAGE_TYPES, BLOCKING_LEVELS, BLOCKING_LEVEL_LABELS, AI_DECISIONS } from '../shared/constants.js';
import { buildSystemPrompt, callGeminiWithDecision } from '../shared/gemini-api.js';
import { getTodayString, getDomainFromUrl } from '../shared/storage.js';

// ── State ────────────────────────────────────────────────────────────────────

const urlParams = new URLSearchParams(window.location.search);
const rawUrl = urlParams.get('url') || '';
// Validate the URL is http/https before using it for redirects
const blockedUrl = isSafeUrl(rawUrl) ? rawUrl : '';
const domain = getDomainFromUrl(blockedUrl || rawUrl);
const today = getTodayString();

let context = null;
let conversationHistory = [];
let isLoading = false;
let decisionMade = false;
let isEmergencyMode = false;

const tabId = await getTabId();

// ── DOM Refs ─────────────────────────────────────────────────────────────────

const chatMessages = document.getElementById('chatMessages');
const userInput = document.getElementById('userInput');
const sendBtn = document.getElementById('sendBtn');
const blockedTitle = document.getElementById('blockedTitle');
const blockedDomain = document.getElementById('blockedDomain');
const levelBadge = document.getElementById('levelBadge');
const blockReason = document.getElementById('blockReason');
const headerIcon = document.getElementById('headerIcon');
const emergencyBtn = document.getElementById('emergencyBtn');
const emergencyModal = document.getElementById('emergencyModal');
const cancelEmergency = document.getElementById('cancelEmergency');
const submitEmergency = document.getElementById('submitEmergency');
const emergencyReason = document.getElementById('emergencyReason');
const emergencyUsesInfo = document.getElementById('emergencyUsesInfo');
const welcomeText = document.getElementById('welcomeText');
const decisionBanner = document.getElementById('decisionBanner');
const decisionIcon = document.getElementById('decisionIcon');
const decisionText = document.getElementById('decisionText');

// ── Init ─────────────────────────────────────────────────────────────────────

async function init() {
  blockedDomain.textContent = domain;

  // Load context
  context = await sendMessage({ type: MESSAGE_TYPES.GET_CONTEXT, url: blockedUrl, tabId });

  // Apply UI based on blocking level
  const level = context.blocklistEntry?.level || BLOCKING_LEVELS.ALWAYS_BLOCK;
  applyLevelUI(level);

  // Show emergency uses info
  const { used } = context.emergencyOverrides;
  const limit = context.settings.emergencyOverrideLimit;
  if (used >= limit) {
    emergencyBtn.style.display = 'none';
  }

  // Show focus session indicator if active
  if (context.focusSession?.active) {
    showFocusIndicator(context.focusSession);
  }

  // Log this block attempt
  await sendMessage({
    type: MESSAGE_TYPES.LOG_BLOCK,
    domain,
    url: blockedUrl,
    decision: 'blocked'
  });

  // Check API key
  if (!context.settings.apiKey) {
    clearWelcome();
    appendAiMessage(
      `⚠️ No Gemini API key configured. <a href="${chrome.runtime.getURL('settings/settings.html')}" target="_blank">Open Settings</a> to add your API key.`,
      'deny',
      true
    );
    disableInput();
    return;
  }

  // Show welcome/initial AI message
  const welcomeMsg = buildWelcomeMessage(level, context);
  clearWelcome();
  appendAiMessage(welcomeMsg);

  // Load previous chat history into view
  if (context.chatHistory?.length > 0) {
    appendSystemNote(`— ${context.chatHistory.length} previous messages from today loaded —`);
    context.chatHistory.forEach(m => {
      if (m.role === 'user') {
        appendUserMessage(m.content);
      } else {
        appendAiMessage(m.content);
      }
    });
    appendSystemNote('— continuing conversation —');

    // Add to conversation history for API
    context.chatHistory.forEach(m => {
      conversationHistory.push({
        role: m.role === 'ai' ? 'model' : 'user',
        parts: [{ text: m.content }]
      });
    });
  }

  setupInputHandlers();
}

function applyLevelUI(level) {
  if (level === BLOCKING_LEVELS.AMBIGUOUS) {
    blockedTitle.textContent = '🤔 CHECKING IN';
    blockedTitle.classList.add('ambiguous');
    headerIcon.textContent = '🤔';
  }

  if (level !== BLOCKING_LEVELS.NO_BLOCK) {
    levelBadge.textContent = BLOCKING_LEVEL_LABELS[level] || level;
    levelBadge.className = `level-badge ${level}`;
  }

  if (context.blocklistEntry?.reason) {
    blockReason.textContent = context.blocklistEntry.reason;
  }
}

function buildWelcomeMessage(level, ctx) {
  const focus = ctx.focusSession;
  const focusPart = focus?.active
    ? ` You currently have an active ${focus.type === 'work' ? 'work' : 'break'} focus session.`
    : '';

  if (level === BLOCKING_LEVELS.AMBIGUOUS) {
    return `Hey! I noticed you're trying to visit **${domain}**.${focusPart} This site is set to "check in" mode — I just want to make sure you're visiting intentionally. What's up?`;
  }

  return `**${domain}** is blocked.${focusPart} If you have a legitimate reason to access it right now, let me know and I'll consider it. What do you need?`;
}

function setupInputHandlers() {
  sendBtn.addEventListener('click', handleSend);
  userInput.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  });
  userInput.focus();

  emergencyBtn.addEventListener('click', openEmergencyModal);
  cancelEmergency.addEventListener('click', closeEmergencyModal);
  submitEmergency.addEventListener('click', handleEmergencySubmit);
}

// ── Chat Logic ───────────────────────────────────────────────────────────────

async function handleSend() {
  const text = userInput.value.trim();
  if (!text || isLoading || decisionMade) return;

  userInput.value = '';
  appendUserMessage(text);

  await sendMessage({
    type: MESSAGE_TYPES.SAVE_MESSAGE,
    domain,
    date: today,
    message: { role: 'user', content: text }
  });

  conversationHistory.push({ role: 'user', parts: [{ text }] });

  await getAiResponse();
}

async function getAiResponse(extraSystemContext = {}) {
  if (isLoading) return;
  isLoading = true;
  sendBtn.disabled = true;
  const typingEl = appendTypingIndicator();

  try {
    const systemPrompt = buildSystemPrompt({
      url: blockedUrl,
      domain,
      pageTitle: await getPageTitle(),
      blocklistEntry: context.blocklistEntry,
      settings: context.settings,
      blocklist: context.blocklist,
      chatHistory: context.chatHistory,
      focusSession: context.focusSession,
      emergencyOverrides: context.emergencyOverrides,
      isEmergency: isEmergencyMode,
      ...extraSystemContext
    });

    const { textResponse, functionCall } = await callGeminiWithDecision(
      context.settings.apiKey,
      context.settings.model,
      systemPrompt,
      conversationHistory
    );

    typingEl.remove();

    if (textResponse) {
      appendAiMessage(textResponse);
      conversationHistory.push({ role: 'model', parts: [{ text: textResponse }] });
      await sendMessage({
        type: MESSAGE_TYPES.SAVE_MESSAGE,
        domain,
        date: today,
        message: { role: 'ai', content: textResponse }
      });
    }

    if (functionCall && functionCall.name === 'make_decision') {
      await handleDecision(functionCall.args);
    }
  } catch (err) {
    typingEl.remove();
    appendAiMessage(`❌ Error communicating with AI: ${err.message}. Please try again.`, 'deny');
  } finally {
    isLoading = false;
    sendBtn.disabled = false;
  }
}

async function handleDecision(args) {
  const { decision, duration_minutes, new_level, message } = args;
  decisionMade = true;

  switch (decision) {
    case AI_DECISIONS.DENY: {
      appendAiMessage(`🚫 **Decision: Denied**\n\n${message}`, 'deny');
      showDecisionBanner('🚫', 'Access Denied', 'deny');
      disableInput('You can continue chatting to appeal this decision.');
      break;
    }

    case AI_DECISIONS.ALLOW_ONCE: {
      appendAiMessage(`✅ **Decision: Allowed (once)**\n\n${message}`, 'allow');
      showDecisionBanner('✅', 'Allowed! Redirecting...', 'success');
      await sendMessage({
        type: MESSAGE_TYPES.ALLOW_ONCE,
        url: blockedUrl,
        tabId
      });
      break;
    }

    case AI_DECISIONS.ALLOW_TIME: {
      const mins = Math.min(duration_minutes || 30, 120);
      appendAiMessage(`⏱️ **Decision: Allowed for ${mins} minutes**\n\n${message}`, 'allow');
      showDecisionBanner('⏱️', `Allowed for ${mins} minutes`, 'success');
      await sendMessage({
        type: MESSAGE_TYPES.ALLOW_TIME,
        domain,
        durationMinutes: mins
      });
      setTimeout(() => {
        if (blockedUrl) window.location.href = blockedUrl;
      }, 1500);
      break;
    }

    case AI_DECISIONS.CHANGE_LEVEL: {
      appendAiMessage(`🔧 **Decision: Blocking level changed to "${new_level}"**\n\n${message}`, 'allow');
      showDecisionBanner('🔧', `Level changed to ${new_level}`, 'warning');
      await sendMessage({
        type: MESSAGE_TYPES.CHANGE_LEVEL,
        domain,
        newLevel: new_level
      });
      if (new_level === 'no_block') {
        setTimeout(() => {
          if (blockedUrl) window.location.href = blockedUrl;
        }, 1500);
      }
      break;
    }
  }

  await sendMessage({
    type: MESSAGE_TYPES.LOG_BLOCK,
    domain,
    url: blockedUrl,
    decision
  });

  // Re-enable chat for continued conversation (except allow_once which navigates away)
  if (decision !== AI_DECISIONS.ALLOW_ONCE) {
    decisionMade = false;
    setTimeout(() => sendBtn.disabled = false, 500);
  }
}

// ── Emergency Override ───────────────────────────────────────────────────────

function openEmergencyModal() {
  const { used } = context.emergencyOverrides;
  const limit = context.settings.emergencyOverrideLimit;
  emergencyUsesInfo.textContent = `${used} of ${limit} emergency overrides used today`;
  emergencyModal.classList.add('active');
  emergencyReason.focus();
}

function closeEmergencyModal() {
  emergencyModal.classList.remove('active');
  emergencyReason.value = '';
}

async function handleEmergencySubmit() {
  const reason = emergencyReason.value.trim();
  if (!reason) return;

  closeEmergencyModal();
  isEmergencyMode = true;

  const text = `🚨 EMERGENCY: ${reason}`;
  appendUserMessage(text);
  conversationHistory.push({ role: 'user', parts: [{ text }] });

  await sendMessage({
    type: MESSAGE_TYPES.SAVE_MESSAGE,
    domain,
    date: today,
    message: { role: 'user', content: text }
  });

  await getAiResponse({ isEmergency: true });
}

// ── DOM Helpers ──────────────────────────────────────────────────────────────

function appendUserMessage(text) {
  const el = document.createElement('div');
  el.className = 'message user-message';

  const icon = document.createElement('span');
  icon.className = 'message-icon';
  icon.textContent = '👤';

  const bubble = document.createElement('div');
  bubble.className = 'message-bubble';
  const p = document.createElement('p');
  p.textContent = text;
  bubble.appendChild(p);

  el.appendChild(icon);
  el.appendChild(bubble);
  chatMessages.appendChild(el);
  scrollToBottom();
  return el;
}

function appendAiMessage(text, type = '', isHtml = false) {
  const el = document.createElement('div');
  el.className = `message ai-message${type ? ` decision-${type}` : ''}`;

  const icon = document.createElement('span');
  icon.className = 'message-icon';
  icon.textContent = '🤖';

  const bubble = document.createElement('div');
  bubble.className = 'message-bubble';
  const p = document.createElement('p');
  if (isHtml) {
    // Only used with hardcoded trusted extension HTML (API key warning)
    p.innerHTML = text;
  } else {
    // Render markdown using safe DOM methods (no innerHTML for user/AI content)
    renderMarkdownSafe(p, text);
  }
  bubble.appendChild(p);

  el.appendChild(icon);
  el.appendChild(bubble);
  chatMessages.appendChild(el);
  scrollToBottom();
  return el;
}

/**
 * Renders simple markdown (bold, italic, code, newlines) into a container
 * using only safe DOM APIs — no innerHTML for dynamic content.
 */
function renderMarkdownSafe(container, text) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\n)/);
  parts.forEach(part => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      const strong = document.createElement('strong');
      strong.textContent = part.slice(2, -2);
      container.appendChild(strong);
    } else if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      const em = document.createElement('em');
      em.textContent = part.slice(1, -1);
      container.appendChild(em);
    } else if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      const code = document.createElement('code');
      code.textContent = part.slice(1, -1);
      container.appendChild(code);
    } else if (part === '\n') {
      container.appendChild(document.createElement('br'));
    } else if (part) {
      container.appendChild(document.createTextNode(part));
    }
  });
}

function appendSystemNote(text) {
  const el = document.createElement('div');
  el.style.cssText = 'text-align:center;font-size:11px;color:#8a8a8a;padding:4px 0;';
  el.textContent = text;
  chatMessages.appendChild(el);
}

function appendTypingIndicator() {
  const el = document.createElement('div');
  el.className = 'message ai-message';
  el.innerHTML = `
    <span class="message-icon">🤖</span>
    <div class="message-bubble">
      <div class="typing-indicator">
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
        <div class="typing-dot"></div>
      </div>
    </div>
  `;
  chatMessages.appendChild(el);
  scrollToBottom();
  return el;
}

function clearWelcome() {
  const welcome = document.getElementById('welcomeMessage');
  if (welcome) welcome.remove();
}

function disableInput(placeholder = 'Input disabled') {
  userInput.disabled = true;
  userInput.placeholder = placeholder;
  sendBtn.disabled = true;
}

function scrollToBottom() {
  chatMessages.scrollTop = chatMessages.scrollHeight;
}

function showDecisionBanner(icon, text, type) {
  decisionBanner.style.display = 'flex';
  decisionBanner.className = `decision-banner ${type}`;
  decisionIcon.textContent = icon;
  decisionText.textContent = text;
  setTimeout(() => {
    decisionBanner.style.display = 'none';
  }, 4000);
}

function showFocusIndicator(session) {
  const el = document.createElement('div');
  el.className = 'focus-indicator';
  const remaining = Math.max(0, Math.round((session.startTime + session.duration * 60000 - Date.now()) / 60000));
  el.textContent = `${session.type === 'work' ? '🎯 Focus' : '☕ Break'}: ${remaining}m remaining`;
  document.body.appendChild(el);
}

// ── Utilities ────────────────────────────────────────────────────────────────

function escapeHtml(text) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
    .replace(/\n/g, '<br>');
}

function markdownToHtml(text) {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}

function isSafeUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function sendMessage(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, response => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
      } else {
        resolve(response);
      }
    });
  });
}

async function getTabId() {
  return new Promise(resolve => {
    chrome.tabs.getCurrent(tab => resolve(tab?.id || null));
  });
}

async function getPageTitle() {
  try {
    const resp = await sendMessage({ type: MESSAGE_TYPES.GET_TAB_TITLE, tabId });
    return resp?.title || '';
  } catch {
    return '';
  }
}

// ── Start ────────────────────────────────────────────────────────────────────

init().catch(console.error);
