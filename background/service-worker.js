import {
  getSettings,
  getBlocklist,
  saveBlocklist,
  getBlocklistEntry,
  addOrUpdateBlocklistEntry,
  getChatHistory,
  saveChatMessage,
  getStats,
  logBlock,
  logFocusSession,
  getFocusSession,
  saveFocusSession,
  getEmergencyOverrides,
  incrementEmergencyOverride,
  getAllowedUntil,
  setAllowedUntil,
  getTodayString,
  getDomainFromUrl
} from '../shared/storage.js';
import {
  MESSAGE_TYPES,
  BLOCKING_LEVELS,
  FOCUS_TYPES,
  ALARM_NAMES,
  DEFAULT_FOCUS_SESSION,
  TEMP_RULE_ID_START,
  TEMP_RULE_ID_END
} from '../shared/constants.js';
import { rebuildAllRules, addTempAllowRule } from './blocking-engine.js';

// ── Initialization ──────────────────────────────────────────────────────────

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', async () => {
  await clients.claim();
  await rebuildAllRules();
  setupDailyResetAlarm();
});

// ── Alarm Handler ────────────────────────────────────────────────────────────

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAMES.DAILY_RESET) {
    // Nothing special needed — storage reads always check today's date
    return;
  }

  if (alarm.name === ALARM_NAMES.FOCUS_TICK) {
    await handleFocusTick();
    return;
  }

  if (alarm.name.startsWith(ALARM_NAMES.REBLOCK_PREFIX)) {
    const domain = alarm.name.slice(ALARM_NAMES.REBLOCK_PREFIX.length);
    await setAllowedUntil(domain, null);
    await rebuildAllRules();
    return;
  }
});

async function setupDailyResetAlarm() {
  const existing = await chrome.alarms.get(ALARM_NAMES.DAILY_RESET);
  if (!existing) {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    chrome.alarms.create(ALARM_NAMES.DAILY_RESET, {
      when: tomorrow.getTime(),
      periodInMinutes: 24 * 60
    });
  }
}

// ── Focus Session ────────────────────────────────────────────────────────────

async function handleFocusTick() {
  const session = await getFocusSession();
  if (!session.active) {
    await chrome.alarms.clear(ALARM_NAMES.FOCUS_TICK);
    return;
  }

  const elapsed = Date.now() - session.startTime;
  const durationMs = session.duration * 60 * 1000;

  if (elapsed >= durationMs) {
    // Session ended
    const settings = await getSettings();
    const completedType = session.type;

    await logFocusSession({
      startTime: session.startTime,
      endTime: Date.now(),
      type: completedType,
      completed: true
    });

    if (completedType === FOCUS_TYPES.WORK) {
      // Start break
      const newSession = {
        active: true,
        type: FOCUS_TYPES.BREAK,
        startTime: Date.now(),
        duration: settings.focusBreakDuration,
        completedPomodoros: session.completedPomodoros + 1
      };
      await saveFocusSession(newSession);
      showFocusNotification('Break time! 🎉', `Work session complete! Take a ${settings.focusBreakDuration} minute break.`);
    } else {
      // Break ended, go idle
      const newSession = {
        active: false,
        type: FOCUS_TYPES.IDLE,
        startTime: null,
        duration: settings.focusWorkDuration,
        completedPomodoros: session.completedPomodoros
      };
      await saveFocusSession(newSession);
      await chrome.alarms.clear(ALARM_NAMES.FOCUS_TICK);
      showFocusNotification('Break over!', 'Ready to start a new work session?');
    }
  }
}

function showFocusNotification(title, message) {
  chrome.notifications.create({
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon48.png'),
    title,
    message
  });
}

// ── Message Handler ──────────────────────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender).then(sendResponse).catch(err => {
    console.error('[SW] Message error:', err);
    sendResponse({ error: err.message });
  });
  return true; // async response
});

async function handleMessage(msg, sender) {
  switch (msg.type) {
    case MESSAGE_TYPES.GET_CONTEXT:
      return getContext(msg, sender);

    case MESSAGE_TYPES.SAVE_MESSAGE:
      await saveChatMessage(msg.domain, msg.date, msg.message);
      return { ok: true };

    case MESSAGE_TYPES.ALLOW_ONCE:
      return allowOnce(msg, sender);

    case MESSAGE_TYPES.ALLOW_TIME:
      return allowTime(msg);

    case MESSAGE_TYPES.CHANGE_LEVEL:
      return changeLevel(msg);

    case MESSAGE_TYPES.LOG_BLOCK:
      await logBlock({ domain: msg.domain, url: msg.url, decision: msg.decision });
      return { ok: true };

    case MESSAGE_TYPES.GET_TAB_TITLE:
      return getTabTitle(msg.tabId);

    case MESSAGE_TYPES.EMERGENCY_OVERRIDE:
      return handleEmergencyOverride(msg, sender);

    case MESSAGE_TYPES.GET_FOCUS_SESSION:
      return getFocusSession();

    case MESSAGE_TYPES.START_FOCUS_SESSION: {
      const settings = await getSettings();
      const session = {
        active: true,
        type: FOCUS_TYPES.WORK,
        startTime: Date.now(),
        duration: settings.focusWorkDuration,
        completedPomodoros: (await getFocusSession()).completedPomodoros
      };
      await saveFocusSession(session);
      chrome.alarms.create(ALARM_NAMES.FOCUS_TICK, { periodInMinutes: 0.5 });
      return session;
    }

    case MESSAGE_TYPES.STOP_FOCUS_SESSION: {
      const current = await getFocusSession();
      if (current.active) {
        await logFocusSession({
          startTime: current.startTime,
          endTime: Date.now(),
          type: current.type,
          completed: false
        });
      }
      const settings = await getSettings();
      const stopped = {
        active: false,
        type: FOCUS_TYPES.IDLE,
        startTime: null,
        duration: settings.focusWorkDuration,
        completedPomodoros: current.completedPomodoros
      };
      await saveFocusSession(stopped);
      await chrome.alarms.clear(ALARM_NAMES.FOCUS_TICK);
      return stopped;
    }

    case MESSAGE_TYPES.REBUILD_RULES:
      await rebuildAllRules();
      return { ok: true };

    default:
      return { error: 'Unknown message type' };
  }
}

async function getContext(msg, sender) {
  const domain = getDomainFromUrl(msg.url);
  const today = getTodayString();
  const [settings, blocklist, chatHistory, stats, focusSession, emergencyOverrides, blocklistEntry] =
    await Promise.all([
      getSettings(),
      getBlocklist(),
      getChatHistory(domain, today),
      getStats(),
      getFocusSession(),
      getEmergencyOverrides(),
      getBlocklistEntry(domain)
    ]);

  return {
    domain,
    settings,
    blocklist,
    chatHistory,
    stats,
    focusSession,
    emergencyOverrides,
    blocklistEntry
  };
}

async function allowOnce(msg, sender) {
  const domain = getDomainFromUrl(msg.url);

  // Set allowed for 2 minutes (enough to navigate there)
  const twoMin = Date.now() + 2 * 60 * 1000;
  await setAllowedUntil(domain, twoMin);
  await addTempAllowRule(domain);

  // Redirect the tab
  if (msg.tabId) {
    await chrome.tabs.update(msg.tabId, { url: msg.url });

    // Listen for the tab to navigate away, then re-block
    const tabId = msg.tabId;
    const targetUrl = msg.url;
    const targetDomain = domain;

    const listener = async (navTabId, changeInfo, tab) => {
      if (navTabId !== tabId) return;
      if (changeInfo.status !== 'complete') return;

      const navDomain = getDomainFromUrl(tab.url || '');
      if (navDomain !== targetDomain) {
        chrome.tabs.onUpdated.removeListener(listener);
        await setAllowedUntil(targetDomain, null);
        await rebuildAllRules();
      }
    };

    chrome.tabs.onUpdated.addListener(listener);

    // Safety timeout: re-block after 2 minutes regardless
    setTimeout(async () => {
      chrome.tabs.onUpdated.removeListener(listener);
      await setAllowedUntil(domain, null);
      await rebuildAllRules();
    }, 2 * 60 * 1000);
  }

  return { ok: true };
}

async function allowTime(msg) {
  const { domain, durationMinutes } = msg;
  const allowedUntil = Date.now() + durationMinutes * 60 * 1000;
  await setAllowedUntil(domain, allowedUntil);
  await rebuildAllRules();

  // Set alarm to re-block
  const alarmName = `${ALARM_NAMES.REBLOCK_PREFIX}${domain}`;
  chrome.alarms.create(alarmName, { delayInMinutes: durationMinutes });

  return { ok: true, allowedUntil };
}

async function changeLevel(msg) {
  const { domain, newLevel } = msg;
  await addOrUpdateBlocklistEntry({ domain, level: newLevel });
  await rebuildAllRules();
  return { ok: true };
}

async function getTabTitle(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    return { title: tab.title || '' };
  } catch {
    return { title: '' };
  }
}

async function handleEmergencyOverride(msg, sender) {
  const { domain, durationMinutes = 30 } = msg;
  await incrementEmergencyOverride();

  const allowedUntil = Date.now() + durationMinutes * 60 * 1000;
  await setAllowedUntil(domain, allowedUntil);
  await rebuildAllRules();

  const alarmName = `${ALARM_NAMES.REBLOCK_PREFIX}${domain}`;
  chrome.alarms.create(alarmName, { delayInMinutes: durationMinutes });

  if (msg.tabId) {
    await chrome.tabs.update(msg.tabId, { url: msg.url });
  }

  return { ok: true, allowedUntil };
}
