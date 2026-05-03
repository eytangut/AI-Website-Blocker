// Shared constants across the extension

export const BLOCKING_LEVELS = {
  NO_BLOCK: 'no_block',
  ALWAYS_BLOCK: 'always_block',
  TIME_BASED: 'time_based',
  AMBIGUOUS: 'ambiguous',
  PAGE_SPECIFIC: 'page_specific_block'
};

export const BLOCKING_LEVEL_LABELS = {
  no_block: 'Never Block',
  always_block: 'Always Block',
  time_based: 'Time-Based',
  ambiguous: 'Check In',
  page_specific_block: 'Page-Specific'
};

export const AI_DECISIONS = {
  DENY: 'deny',
  ALLOW_ONCE: 'allow_once',
  ALLOW_TIME: 'allow_time',
  CHANGE_LEVEL: 'change_level'
};

export const MESSAGE_TYPES = {
  GET_CONTEXT: 'GET_CONTEXT',
  SAVE_MESSAGE: 'SAVE_MESSAGE',
  ALLOW_ONCE: 'ALLOW_ONCE',
  ALLOW_TIME: 'ALLOW_TIME',
  CHANGE_LEVEL: 'CHANGE_LEVEL',
  LOG_BLOCK: 'LOG_BLOCK',
  GET_TAB_TITLE: 'GET_TAB_TITLE',
  EMERGENCY_OVERRIDE: 'EMERGENCY_OVERRIDE',
  NAVIGATE_TAB: 'NAVIGATE_TAB',
  GET_FOCUS_SESSION: 'GET_FOCUS_SESSION',
  START_FOCUS_SESSION: 'START_FOCUS_SESSION',
  STOP_FOCUS_SESSION: 'STOP_FOCUS_SESSION',
  FOCUS_TICK: 'FOCUS_TICK',
  REBUILD_RULES: 'REBUILD_RULES'
};

export const FOCUS_TYPES = {
  WORK: 'work',
  BREAK: 'break',
  IDLE: 'idle'
};

export const RULE_ID_START = 1;
export const RULE_ID_END = 9999;
export const TEMP_RULE_ID_START = 10000;
export const TEMP_RULE_ID_END = 19999;

export const DEFAULT_SETTINGS = {
  apiKey: '',
  model: 'gemini-2.0-flash',
  workSchedule: {
    enabled: false,
    days: [1, 2, 3, 4, 5],
    startTime: '09:00',
    endTime: '17:00'
  },
  focusWorkDuration: 25,
  focusBreakDuration: 5,
  emergencyOverrideLimit: 3,
  setupComplete: false
};

export const DEFAULT_FOCUS_SESSION = {
  active: false,
  type: FOCUS_TYPES.IDLE,
  startTime: null,
  duration: 25,
  completedPomodoros: 0
};

export const ALARM_NAMES = {
  FOCUS_TICK: 'focusTick',
  REBLOCK_PREFIX: 'reblock_',
  DAILY_RESET: 'dailyReset'
};
