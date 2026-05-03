import { getSettings, getStats, getProductivityReports, saveProductivityReport, getTodayString } from '../shared/storage.js';
import { generateProductivityReport } from '../shared/gemini-api.js';
import { FOCUS_TYPES, AI_DECISIONS } from '../shared/constants.js';

let stats = null;
let settings = null;
let daysRange = 7;

async function init() {
  [stats, settings] = await Promise.all([getStats(), getSettings()]);

  document.getElementById('backBtn').addEventListener('click', e => {
    e.preventDefault();
    window.close();
  });

  document.getElementById('timeRange').addEventListener('change', e => {
    daysRange = parseInt(e.target.value);
    renderAll();
  });

  document.getElementById('generateReportBtn').addEventListener('click', generateReport);

  renderAll();
  loadCachedReport();
}

function renderAll() {
  const cutoff = Date.now() - daysRange * 24 * 60 * 60 * 1000;
  const blocks = stats.blocks.filter(b => b.timestamp >= cutoff);
  const sessions = stats.focusSessions.filter(s => s.startTime >= cutoff);

  renderSummary(blocks, sessions);
  renderBarChart(blocks);
  renderTopDomains(blocks);
  renderDecisionChart(blocks);
}

// ── Summary ──────────────────────────────────────────────────────────────────

function renderSummary(blocks, sessions) {
  document.getElementById('totalBlocks').textContent = blocks.length;

  const focusMs = sessions
    .filter(s => s.type === FOCUS_TYPES.WORK)
    .reduce((sum, s) => sum + (s.endTime - s.startTime), 0);
  const focusHours = (focusMs / 3600000).toFixed(1);
  document.getElementById('focusHours').textContent = `${focusHours}h`;

  const allowed = blocks.filter(b =>
    b.decision === AI_DECISIONS.ALLOW_ONCE ||
    b.decision === AI_DECISIONS.ALLOW_TIME ||
    b.decision === AI_DECISIONS.CHANGE_LEVEL
  ).length;
  document.getElementById('allowedCount').textContent = allowed;

  const pomodoros = sessions.filter(s => s.type === FOCUS_TYPES.WORK && s.completed).length;
  document.getElementById('pomodoroTotal').textContent = pomodoros;
}

// ── Bar Chart ────────────────────────────────────────────────────────────────

function renderBarChart(blocks) {
  const svg = document.getElementById('blocksChart');
  const days = [];

  for (let i = daysRange - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    const dayStart = new Date(key).getTime();
    const dayEnd = dayStart + 86400000;
    const count = blocks.filter(b => b.timestamp >= dayStart && b.timestamp < dayEnd).length;
    days.push({ label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), count });
  }

  const maxCount = Math.max(...days.map(d => d.count), 1);
  const width = 800;
  const height = 200;
  const padding = { top: 20, right: 10, bottom: 40, left: 30 };
  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;
  const barW = Math.max(8, Math.floor(chartW / days.length) - 4);

  let svgContent = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">`;

  // Grid lines
  for (let i = 0; i <= 4; i++) {
    const y = padding.top + (chartH / 4) * i;
    const val = Math.round(maxCount * (1 - i / 4));
    svgContent += `<line x1="${padding.left}" y1="${y}" x2="${width - padding.right}" y2="${y}" stroke="#2a2a4a" stroke-width="1"/>`;
    if (i < 4) {
      svgContent += `<text x="${padding.left - 4}" y="${y + 4}" fill="#8a8a8a" font-size="10" text-anchor="end">${val}</text>`;
    }
  }

  // Bars and labels
  days.forEach((day, i) => {
    const x = padding.left + (chartW / days.length) * i + (chartW / days.length - barW) / 2;
    const barH = day.count > 0 ? Math.max(4, (day.count / maxCount) * chartH) : 2;
    const y = padding.top + chartH - barH;

    const hue = day.count > 0 ? '#6c63ff' : '#2a2a4a';

    svgContent += `<rect x="${x}" y="${y}" width="${barW}" height="${barH}" fill="${hue}" rx="3"/>`;

    if (day.count > 0) {
      svgContent += `<text x="${x + barW / 2}" y="${y - 4}" fill="#e0e0e0" font-size="10" text-anchor="middle">${day.count}</text>`;
    }

    // Show fewer labels when days range is large
    if (daysRange <= 14 || i % 2 === 0) {
      const shortLabel = daysRange <= 7 ? day.label.split(' ')[1] || day.label : day.label;
      svgContent += `<text x="${x + barW / 2}" y="${height - 8}" fill="#8a8a8a" font-size="10" text-anchor="middle">${shortLabel}</text>`;
    }
  });

  svgContent += '</svg>';
  svg.outerHTML = svgContent;
}

// ── Top Domains ──────────────────────────────────────────────────────────────

function renderTopDomains(blocks) {
  const counts = {};
  blocks.forEach(b => {
    counts[b.domain] = (counts[b.domain] || 0) + 1;
  });

  const sorted = Object.entries(counts)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 8);

  const container = document.getElementById('topDomains');

  if (sorted.length === 0) {
    container.innerHTML = '<div class="empty-state">No blocked domains in this period</div>';
    return;
  }

  const maxVal = sorted[0][1];

  container.innerHTML = '';
  sorted.forEach(([domain, count], i) => {
    const pct = Math.max(5, (count / maxVal) * 100);

    const item = document.createElement('div');
    item.className = 'top-item';

    const rank = document.createElement('div');
    rank.className = 'top-item-rank';
    rank.textContent = i + 1;

    const name = document.createElement('div');
    name.className = 'top-item-name';
    name.title = domain;
    name.textContent = domain;

    const barWrap = document.createElement('div');
    barWrap.className = 'top-item-bar-wrap';

    const bar = document.createElement('div');
    bar.className = 'top-item-bar';
    bar.style.width = `${pct}%`;

    const countEl = document.createElement('div');
    countEl.className = 'top-item-count';
    countEl.textContent = count;

    barWrap.appendChild(bar);
    barWrap.appendChild(countEl);
    item.appendChild(rank);
    item.appendChild(name);
    item.appendChild(barWrap);
    container.appendChild(item);
  });
}

// ── Decision Donut Chart ─────────────────────────────────────────────────────

function renderDecisionChart(blocks) {
  const counts = {
    blocked: 0,
    deny: 0,
    allow_once: 0,
    allow_time: 0,
    change_level: 0
  };

  blocks.forEach(b => {
    const d = b.decision || 'blocked';
    if (counts.hasOwnProperty(d)) counts[d]++;
    else counts.blocked++;
  });

  const colors = {
    blocked: '#e74c3c',
    deny: '#c0392b',
    allow_once: '#2ecc71',
    allow_time: '#27ae60',
    change_level: '#6c63ff'
  };

  const labels = {
    blocked: 'Blocked',
    deny: 'AI Denied',
    allow_once: 'Allowed Once',
    allow_time: 'Allowed (time)',
    change_level: 'Level Changed'
  };

  const entries = Object.entries(counts).filter(([, v]) => v > 0);
  const total = entries.reduce((s, [, v]) => s + v, 0);

  const svgEl = document.getElementById('decisionChart');
  const legendEl = document.getElementById('decisionLegend');

  if (total === 0) {
    svgEl.innerHTML = '<circle cx="60" cy="60" r="40" fill="none" stroke="#2a2a4a" stroke-width="20"/>';
    legendEl.innerHTML = '<div class="empty-state">No data</div>';
    return;
  }

  // Draw donut
  const cx = 60, cy = 60, r = 40, strokeW = 20;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  let svgInner = '';
  // Background circle
  svgInner += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#2a2a4a" stroke-width="${strokeW}"/>`;

  entries.forEach(([key, count]) => {
    const pct = count / total;
    const dash = pct * circumference;
    const gap = circumference - dash;
    const rotation = (offset * 360) - 90;
    svgInner += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${colors[key]}" stroke-width="${strokeW}"
      stroke-dasharray="${dash} ${gap}"
      transform="rotate(${rotation} ${cx} ${cy})"
      stroke-linecap="butt"/>`;
    offset += pct;
  });

  svgEl.innerHTML = svgInner;

  // Legend
  legendEl.innerHTML = entries.map(([key, count]) => `
    <div class="legend-item">
      <div class="legend-dot" style="background:${colors[key]}"></div>
      <div class="legend-label">${labels[key]}</div>
      <div class="legend-count">${count}</div>
    </div>
  `).join('');
}

// ── Productivity Report ──────────────────────────────────────────────────────

async function generateReport() {
  if (!settings.apiKey) {
    alert('Please configure your Gemini API key in Settings first.');
    return;
  }

  const btn = document.getElementById('generateReportBtn');
  const loadingEl = document.getElementById('reportLoading');
  const resultEl = document.getElementById('reportResult');

  btn.disabled = true;
  loadingEl.style.display = 'flex';
  resultEl.style.display = 'none';

  try {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const recentBlocks = stats.blocks.filter(b => b.timestamp >= cutoff);
    const recentSessions = stats.focusSessions.filter(s => s.startTime >= cutoff);

    // Build domain counts per day
    const blocksByDay = {};
    recentBlocks.forEach(b => {
      const day = new Date(b.timestamp).toISOString().slice(0, 10);
      blocksByDay[day] = (blocksByDay[day] || 0) + 1;
    });

    const domainCounts = {};
    recentBlocks.forEach(b => {
      domainCounts[b.domain] = (domainCounts[b.domain] || 0) + 1;
    });

    const decisions = {
      blocked: recentBlocks.filter(b => !b.decision || b.decision === 'blocked').length,
      denied: recentBlocks.filter(b => b.decision === 'deny').length,
      allowed: recentBlocks.filter(b => ['allow_once', 'allow_time', 'change_level'].includes(b.decision)).length
    };

    const focusMinutes = Math.round(
      recentSessions.filter(s => s.type === FOCUS_TYPES.WORK)
        .reduce((sum, s) => sum + (s.endTime - s.startTime), 0) / 60000
    );

    const statsData = {
      period: '7 days',
      totalBlocks: recentBlocks.length,
      blocksByDay,
      topBlockedDomains: Object.entries(domainCounts).sort(([,a],[,b])=>b-a).slice(0,5),
      decisions,
      focusMinutes,
      completedPomodoros: recentSessions.filter(s => s.type === FOCUS_TYPES.WORK && s.completed).length
    };

    const report = await generateProductivityReport(settings.apiKey, settings.model, statsData);
    const fullReport = { ...report, date: new Date().toISOString() };

    await saveProductivityReport(fullReport);
    displayReport(fullReport);
  } catch (err) {
    loadingEl.style.display = 'none';
    alert(`Error generating report: ${err.message}`);
  } finally {
    btn.disabled = false;
    loadingEl.style.display = 'none';
  }
}

async function loadCachedReport() {
  const reports = await getProductivityReports();
  if (reports.length > 0) {
    displayReport(reports[0]);
  }
}

function displayReport(report) {
  document.getElementById('reportLoading').style.display = 'none';
  document.getElementById('reportResult').style.display = 'flex';

  const scoreEl = document.getElementById('scoreValue');
  const scoreCircle = scoreEl.closest('.score-circle');
  scoreEl.textContent = report.score;

  // Color the score
  const score = report.score;
  let color = '#e74c3c';
  if (score >= 70) color = '#2ecc71';
  else if (score >= 40) color = '#f39c12';
  scoreCircle.style.borderColor = color;
  scoreEl.style.color = color;

  document.getElementById('reportSummary').textContent = report.summary;
  document.getElementById('reportDate').textContent =
    `Generated: ${new Date(report.date).toLocaleString()}`;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

init().catch(console.error);
