import { MESSAGE_TYPES, FOCUS_TYPES, BLOCKING_LEVELS } from '../shared/constants.js';
import { getSettings, getBlocklist, getStats, getFocusSession, getTodayString } from '../shared/storage.js';

let focusTimerInterval = null;

async function init() {
  const [settings, blocklist, stats, focusSession] = await Promise.all([
    getSettings(),
    getBlocklist(),
    getStats(),
    getFocusSession()
  ]);

  // Status indicator
  const statusEl = document.getElementById('statusIndicator');
  statusEl.textContent = settings.apiKey ? '● Active' : '⚠ No API key';
  statusEl.style.color = settings.apiKey ? '#2ecc71' : '#f39c12';

  // Today's blocks
  const today = getTodayString();
  const todayStart = new Date(today).getTime();
  const todayBlocks = stats.blocks.filter(b => b.timestamp >= todayStart).length;
  document.getElementById('todayBlocks').textContent = todayBlocks;

  // Rule count
  document.getElementById('ruleCount').textContent = blocklist.filter(
    e => e.level !== BLOCKING_LEVELS.NO_BLOCK
  ).length;

  // Focus minutes today
  const focusMinutes = Math.round(
    stats.focusSessions
      .filter(s => s.startTime >= todayStart && s.type === FOCUS_TYPES.WORK)
      .reduce((sum, s) => sum + (s.endTime - s.startTime), 0) / 60000
  );
  document.getElementById('focusMinutes').textContent = `${focusMinutes}m`;

  // Blocklist summary
  document.getElementById('alwaysBlockCount').textContent =
    blocklist.filter(e => e.level === BLOCKING_LEVELS.ALWAYS_BLOCK).length;
  document.getElementById('timeBasedCount').textContent =
    blocklist.filter(e => e.level === BLOCKING_LEVELS.TIME_BASED).length;
  document.getElementById('ambiguousCount').textContent =
    blocklist.filter(e => e.level === BLOCKING_LEVELS.AMBIGUOUS).length;

  // Focus session UI
  renderFocusSession(focusSession, settings);

  // Event listeners
  document.getElementById('openSettings').addEventListener('click', openSettings);
  document.getElementById('openSettingsNav').addEventListener('click', openSettings);
  document.getElementById('openStats').addEventListener('click', () => openPage('stats/stats.html'));
  document.getElementById('openFocus').addEventListener('click', () => openPage('focus/focus.html'));
  document.getElementById('startFocusBtn').addEventListener('click', startFocus);
  document.getElementById('stopFocusBtn').addEventListener('click', stopFocus);
}

function renderFocusSession(session, settings) {
  const idleEl = document.getElementById('focusIdle');
  const activeEl = document.getElementById('focusActive');

  if (session.active) {
    idleEl.style.display = 'none';
    activeEl.style.display = 'flex';

    const badge = document.getElementById('focusTypeBadge');
    badge.textContent = session.type === FOCUS_TYPES.WORK ? 'WORK' : 'BREAK';
    badge.className = `focus-type-badge${session.type === FOCUS_TYPES.BREAK ? ' break' : ''}`;

    document.getElementById('focusPomodoroCount').textContent =
      `${session.completedPomodoros} pomodoro${session.completedPomodoros !== 1 ? 's' : ''} today`;

    updateFocusTimer(session);
    focusTimerInterval = setInterval(() => updateFocusTimer(session), 1000);
  } else {
    idleEl.style.display = 'flex';
    activeEl.style.display = 'none';
  }
}

function updateFocusTimer(session) {
  const endTime = session.startTime + session.duration * 60 * 1000;
  const remaining = Math.max(0, endTime - Date.now());
  const mins = Math.floor(remaining / 60000);
  const secs = Math.floor((remaining % 60000) / 1000);
  document.getElementById('focusTimeRemaining').textContent =
    `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function startFocus() {
  const btn = document.getElementById('startFocusBtn');
  btn.disabled = true;
  btn.textContent = 'Starting...';

  const session = await sendMsg({ type: MESSAGE_TYPES.START_FOCUS_SESSION });
  const settings = await getSettings();
  renderFocusSession(session, settings);
}

async function stopFocus() {
  if (focusTimerInterval) {
    clearInterval(focusTimerInterval);
    focusTimerInterval = null;
  }
  await sendMsg({ type: MESSAGE_TYPES.STOP_FOCUS_SESSION });
  document.getElementById('focusIdle').style.display = 'flex';
  document.getElementById('focusActive').style.display = 'none';
}

function openSettings() {
  chrome.runtime.openOptionsPage();
}

function openPage(path) {
  chrome.tabs.create({ url: chrome.runtime.getURL(path) });
}

function sendMsg(msg) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(msg, response => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve(response);
    });
  });
}

init().catch(console.error);
