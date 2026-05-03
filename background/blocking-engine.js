import {
  getBlocklist,
  getAllowedUntil,
  getSettings
} from '../shared/storage.js';
import {
  BLOCKING_LEVELS,
  RULE_ID_START,
  RULE_ID_END
} from '../shared/constants.js';

function domainToRegex(domain) {
  // Escape backslashes first, then dots for safe regex construction
  const escaped = domain.replace(/\\/g, '\\\\').replace(/\./g, '\\.');
  return `^https?://([^/]*\\.)?${escaped}(/.*)?$`;
}

function pagePatternToRegex(pattern) {
  // Convert glob-style pattern to regex (escape backslashes and dots first)
  return pattern
    .replace(/\\/g, '\\\\')
    .replace(/\./g, '\\.')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
}

function isWithinSchedule(schedule) {
  if (!schedule || !schedule.enabled) return false;
  const now = new Date();
  const dayOfWeek = now.getDay() === 0 ? 7 : now.getDay(); // 1=Mon..7=Sun
  if (!schedule.days.includes(dayOfWeek)) return false;

  const [startH, startM] = schedule.startTime.split(':').map(Number);
  const [endH, endM] = schedule.endTime.split(':').map(Number);
  const startMinutes = startH * 60 + startM;
  const endMinutes = endH * 60 + endM;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return nowMinutes >= startMinutes && nowMinutes < endMinutes;
}

export async function shouldBlockEntry(entry, settings) {
  switch (entry.level) {
    case BLOCKING_LEVELS.NO_BLOCK:
      return false;
    case BLOCKING_LEVELS.ALWAYS_BLOCK:
    case BLOCKING_LEVELS.AMBIGUOUS:
      return true;
    case BLOCKING_LEVELS.TIME_BASED: {
      const sched = entry.schedule || settings.workSchedule;
      return isWithinSchedule(sched);
    }
    case BLOCKING_LEVELS.PAGE_SPECIFIC:
      // Page-specific is handled via URL patterns, domain rule still active
      return true;
    default:
      return false;
  }
}

export async function rebuildAllRules() {
  const blocklist = await getBlocklist();
  const settings = await getSettings();
  const blockedUrl = chrome.runtime.getURL('/blocked/blocked.html');

  // Get all existing dynamic rules to remove them
  const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
  const existingUserRuleIds = existingRules
    .filter(r => r.id >= RULE_ID_START && r.id <= RULE_ID_END)
    .map(r => r.id);

  const newRules = [];
  let ruleId = RULE_ID_START;

  for (const entry of blocklist) {
    if (ruleId > RULE_ID_END) break;

    const shouldBlock = await shouldBlockEntry(entry, settings);
    if (!shouldBlock) continue;

    // Check if temporarily allowed
    const allowedUntil = await getAllowedUntil(entry.domain);
    if (allowedUntil && Date.now() < allowedUntil) continue;

    if (entry.level === BLOCKING_LEVELS.PAGE_SPECIFIC && entry.urlPatterns?.length > 0) {
      for (const pattern of entry.urlPatterns) {
        if (ruleId > RULE_ID_END) break;
        newRules.push({
          id: ruleId++,
          priority: 1,
          action: {
            type: 'redirect',
            redirect: {
              regexSubstitution: `${blockedUrl}?url=\\0`
            }
          },
          condition: {
            regexFilter: pagePatternToRegex(pattern),
            resourceTypes: ['main_frame']
          }
        });
      }
    } else {
      newRules.push({
        id: ruleId++,
        priority: 1,
        action: {
          type: 'redirect',
          redirect: {
            regexSubstitution: `${blockedUrl}?url=\\0`
          }
        },
        condition: {
          regexFilter: domainToRegex(entry.domain),
          resourceTypes: ['main_frame']
        }
      });
    }
  }

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existingUserRuleIds,
    addRules: newRules
  });

  return newRules.length;
}

export async function addTempAllowRule(domain, ruleId) {
  const escaped = domain.replace(/\\/g, '\\\\').replace(/\./g, '\\.');
  const regex = `^https?://([^/]*\\.)?${escaped}(/.*)?$`;

  // Remove block rule for this domain temporarily by adding higher-priority allow rule
  // Actually, we just remove the block rule and let the alarm re-add it
  const existingRules = await chrome.declarativeNetRequest.getDynamicRules();
  const domainRuleIds = existingRules
    .filter(r => r.id >= RULE_ID_START && r.id <= RULE_ID_END)
    .filter(r => {
      try {
        return r.condition.regexFilter && r.condition.regexFilter.includes(escaped);
      } catch {
        return false;
      }
    })
    .map(r => r.id);

  if (domainRuleIds.length > 0) {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: domainRuleIds
    });
  }
}

export async function removeTempAllowRule(domain) {
  // Re-add the rule for this domain
  await rebuildAllRules();
}
