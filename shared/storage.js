import { DEFAULT_SETTINGS, DEFAULT_FOCUS_SESSION } from './constants.js';

export async function getSettings() {
  const data = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
}

export async function saveSettings(settings) {
  await chrome.storage.local.set({ settings });
}

export async function getBlocklist() {
  const data = await chrome.storage.local.get('blocklist');
  return data.blocklist || [];
}

export async function saveBlocklist(blocklist) {
  await chrome.storage.local.set({ blocklist });
}

export async function getBlocklistEntry(domain) {
  const blocklist = await getBlocklist();
  return blocklist.find(e => e.domain === domain) || null;
}

export async function addOrUpdateBlocklistEntry(entry) {
  const blocklist = await getBlocklist();
  const idx = blocklist.findIndex(e => e.domain === entry.domain);
  if (idx >= 0) {
    blocklist[idx] = { ...blocklist[idx], ...entry };
  } else {
    blocklist.push({ ...entry, addedDate: entry.addedDate || new Date().toISOString() });
  }
  await saveBlocklist(blocklist);
}

export async function removeBlocklistEntry(domain) {
  const blocklist = await getBlocklist();
  await saveBlocklist(blocklist.filter(e => e.domain !== domain));
}

export async function getChatHistory(domain, date) {
  const key = `${domain}_${date}`;
  const data = await chrome.storage.local.get('chatHistory');
  const history = data.chatHistory || {};
  return history[key] || [];
}

export async function saveChatMessage(domain, date, message) {
  const key = `${domain}_${date}`;
  const data = await chrome.storage.local.get('chatHistory');
  const history = data.chatHistory || {};
  if (!history[key]) history[key] = [];
  history[key].push(message);
  // Keep only last 50 messages per key
  if (history[key].length > 50) history[key] = history[key].slice(-50);
  await chrome.storage.local.set({ chatHistory: history });
}

export async function getStats() {
  const data = await chrome.storage.local.get('stats');
  return data.stats || { blocks: [], focusSessions: [] };
}

export async function logBlock(entry) {
  const stats = await getStats();
  stats.blocks.push({ ...entry, timestamp: entry.timestamp || Date.now() });
  // Keep only last 10000 entries
  if (stats.blocks.length > 10000) stats.blocks = stats.blocks.slice(-10000);
  await chrome.storage.local.set({ stats });
}

export async function logFocusSession(session) {
  const stats = await getStats();
  stats.focusSessions.push(session);
  if (stats.focusSessions.length > 1000) stats.focusSessions = stats.focusSessions.slice(-1000);
  await chrome.storage.local.set({ stats });
}

export async function getFocusSession() {
  const data = await chrome.storage.local.get('focusSession');
  return data.focusSession || { ...DEFAULT_FOCUS_SESSION };
}

export async function saveFocusSession(session) {
  await chrome.storage.local.set({ focusSession: session });
}

export async function getProductivityReports() {
  const data = await chrome.storage.local.get('productivityReports');
  return data.productivityReports || [];
}

export async function saveProductivityReport(report) {
  const reports = await getProductivityReports();
  reports.unshift(report);
  if (reports.length > 30) reports.pop();
  await chrome.storage.local.set({ productivityReports: reports });
}

export async function getEmergencyOverrides() {
  const data = await chrome.storage.local.get('emergencyOverrides');
  const today = getTodayString();
  const stored = data.emergencyOverrides || { date: '', used: 0 };
  if (stored.date !== today) {
    return { date: today, used: 0 };
  }
  return stored;
}

export async function incrementEmergencyOverride() {
  const overrides = await getEmergencyOverrides();
  overrides.used += 1;
  await chrome.storage.local.set({ emergencyOverrides: overrides });
  return overrides;
}

export async function getAllowedUntil(domain) {
  const data = await chrome.storage.local.get('allowedUntil');
  const map = data.allowedUntil || {};
  return map[domain] || null;
}

export async function setAllowedUntil(domain, timestamp) {
  const data = await chrome.storage.local.get('allowedUntil');
  const map = data.allowedUntil || {};
  if (timestamp === null) {
    delete map[domain];
  } else {
    map[domain] = timestamp;
  }
  await chrome.storage.local.set({ allowedUntil: map });
}

export function getTodayString() {
  return new Date().toISOString().slice(0, 10);
}

export function getDomainFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
