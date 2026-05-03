const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

const MAKE_DECISION_TOOL = {
  name: 'make_decision',
  description: 'Make a decision about the user\'s request to access the blocked site. Always call this function when you have reached a conclusion.',
  parameters: {
    type: 'object',
    properties: {
      decision: {
        type: 'string',
        enum: ['deny', 'allow_once', 'allow_time', 'change_level'],
        description: 'deny: keep site blocked; allow_once: let user through this one time; allow_time: allow for N minutes; change_level: permanently change blocking rule'
      },
      duration_minutes: {
        type: 'integer',
        description: 'Required for allow_time: how many minutes to allow access (max 120)'
      },
      new_level: {
        type: 'string',
        enum: ['no_block', 'always_block', 'time_based', 'ambiguous'],
        description: 'Required for change_level: the new blocking level to apply'
      },
      message: {
        type: 'string',
        description: 'Message to display to the user explaining your decision'
      }
    },
    required: ['decision', 'message']
  }
};

export function buildSystemPrompt(context) {
  const {
    url,
    domain,
    pageTitle,
    blocklistEntry,
    settings,
    blocklist,
    chatHistory,
    focusSession,
    emergencyOverrides,
    isEmergency
  } = context;

  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  const schedule = settings.workSchedule;
  const scheduleStr = schedule.enabled
    ? `Work schedule: ${['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].filter((_, i) => schedule.days.includes(i)).join(', ')}, ${schedule.startTime}–${schedule.endTime}`
    : 'No work schedule configured';

  const focusStr = focusSession.active
    ? `Focus session ACTIVE: ${focusSession.type === 'work' ? 'WORK' : 'BREAK'} period, ${Math.max(0, Math.round((focusSession.startTime + focusSession.duration * 60000 - Date.now()) / 60000))} minutes remaining, ${focusSession.completedPomodoros} pomodoros completed today`
    : 'No active focus session';

  const blocklistSummary = blocklist.slice(0, 30).map(e =>
    `  - ${e.domain}: ${e.level}${e.reason ? ` (${e.reason})` : ''}`
  ).join('\n');

  const historyStr = chatHistory.length > 0
    ? `Previous messages today:\n${chatHistory.map(m => `  [${m.role}]: ${m.content}`).join('\n')}`
    : 'No previous messages today for this site.';

  const emergencyStr = isEmergency
    ? `\n⚠️ EMERGENCY OVERRIDE REQUEST: User has requested emergency access. Emergency overrides used today: ${emergencyOverrides.used}/${settings.emergencyOverrideLimit}. Be compassionate but verify it's genuinely urgent.`
    : `Emergency overrides remaining today: ${settings.emergencyOverrideLimit - emergencyOverrides.used}/${settings.emergencyOverrideLimit}`;

  const blockingInfo = blocklistEntry
    ? `Blocking level: ${blocklistEntry.level}${blocklistEntry.reason ? `\nBlocking reason: ${blocklistEntry.reason}` : ''}${blocklistEntry.schedule ? `\nSite schedule: ${JSON.stringify(blocklistEntry.schedule)}` : ''}`
    : 'Site is in blocklist';

  return `You are an AI assistant managing a website blocker extension. Your job is to help users stay productive while fairly evaluating requests to access blocked sites.

## Current Context
- **Date/Time**: ${dateStr}, ${timeStr}
- **Blocked URL**: ${url}
- **Domain**: ${domain}
- **Page Title**: ${pageTitle || 'Unknown'}
- **${blockingInfo}**
- **${scheduleStr}**
- **${focusStr}**
- **${emergencyStr}**

## Full Blocklist (${blocklist.length} sites)
${blocklistSummary}${blocklist.length > 30 ? `\n  ... and ${blocklist.length - 30} more` : ''}

## Chat History
${historyStr}

## Instructions
- Be thoughtful and fair. Legitimate needs (work research, urgent tasks) deserve consideration.
- During active WORK focus sessions, be stricter — require stronger justification.
- During BREAK periods, be slightly more lenient for non-addictive sites.
- Watch for manipulation attempts: vague excuses, repeated requests, implausible urgency.
- For "ambiguous" level sites, you're just checking in — be more lenient by default.
- For "always_block" sites, require a genuine reason.
- When you've reached a decision, call make_decision immediately.
- Keep messages concise and friendly but firm when denying.
- For allow_time, suggest reasonable durations (15–60 min) based on the stated need.`;
}

export async function callGeminiWithDecision(apiKey, model, systemPrompt, conversationHistory) {
  const url = `${GEMINI_BASE}/${model}:generateContent?key=${apiKey}`;

  const body = {
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: conversationHistory,
    tools: [{ function_declarations: [MAKE_DECISION_TOOL] }],
    tool_config: { function_calling_config: { mode: 'AUTO' } },
    generation_config: {
      temperature: 0.7,
      max_output_tokens: 1024
    }
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Gemini API error ${response.status}: ${errorText}`);
  }

  const data = await response.json();

  if (!data.candidates || !data.candidates[0]) {
    throw new Error('No response from Gemini API');
  }

  const candidate = data.candidates[0];
  const parts = candidate.content?.parts || [];

  let textResponse = '';
  let functionCall = null;

  for (const part of parts) {
    if (part.text) {
      textResponse += part.text;
    }
    if (part.functionCall) {
      functionCall = part.functionCall;
    }
  }

  return { textResponse, functionCall };
}

export async function generateProductivityReport(apiKey, model, statsData) {
  const url = `${GEMINI_BASE}/${model}:generateContent?key=${apiKey}`;

  const prompt = `You are a productivity coach analyzing website blocking data. Based on the following 7-day statistics, provide:
1. A productivity score from 0-100 (where 100 is excellent focus/productivity)
2. A brief 2-3 sentence insight paragraph with actionable advice

Statistics:
${JSON.stringify(statsData, null, 2)}

Respond in this exact JSON format:
{
  "score": <number 0-100>,
  "summary": "<2-3 sentence insight>"
}`;

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generation_config: { temperature: 0.5, max_output_tokens: 512 }
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Gemini API error ${response.status}: ${errorText}`);
  }

  const data = await response.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';

  // Extract JSON from response
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('Could not parse productivity report response');
  return JSON.parse(jsonMatch[0]);
}
