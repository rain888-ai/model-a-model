// ============================================================================
// 《模了个型 · MODEL A MODEL》 — AI Faction War & Daily Speedrun Leaderboard
// Supports Cloudflare Pages + D1 (/api/leaderboard) with seamless local fallback
// ============================================================================

import { FACTIONS } from './models.js';
import { getBeijingDateKey, hashString, mulberry32 } from './levels.js';

const STORAGE_KEY = 'mam_profile_v1';
const RUNS_KEY = 'mam_local_runs_v1';

export function loadProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        nickname: parsed.nickname || '',
        factionId: parsed.factionId || 'gemini',
        lang: parsed.lang || 'zh',
        myClears: parsed.myClears || 0,
        myAttempts: parsed.myAttempts || 0,
        bestTimeSec: parsed.bestTimeSec || null,
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    nickname: '',
    factionId: 'gemini',
    lang: 'zh',
    myClears: 0,
    myAttempts: 0,
    bestTimeSec: null,
  };
}

export function saveProfile(profile) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore quota errors
  }
}

function loadLocalDailyStats(dateKey) {
  try {
    const raw = localStorage.getItem(RUNS_KEY);
    const all = raw ? JSON.parse(raw) : {};
    return all[dateKey] || { attempts: 0, clears: 0, factionClears: {}, speedruns: [] };
  } catch {
    return { attempts: 0, clears: 0, factionClears: {}, speedruns: [] };
  }
}

function saveLocalDailyStats(dateKey, data) {
  try {
    const raw = localStorage.getItem(RUNS_KEY);
    const all = raw ? JSON.parse(raw) : {};
    all[dateKey] = data;
    // Keep only recent 5 days
    const keys = Object.keys(all).sort().slice(-5);
    const trimmed = {};
    for (const k of keys) trimmed[k] = all[k];
    localStorage.setItem(RUNS_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore
  }
}

// Deterministic daily baseline that progresses naturally across Beijing daytime
// so the AI Faction War feels alive even when hosted purely on static GitHub Pages!
function buildDailyBaseline(dateKey) {
  const rng = mulberry32(hashString(`baseline-${dateKey}`));
  const bjNow = new Date(Date.now() + 8 * 3600 * 1000);
  const minutesToday = bjNow.getUTCHours() * 60 + bjNow.getUTCMinutes();
  const dayFactor = 0.28 + (minutesToday / 1440) * 0.92;

  const factionCounts = {};
  let totalClears = 0;
  for (const f of FACTIONS) {
    const base = Math.round((860 + rng() * 1450) * dayFactor);
    factionCounts[f.id] = base;
    totalClears += base;
  }

  // Authentic ~1.6% - 2.3% global clear rate vibe
  const rateRatio = 0.0155 + rng() * 0.0075;
  const totalAttempts = Math.round(totalClears / rateRatio);

  const sampleHandles = [
    'RainG999', 'TokenBurner', 'VibeCoder_X', 'DeepSeekFan', 'ClaudeMax200',
    'H100Scalper', 'Gemini2M', 'PromptWizard', 'ZeroShotGod', 'KimiReader',
    'OOM_Survivor', 'AI_Shepherd',
  ];
  const speedruns = [];
  for (let i = 0; i < 10; i++) {
    const faction = FACTIONS[Math.floor(rng() * FACTIONS.length)];
    const sec = Math.round(92 + i * 14 + rng() * 19);
    const propsUsed = i < 2 ? 0 : Math.floor(rng() * 4);
    speedruns.push({
      nickname: sampleHandles[i % sampleHandles.length],
      factionId: faction.id,
      timeSec: sec,
      propsUsed,
      isMe: false,
    });
  }
  speedruns.sort((a, b) => a.timeSec - b.timeSec);

  return {
    dateKey,
    totalAttempts,
    totalClears,
    factionCounts,
    speedruns,
  };
}

let apiKnownUnavailable = false;
function shouldUseLiveApi() {
  if (apiKnownUnavailable) return false;
  if (typeof window !== 'undefined') {
    const h = window.location.hostname;
    if (h === 'localhost' || h === '127.0.0.1' || h.endsWith('.github.io') || window.location.protocol === 'file:') {
      return !!window.MAM_ENABLE_API;
    }
  }
  return true;
}

export async function fetchLeaderboard() {
  const dateKey = getBeijingDateKey();
  const local = loadLocalDailyStats(dateKey);

  // Try live Cloudflare Pages + D1 API first if deployed
  if (shouldUseLiveApi()) {
    try {
      const res = await fetch(`/api/leaderboard?date=${encodeURIComponent(dateKey)}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (res.ok) {
        const json = await res.json();
        if (json && json.ok && json.factions) {
          return {
            mode: 'live',
            dateKey,
            totalAttempts: json.totalAttempts,
            totalClears: json.totalClears,
            clearRate: json.totalAttempts > 0 ? (json.totalClears / json.totalAttempts) * 100 : 1.84,
            factions: FACTIONS.map((f) => ({
              ...f,
              count: json.factions[f.id] || 0,
            })).sort((a, b) => b.count - a.count),
            speedruns: (json.speedruns || []).slice(0, 20),
          };
        }
      } else {
        apiKnownUnavailable = true;
      }
    } catch {
      apiKnownUnavailable = true;
    }
  }

  // Merge deterministic baseline + local player contributions
  const base = buildDailyBaseline(dateKey);
  const mergedFactions = FACTIONS.map((f) => ({
    ...f,
    count: (base.factionCounts[f.id] || 0) + (local.factionClears[f.id] || 0),
  })).sort((a, b) => b.count - a.count);

  const totalClears = base.totalClears + local.clears;
  const totalAttempts = base.totalAttempts + local.attempts;
  const speedruns = [...local.speedruns, ...base.speedruns]
    .sort((a, b) => a.timeSec - b.timeSec)
    .slice(0, 20);

  return {
    mode: 'local',
    dateKey,
    totalAttempts,
    totalClears,
    clearRate: totalAttempts > 0 ? (totalClears / totalAttempts) * 100 : 1.84,
    factions: mergedFactions,
    speedruns,
  };
}

export async function recordRunOutcome({
  won,
  isDaily,
  factionId,
  nickname,
  timeSec,
  propsUsed,
  leftTiles,
}) {
  const dateKey = getBeijingDateKey();
  const local = loadLocalDailyStats(dateKey);
  local.attempts += 1;

  const cleanName = (nickname || '').trim() || '算力驯羊师';
  if (won) {
    local.clears += 1;
    local.factionClears[factionId] = (local.factionClears[factionId] || 0) + 1;
    local.speedruns.push({
      nickname: cleanName,
      factionId,
      timeSec: Math.max(1, Math.round(timeSec)),
      propsUsed,
      isMe: true,
    });
    local.speedruns.sort((a, b) => a.timeSec - b.timeSec);
    local.speedruns = local.speedruns.slice(0, 15);
  }
  saveLocalDailyStats(dateKey, local);

  // Best-effort push to Cloudflare D1 API when available
  if (shouldUseLiveApi()) {
    try {
      const res = await fetch('/api/leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dateKey,
          won: !!won,
          isDaily: !!isDaily,
          factionId,
          nickname: cleanName,
          timeSec: Math.round(timeSec),
          propsUsed,
          leftTiles,
        }),
      });
      if (!res.ok) apiKnownUnavailable = true;
    } catch {
      apiKnownUnavailable = true;
    }
  }
}
