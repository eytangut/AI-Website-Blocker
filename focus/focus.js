import { MESSAGE_TYPES, FOCUS_TYPES } from '../shared/constants.js';
import { getSettings, saveSettings, getStats, getFocusSession, getTodayString } from '../shared/storage.js';

let timerInterval = null;
let currentSession = null;
let settings = null;

async function init() {
  settings = await getSettings();
  currentSession = await getFocusSession();

  loadSettings();
  await renderHistory();
  renderTimer();

  document.getElementById('backBtn').addEventListener('click', e => {
    e.preventDefault();
    window.close();
  });
  document.getElementById('startBtn').addEventListener('click', startSession);
  document.getElementById('stopBtn').addEventListener('click', stopSession);
  document.getElementById('skipBtn').addEventListener('click', skipBreak);
  document.getElementById('saveSettingsBtn').addEventListener('click', saveSessionSettings);
}

function loadSettings() {
  document.getElementById('workDuration').value = settings.focusWorkDuration;
  document.getElementById('breakDuration').value = settings.focusBreakDuration;
  document.getElementById('workDurInfo').textContent = `${settings.focusWorkDuration} min`;
  document.getElementById('breakDurInfo').textContent = `${settings.focusBreakDuration} min`;
}

function renderTimer() {
  const typeLabel = document.getElementById('sessionTypeLabel');
  const timerDisplay = document.getElementById('timerDisplay');
  const startBtn = document.getElementById('startBtn');
  const stopBtn = document.getElementById('stopBtn');
  const skipBtn = document.getElementById('skipBtn');
  const timerCard = document.getElementById('timerCard');
  const progressFill = document.getElementById('progressFill');

  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }

  document.getElementById('pomodoroCount').textContent =
    `${currentSession.completedPomodoros} pomodoro${currentSession.completedPomodoros !== 1 ? 's' : ''} completed today`;

  if (!currentSession.active) {
    typeLabel.textContent = 'READY';
    typeLabel.className = 'session-type-label';
    timerDisplay.textContent = `${String(settings.focusWorkDuration).padStart(2, '0')}:00`;
    startBtn.style.display = 'inline-block';
    stopBtn.style.display = 'none';
    skipBtn.style.display = 'none';
    timerCard.classList.remove('break-mode');
    progressFill.className = 'session-progress-fill';
    progressFill.style.width = '0%';
    return;
  }

  const isBreak = currentSession.type === FOCUS_TYPES.BREAK;
  typeLabel.textContent = isBreak ? 'BREAK' : 'WORK';
  typeLabel.className = `session-type-label${isBreak ? ' break' : ''}`;
  timerCard.classList.toggle('break-mode', isBreak);
  progressFill.className = `session-progress-fill${isBreak ? ' break' : ''}`;

  startBtn.style.display = 'none';
  stopBtn.style.display = 'inline-block';
  skipBtn.style.display = isBreak ? 'inline-block' : 'none';

  function tick() {
    const totalMs = currentSession.duration * 60 * 1000;
    const elapsed = Date.now() - currentSession.startTime;
    const remaining = Math.max(0, totalMs - elapsed);
    const progress = Math.min(100, (elapsed / totalMs) * 100);

    const mins = Math.floor(remaining / 60000);
    const secs = Math.floor((remaining % 60000) / 1000);
    timerDisplay.textContent = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    progressFill.style.width = `${progress}%`;

    if (remaining === 0) {
      clearInterval(timerInterval);
      // Refresh session state from storage
      getFocusSession().then(s => {
        currentSession = s;
        renderTimer();
        renderHistory();
      });
    }
  }

  tick();
  timerInterval = setInterval(tick, 500);
}

async function startSession() {
  currentSession = await sendMsg({ type: MESSAGE_TYPES.START_FOCUS_SESSION });
  renderTimer();
}

async function stopSession() {
  currentSession = await sendMsg({ type: MESSAGE_TYPES.STOP_FOCUS_SESSION });
  renderTimer();
  await renderHistory();
}

async function skipBreak() {
  // Stop current break and start new work session
  await sendMsg({ type: MESSAGE_TYPES.STOP_FOCUS_SESSION });
  currentSession = await sendMsg({ type: MESSAGE_TYPES.START_FOCUS_SESSION });
  renderTimer();
}

async function saveSessionSettings() {
  const workDur = parseInt(document.getElementById('workDuration').value) || 25;
  const breakDur = parseInt(document.getElementById('breakDuration').value) || 5;
  settings.focusWorkDuration = workDur;
  settings.focusBreakDuration = breakDur;
  await saveSettings(settings);
  document.getElementById('workDurInfo').textContent = `${workDur} min`;
  document.getElementById('breakDurInfo').textContent = `${breakDur} min`;

  const btn = document.getElementById('saveSettingsBtn');
  btn.textContent = '✓ Saved';
  setTimeout(() => btn.textContent = 'Save Settings', 1500);
}

async function renderHistory() {
  const stats = await getStats();
  const today = getTodayString();
  const todayStart = new Date(today).getTime();

  const todaySessions = stats.focusSessions
    .filter(s => s.startTime >= todayStart)
    .sort((a, b) => b.startTime - a.startTime)
    .slice(0, 10);

  const container = document.getElementById('sessionHistory');

  if (todaySessions.length === 0) {
    container.innerHTML = '<div class="empty-state">No sessions yet today</div>';
    return;
  }

  container.innerHTML = todaySessions.map(s => {
    const start = new Date(s.startTime).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
    const dur = Math.round((s.endTime - s.startTime) / 60000);
    const status = s.completed ? '' : ' (stopped early)';
    return `
      <div class="session-item">
        <div class="session-item-left">
          <div class="session-dot ${s.type}"></div>
          <span>${s.type === FOCUS_TYPES.WORK ? 'Work' : 'Break'} ${status}</span>
        </div>
        <div style="display:flex;gap:16px;align-items:center">
          <span class="session-item-time">${start}</span>
          <span class="session-item-dur">${dur}m</span>
        </div>
      </div>
    `;
  }).join('');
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
