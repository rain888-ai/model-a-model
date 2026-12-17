// ============================================================================
// 《模了个型 · MODEL A MODEL》 — Live Global Synced Leaderboard Client
// Architecture aligned with xiangnningm.pages.dev & swordfront:
//  - Persistent browser-bound clientId & Play-First Claim-Later identity
//  - Same-origin Cloudflare Pages Functions (/api/*) or custom MODEL_A_MODEL_API_BASE
//  - Graceful fallback to cached/seeded daily & all-time snapshots on static hosts
//  - Segmented run session start/submit + anti-tamper checkpoints
//  - 30-day automatic offline pending queue & batch retry on reconnect/refresh
// ============================================================================

import { FACTIONS } from './models.js?v=5';
import { getBeijingDateKey, hashString, mulberry32 } from './levels.js?v=5';

export const STAGE2_TOTAL_TILES = 168;

const PROFILE_KEY = 'mam_profile_v1';
const CLIENT_ID_KEY = 'mam_client_id_v1';
const CACHE_KEY = 'mam_lb_cache_v2';
const QUEUE_KEY = 'mam_lb_pending_v2';
const THIRTY_DAYS_MS = 30 * 86400 * 1000;

function generateClientId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'mam_' + crypto.randomUUID().replace(/-/g, '');
  }
  return 'mam_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function getOrCreateClientId() {
  try {
    let id = localStorage.getItem(CLIENT_ID_KEY);
    if (id && /^[a-zA-Z0-9_-]{8,64}$/.test(id)) return id;
    id = generateClientId();
    localStorage.setItem(CLIENT_ID_KEY, id);
    return id;
  } catch {
    return generateClientId();
  }
}

// 1-14 chars: strips leading @, allows CJK, Kana, letters, digits, space, . _ · -
export function sanitizeNicknameClient(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/^@+/, '')
    .replace(/\s+/g, ' ')
    .replace(/[^\u4e00-\u9fa5\u3040-\u30ffA-Za-z0-9 ._·-]/g, '')
    .trim()
    .slice(0, 14);
}

export function formatSyncClock(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${mi}`;
}

// Mirrors server-authoritative computeRunScore in functions/api/_shared.js
export function computeRunScore({
  won = false,
  clearedTiles = 0,
  timeSec = 1,
  propsUsed = 0,
  reviveUsed = false,
}) {
  const cleared = Math.max(0, Math.min(STAGE2_TOTAL_TILES, Math.floor(Number(clearedTiles) || 0)));
  const sec = Math.max(1, Math.min(14400, Math.floor(Number(timeSec) || 1)));
  const props = Math.max(0, Math.min(3, Math.floor(Number(propsUsed) || 0)));
  const revived = Boolean(reviveUsed);

  if (won && cleared >= STAGE2_TOTAL_TILES) {
    const toolBonus = props === 0 && !revived
      ? 18000
      : Math.max(0, 12000 - props * 3000 - (revived ? 4000 : 0));
    const speedBonus = Math.max(0, 12000 - sec * 15);
    return 100000 + toolBonus + speedBonus;
  }

  const tilePts = cleared * 400;
  const paceBonus = cleared >= 3 ? Math.max(0, 600 - Math.min(600, sec)) : 100;
  return tilePts + paceBonus;
}

function assignLocalTiedRanks(rows) {
  let prev = null;
  let rank = 0;
  return rows.map((r, i) => {
    if (prev === null || r.score !== prev) {
      rank = i + 1;
      prev = r.score;
    }
    return { ...r, rank };
  });
}

// ============================================================================
// Local Profile & Run History Persistence (backward-compatible with v1)
// ============================================================================
export function loadProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        nickname: sanitizeNicknameClient(parsed.nickname || ''),
        factionId: parsed.factionId || 'gemini',
        lang: parsed.lang || 'zh',
        myClears: parsed.myClears || 0,
        myAttempts: parsed.myAttempts || 0,
        bestTimeSec: parsed.bestTimeSec || null,
        bestScore: parsed.bestScore || 0,
        bestRun: parsed.bestRun || null,
        dailyBest: parsed.dailyBest && typeof parsed.dailyBest === 'object' ? parsed.dailyBest : {},
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, 25) : [],
        dailyLocalFactions:
          parsed.dailyLocalFactions && typeof parsed.dailyLocalFactions === 'object'
            ? parsed.dailyLocalFactions
            : {},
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
    bestScore: 0,
    bestRun: null,
    dailyBest: {},
    history: [],
    dailyLocalFactions: {},
  };
}

export function saveProfile(profile) {
  try {
    // Trim daily maps to recent 5 days so storage stays tiny
    const trimDailyMap = (obj) => {
      if (!obj || typeof obj !== 'object') return {};
      const keys = Object.keys(obj).sort().slice(-5);
      const out = {};
      for (const k of keys) out[k] = obj[k];
      return out;
    };
    const toSave = {
      ...profile,
      dailyBest: trimDailyMap(profile.dailyBest),
      dailyLocalFactions: trimDailyMap(profile.dailyLocalFactions),
      history: Array.isArray(profile.history) ? profile.history.slice(0, 25) : [],
    };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(toSave));
  } catch {
    // ignore quota errors
  }
}

export function recordLocalRun(profile, run) {
  const dateKey = run.dateKey || getBeijingDateKey();
  const score = computeRunScore(run);
  const entry = {
    dateKey,
    ts: Date.now(),
    won: Boolean(run.won),
    isDaily: run.isDaily !== false,
    factionId: run.factionId || profile.factionId || 'gemini',
    nickname: sanitizeNicknameClient(run.nickname || profile.nickname || ''),
    clearedTiles: Math.max(0, Math.min(STAGE2_TOTAL_TILES, Math.floor(run.clearedTiles || 0))),
    leftTiles: Math.max(0, Math.min(STAGE2_TOTAL_TILES, Math.floor(run.leftTiles || 0))),
    timeSec: Math.max(1, Math.round(run.timeSec || 1)),
    propsUsed: Math.max(0, Math.min(3, Math.floor(run.propsUsed || 0))),
    reviveUsed: Boolean(run.reviveUsed),
    score,
  };

  profile.myAttempts = (profile.myAttempts || 0) + 1;
  if (entry.won) {
    profile.myClears = (profile.myClears || 0) + 1;
    if (!profile.bestTimeSec || entry.timeSec < profile.bestTimeSec) {
      profile.bestTimeSec = entry.timeSec;
    }
  }

  // Update daily local faction/clear tally
  if (!profile.dailyLocalFactions) profile.dailyLocalFactions = {};
  const df = profile.dailyLocalFactions[dateKey] || { attempts: 0, clears: 0, factionClears: {} };
  df.attempts += 1;
  if (entry.won) {
    df.clears += 1;
    df.factionClears[entry.factionId] = (df.factionClears[entry.factionId] || 0) + 1;
  }
  profile.dailyLocalFactions[dateKey] = df;

  // Update all-time & daily best run
  if (!profile.bestRun || entry.score > (profile.bestRun.score || 0)) {
    profile.bestRun = { ...entry };
    profile.bestScore = entry.score;
  } else if (entry.nickname && profile.bestRun) {
    profile.bestRun.nickname = entry.nickname;
  }

  if (!profile.dailyBest) profile.dailyBest = {};
  const prevDaily = profile.dailyBest[dateKey];
  if (!prevDaily || entry.score > (prevDaily.score || 0)) {
    profile.dailyBest[dateKey] = { ...entry };
  } else if (entry.nickname && prevDaily) {
    prevDaily.nickname = entry.nickname;
  }

  // Prepend to local run history
  if (!Array.isArray(profile.history)) profile.history = [];
  profile.history.unshift(entry);
  profile.history = profile.history.slice(0, 25);

  saveProfile(profile);
  return entry;
}

export function backfillLocalNickname(profile, nickname) {
  const clean = sanitizeNicknameClient(nickname);
  if (!clean) return;
  profile.nickname = clean;
  if (profile.bestRun) profile.bestRun.nickname = clean;
  if (profile.dailyBest) {
    for (const k of Object.keys(profile.dailyBest)) {
      if (profile.dailyBest[k]) profile.dailyBest[k].nickname = clean;
    }
  }
  if (Array.isArray(profile.history)) {
    for (const h of profile.history) {
      if (h) h.nickname = clean;
    }
  }
  saveProfile(profile);
}

// ============================================================================
// Deterministic Community Baseline (for offline / static GitHub Pages fallback)
// ============================================================================
function buildDailyBaseline(dateKey) {
  const rng = mulberry32(hashString(`baseline-v3-${dateKey}`));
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

  const rateRatio = 0.0155 + rng() * 0.0075;
  const totalAttempts = Math.round(totalClears / rateRatio);

  const seedSpecs = [
    { name: 'RainG999', factionId: 'gemini', won: true, clearedTiles: 168, leftTiles: 0, timeSec: Math.round(138 + rng() * 35), propsUsed: 0, reviveUsed: false },
    { name: 'DeepSeekFan', factionId: 'deepseek', won: true, clearedTiles: 168, leftTiles: 0, timeSec: Math.round(176 + rng() * 38), propsUsed: 0, reviveUsed: false },
    { name: 'TokenBurner', factionId: 'gpt', won: true, clearedTiles: 168, leftTiles: 0, timeSec: Math.round(218 + rng() * 44), propsUsed: 0, reviveUsed: false },
    { name: 'ClaudeMax200', factionId: 'claude', won: true, clearedTiles: 168, leftTiles: 0, timeSec: Math.round(240 + rng() * 55), propsUsed: 1, reviveUsed: false },
    { name: 'GrokColossus', factionId: 'grok', won: true, clearedTiles: 168, leftTiles: 0, timeSec: Math.round(272 + rng() * 60), propsUsed: 2, reviveUsed: false },
    { name: 'Kimi200K', factionId: 'kimi', won: true, clearedTiles: 168, leftTiles: 0, timeSec: Math.round(315 + rng() * 65), propsUsed: 3, reviveUsed: false },
    { name: '豆包红围巾', factionId: 'doubao', won: false, clearedTiles: 159, leftTiles: 9, timeSec: Math.round(250 + rng() * 50), propsUsed: 3, reviveUsed: true },
    { name: 'Qwen开源王', factionId: 'qwen', won: false, clearedTiles: 147, leftTiles: 21, timeSec: Math.round(215 + rng() * 45), propsUsed: 2, reviveUsed: true },
    { name: 'VibeCoder_X', factionId: 'gpt', won: false, clearedTiles: 120, leftTiles: 48, timeSec: Math.round(175 + rng() * 40), propsUsed: 1, reviveUsed: true },
    { name: 'OOM_Survivor', factionId: 'claude', won: false, clearedTiles: 78, leftTiles: 90, timeSec: Math.round(118 + rng() * 35), propsUsed: 0, reviveUsed: false },
  ];

  const rows = seedSpecs.map((s) => ({
    ...s,
    score: computeRunScore(s),
    isMe: false,
  }));
  rows.sort((a, b) => b.score - a.score);

  return {
    dateKey,
    totalAttempts,
    totalClears,
    factionCounts,
    rows,
  };
}

function buildAllTimeBaseline() {
  const seedSpecs = [
    { name: 'RainG999', factionId: 'gemini', won: true, clearedTiles: 168, leftTiles: 0, timeSec: 126, propsUsed: 0, reviveUsed: false },
    { name: 'ZeroShotGod', factionId: 'deepseek', won: true, clearedTiles: 168, leftTiles: 0, timeSec: 152, propsUsed: 0, reviveUsed: false },
    { name: 'H100Scalper', factionId: 'gpt', won: true, clearedTiles: 168, leftTiles: 0, timeSec: 184, propsUsed: 0, reviveUsed: false },
    { name: 'PromptWizard', factionId: 'claude', won: true, clearedTiles: 168, leftTiles: 0, timeSec: 215, propsUsed: 0, reviveUsed: false },
    { name: 'Gemini2M', factionId: 'gemini', won: true, clearedTiles: 168, leftTiles: 0, timeSec: 248, propsUsed: 1, reviveUsed: false },
    { name: 'GrokRealTime', factionId: 'grok', won: true, clearedTiles: 168, leftTiles: 0, timeSec: 282, propsUsed: 2, reviveUsed: false },
    { name: 'KimiReader', factionId: 'kimi', won: true, clearedTiles: 168, leftTiles: 0, timeSec: 328, propsUsed: 3, reviveUsed: false },
    { name: '豆包大帝', factionId: 'doubao', won: false, clearedTiles: 162, leftTiles: 6, timeSec: 265, propsUsed: 3, reviveUsed: true },
    { name: '千问炼丹师', factionId: 'qwen', won: false, clearedTiles: 141, leftTiles: 27, timeSec: 210, propsUsed: 2, reviveUsed: true },
    { name: 'AI_Shepherd', factionId: 'gpt', won: false, clearedTiles: 96, leftTiles: 72, timeSec: 150, propsUsed: 1, reviveUsed: false },
  ];
  return seedSpecs
    .map((s) => ({ ...s, score: computeRunScore(s), isMe: false }))
    .sort((a, b) => b.score - a.score);
}

// ============================================================================
// LeaderboardClient (mirrors swordfront/xiangni full-stack live sync client)
// ============================================================================
export class LeaderboardClient {
  constructor() {
    this.clientId = getOrCreateClientId();
    this.apiBase = this.detectApiBase();
    // 'live' | 'syncing' | 'retry' | 'local'
    this.status = this.apiBase ? 'syncing' : 'local';
    this.lastSyncAt = 0;
    this.dateKey = getBeijingDateKey();
    this.cache = this.loadCache();
    this.pendingQueue = this.loadQueue();
    this.activeSession = null;
    this.onChange = null;
  }

  detectApiBase() {
    if (
      typeof window !== 'undefined' &&
      typeof window.MODEL_A_MODEL_API_BASE === 'string' &&
      window.MODEL_A_MODEL_API_BASE.trim()
    ) {
      return window.MODEL_A_MODEL_API_BASE.replace(/\/+$/, '');
    }
    if (typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:')) {
      // GitHub Pages is pure static hosting; activate /api automatically on Cloudflare Pages or local dev-api.mjs
      if (location.hostname.endsWith('.github.io')) return '';
      return '/api';
    }
    return '';
  }

  loadCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore
    }
    return { daily: null, all: null };
  }

  saveCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(this.cache));
    } catch {
      // ignore
    }
  }

  loadQueue() {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      const cutoff = Date.now() - THIRTY_DAYS_MS;
      return arr.filter((item) => item && (item.startedAtClient || 0) >= cutoff).slice(-20);
    } catch {
      return [];
    }
  }

  saveQueue() {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(this.pendingQueue));
    } catch {
      // ignore
    }
  }

  emitChange() {
    if (typeof this.onChange === 'function') this.onChange();
  }

  async fetchJson(path, opts = {}, timeoutMs = 4500) {
    if (!this.apiBase) throw new Error('NO_API_BASE');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const resp = await fetch(`${this.apiBase}${path}`, {
        ...opts,
        signal: ctrl.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(opts.headers || {}),
        },
      });
      const ct = resp.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        throw new Error(`NON_JSON_${resp.status}`);
      }
      const data = await resp.json();
      return { httpOk: resp.ok, status: resp.status, data };
    } finally {
      clearTimeout(timer);
    }
  }

  async refreshBoard(tab = 'daily') {
    const t = tab === 'all' ? 'all' : 'daily';
    const dateKey = getBeijingDateKey();
    this.dateKey = dateKey;

    if (!this.apiBase) {
      this.status = 'local';
      this.emitChange();
      return null;
    }

    try {
      const { httpOk, data } = await this.fetchJson(
        `/leaderboard?tab=${t}&date=${encodeURIComponent(dateKey)}&clientId=${encodeURIComponent(this.clientId)}`,
        { method: 'GET' }
      );
      if (httpOk && data && data.ok && Array.isArray(data.rows)) {
        this.cache[t] = {
          rows: data.rows,
          me: data.me || null,
          totalPlayers: data.totalPlayers || data.rows.length,
          totalAttempts: data.totalAttempts || 0,
          totalClears: data.totalClears || 0,
          factions: data.factions || null,
          dateKey: data.dateKey || dateKey,
          serverTime: data.serverTime || Date.now(),
        };
        this.dateKey = data.dateKey || dateKey;
        this.lastSyncAt = data.serverTime || Date.now();
        this.status = this.pendingQueue.length > 0 ? 'retry' : 'live';
        this.saveCache();
        this.emitChange();
        return this.cache[t];
      }
      this.status = this.pendingQueue.length > 0 ? 'retry' : 'local';
      this.emitChange();
      return null;
    } catch {
      this.status = this.pendingQueue.length > 0 ? 'retry' : 'local';
      this.emitChange();
      return null;
    }
  }

  async syncAllAndFlush(nickname = '', factionId = 'gemini', profile = null) {
    await this.flushPendingQueue(nickname, factionId);
    await Promise.all([this.refreshBoard('daily'), this.refreshBoard('all')]);
    if (profile && this.status === 'live') {
      await this.backSyncLocalBestIfNeeded(profile);
    }
  }

  async backSyncLocalBestIfNeeded(profile) {
    if (!this.apiBase || !profile) return;
    const today = getBeijingDateKey();
    const candidates = [];
    const dailyRun = profile.dailyBest?.[today];
    if (dailyRun && dailyRun.score > 0 && !dailyRun.syncedToCloud) {
      candidates.push({ run: dailyRun, remoteMe: this.cache.daily?.me || null });
    }
    const allRun = profile.bestRun;
    if (
      allRun &&
      allRun.score > 0 &&
      !allRun.syncedToCloud &&
      (!dailyRun || allRun.dateKey !== today || allRun.score > dailyRun.score)
    ) {
      candidates.push({ run: allRun, remoteMe: this.cache.all?.me || null });
    }
    if (!candidates.length) return;

    let syncedAny = false;
    for (const { run, remoteMe } of candidates) {
      if (remoteMe && Number(remoteMe.score || 0) >= Number(run.score || 0)) {
        run.syncedToCloud = true;
        saveProfile(profile);
        continue;
      }
      const timeSec = Math.max(1, Math.round(run.timeSec || 1));
      const runEndTs = Number(run.ts || Date.now());
      const payload = {
        clientId: this.clientId,
        nickname: sanitizeNicknameClient(profile.nickname || run.nickname || ''),
        factionId: run.factionId || profile.factionId || 'gemini',
        startedAtClient: runEndTs - timeSec * 1000,
        isDaily: run.isDaily !== false,
        won: Boolean(run.won),
        totalTiles: STAGE2_TOTAL_TILES,
        clearedTiles: Number(run.clearedTiles ?? (run.won ? STAGE2_TOTAL_TILES : 0)),
        leftTiles: Number(run.leftTiles ?? (run.won ? 0 : STAGE2_TOTAL_TILES)),
        timeSec,
        propsUsed: Number(run.propsUsed || 0),
        reviveUsed: Boolean(run.reviveUsed),
        checkpoints: [],
      };
      try {
        const { httpOk, status, data } = await this.fetchJson(
          '/run/submit',
          { method: 'POST', body: JSON.stringify(payload) },
          4500
        );
        if ((httpOk && data && data.ok) || status === 422 || status === 409 || status === 400) {
          run.syncedToCloud = true;
          saveProfile(profile);
          if (httpOk && data && data.ok) syncedAny = true;
        }
      } catch {
        break;
      }
    }

    if (syncedAny) {
      await Promise.all([this.refreshBoard('daily'), this.refreshBoard('all')]);
    }
  }

  async startRunSession(isDaily = true) {
    this.activeSession = {
      runId: null,
      runToken: null,
      startedAtClient: Date.now(),
      isDaily: Boolean(isDaily),
      checkpoints: [],
    };
    if (!this.apiBase) {
      this.status = 'local';
      this.emitChange();
      return;
    }
    try {
      const { httpOk, data } = await this.fetchJson(
        '/run/start',
        {
          method: 'POST',
          body: JSON.stringify({ clientId: this.clientId, isDaily: Boolean(isDaily) }),
        },
        3200
      );
      if (httpOk && data && data.ok) {
        this.activeSession.runId = data.runId;
        this.activeSession.runToken = data.runToken;
        this.dateKey = data.dateKey || this.dateKey;
        this.status = this.pendingQueue.length > 0 ? 'retry' : 'live';
        this.emitChange();
      } else {
        this.status = this.pendingQueue.length > 0 ? 'retry' : 'local';
        this.emitChange();
      }
    } catch {
      this.status = 'local';
      this.emitChange();
    }
  }

  recordCheckpoint(clearedTiles, leftTiles) {
    if (!this.activeSession) return;
    if (this.activeSession.checkpoints.length >= 60) return;
    this.activeSession.checkpoints.push({
      t: Math.floor((Date.now() - this.activeSession.startedAtClient) / 1000),
      c: Math.floor(clearedTiles),
      l: Math.floor(leftTiles),
    });
  }

  async submitRun(runPayload, profile) {
    const sess = this.activeSession || {
      runId: null,
      runToken: null,
      startedAtClient: Date.now(),
      isDaily: runPayload.isDaily !== false,
      checkpoints: [],
    };
    this.activeSession = null;

    // Immediately record locally so player never loses progress even offline
    const localEntry = recordLocalRun(profile, runPayload);

    const payload = {
      clientId: this.clientId,
      nickname: sanitizeNicknameClient(runPayload.nickname || profile.nickname || ''),
      factionId: localEntry.factionId,
      runId: sess.runId,
      runToken: sess.runToken,
      startedAtClient: sess.startedAtClient,
      isDaily: localEntry.isDaily,
      won: localEntry.won,
      totalTiles: STAGE2_TOTAL_TILES,
      clearedTiles: localEntry.clearedTiles,
      leftTiles: localEntry.leftTiles,
      timeSec: localEntry.timeSec,
      propsUsed: localEntry.propsUsed,
      reviveUsed: localEntry.reviveUsed,
      checkpoints: sess.checkpoints,
    };

    if (!this.apiBase) {
      this.status = 'local';
      this.emitChange();
      const localDaily = this.getBoardView('daily', profile);
      const localAll = this.getBoardView('all', profile);
      return {
        ok: true,
        offline: true,
        verified: true,
        claimed: Boolean(profile.nickname),
        nickname: profile.nickname || '',
        score: localEntry.score,
        dailyRank: localDaily.me?.rank ?? null,
        allRank: localAll.me?.rank ?? null,
        rankDelta: 0,
        dailyNextTarget: localDaily.me?.nextTarget ?? null,
        allNextTarget: localAll.me?.nextTarget ?? null,
      };
    }

    try {
      const { httpOk, status, data } = await this.fetchJson(
        '/run/submit',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        5000
      );

      if (httpOk && data && data.ok) {
        this.status = this.pendingQueue.length > 0 ? 'retry' : 'live';
        this.lastSyncAt = data.serverTime || Date.now();
        await Promise.all([this.refreshBoard('daily'), this.refreshBoard('all')]);
        return data;
      }

      if (status === 422 || status === 403 || status === 409) {
        this.status = 'live';
        this.emitChange();
        return { ok: false, verified: false, reason: data?.reason || '未通过核验', score: localEntry.score };
      }

      this.enqueuePending(payload);
      return { ok: false, offline: true, queued: true, score: localEntry.score };
    } catch {
      this.enqueuePending(payload);
      return { ok: false, offline: true, queued: true, score: localEntry.score };
    }
  }

  enqueuePending(payload) {
    this.pendingQueue.push({ ...payload, isRetry: true });
    if (this.pendingQueue.length > 20) {
      this.pendingQueue.sort((a, b) => computeRunScore(b) - computeRunScore(a));
      this.pendingQueue = this.pendingQueue.slice(0, 20);
    }
    this.saveQueue();
    this.status = 'retry';
    this.emitChange();
  }

  async flushPendingQueue(currentNickname = '', currentFactionId = '') {
    if (!this.apiBase || this.pendingQueue.length === 0) return 0;
    let uploaded = 0;
    const remaining = [];
    for (const item of this.pendingQueue) {
      const payload = {
        ...item,
        nickname: sanitizeNicknameClient(currentNickname || item.nickname || ''),
        factionId: item.factionId || currentFactionId || 'gemini',
      };
      try {
        const { httpOk, status, data } = await this.fetchJson(
          '/run/submit',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          },
          4200
        );
        if (httpOk && data && data.ok) {
          uploaded++;
        } else if (status === 422 || status === 403 || status === 409 || status === 400) {
          // Permanently rejected or duplicate -> drop
        } else {
          remaining.push(item);
        }
      } catch {
        remaining.push(item);
        break;
      }
    }
    this.pendingQueue = remaining;
    this.saveQueue();
    if (uploaded > 0) {
      this.status = remaining.length > 0 ? 'retry' : 'live';
      this.emitChange();
    }
    return uploaded;
  }

  async claimOrUpdateNickname(rawNickname, factionId, profile) {
    const nickname = sanitizeNicknameClient(rawNickname);
    if (!nickname) return { ok: false, reason: '请输入 1-14 位有效玩家昵称' };

    backfillLocalNickname(profile, nickname);

    if (!this.apiBase) {
      const dailyView = this.getBoardView('daily', profile);
      const allView = this.getBoardView('all', profile);
      this.emitChange();
      return {
        ok: true,
        offline: true,
        nickname,
        dailyRank: dailyView.me?.rank ?? null,
        allRank: allView.me?.rank ?? null,
        dailyNextTarget: dailyView.me?.nextTarget ?? null,
        allNextTarget: allView.me?.nextTarget ?? null,
      };
    }

    try {
      const { httpOk, data } = await this.fetchJson(
        '/profile',
        {
          method: 'POST',
          body: JSON.stringify({
            clientId: this.clientId,
            nickname,
            factionId: factionId || profile.factionId || 'gemini',
          }),
        },
        4200
      );
      if (httpOk && data && data.ok) {
        await this.flushPendingQueue(nickname, factionId);
        await Promise.all([this.refreshBoard('daily'), this.refreshBoard('all')]);
        return data;
      }
      return { ok: false, reason: data?.reason || '同步昵称失败' };
    } catch {
      const dailyView = this.getBoardView('daily', profile);
      const allView = this.getBoardView('all', profile);
      return {
        ok: true,
        offline: true,
        nickname,
        dailyRank: dailyView.me?.rank ?? null,
        allRank: allView.me?.rank ?? null,
        dailyNextTarget: dailyView.me?.nextTarget ?? null,
        allNextTarget: allView.me?.nextTarget ?? null,
      };
    }
  }

  // Returns daily global pulse & 8 AI Faction War counts (live D1 or deterministic baseline + local)
  getSummaryView(profile) {
    const dateKey = getBeijingDateKey();
    const remoteDaily = this.cache.daily;
    if (remoteDaily && remoteDaily.dateKey === dateKey && remoteDaily.factions) {
      const totalAttempts = remoteDaily.totalAttempts || 0;
      const totalClears = remoteDaily.totalClears || 0;
      const clearRate = totalAttempts > 0 ? (totalClears / totalAttempts) * 100 : 1.84;
      const factions = FACTIONS.map((f) => ({
        ...f,
        count: remoteDaily.factions[f.id] || 0,
      })).sort((a, b) => b.count - a.count);

      return {
        mode: this.status === 'live' ? 'live' : 'cached',
        dateKey,
        totalAttempts,
        totalClears,
        clearRate,
        factions,
        serverTime: remoteDaily.serverTime || this.lastSyncAt,
      };
    }

    const base = buildDailyBaseline(dateKey);
    const localDf = (profile.dailyLocalFactions && profile.dailyLocalFactions[dateKey]) || {
      attempts: 0,
      clears: 0,
      factionClears: {},
    };
    const factions = FACTIONS.map((f) => ({
      ...f,
      count: (base.factionCounts[f.id] || 0) + (localDf.factionClears?.[f.id] || 0),
    })).sort((a, b) => b.count - a.count);

    const totalClears = base.totalClears + (localDf.clears || 0);
    const totalAttempts = base.totalAttempts + (localDf.attempts || 0);
    return {
      mode: 'local',
      dateKey,
      totalAttempts,
      totalClears,
      clearRate: totalAttempts > 0 ? (totalClears / totalAttempts) * 100 : 1.84,
      factions,
      serverTime: 0,
    };
  }

  // Returns unified rows + personal rank object ('daily' | 'all' | 'local' | 'factions')
  getBoardView(tab, profile) {
    const dateKey = getBeijingDateKey();

    if (tab === 'factions') {
      const summary = this.getSummaryView(profile);
      return {
        mode: summary.mode,
        dateKey: summary.dateKey,
        factions: summary.factions,
        totalClears: summary.totalClears,
        serverTime: summary.serverTime,
      };
    }

    if (tab === 'local') {
      const hist = Array.isArray(profile.history) ? profile.history : [];
      if (!hist.length) {
        return { mode: 'local', dateKey, rows: [], me: null, totalPlayers: 0, serverTime: 0 };
      }
      const sorted = hist
        .slice()
        .sort((a, b) => (b.score || 0) - (a.score || 0) || (b.ts || 0) - (a.ts || 0))
        .slice(0, 20)
        .map((h) => ({
          name: h.nickname || profile.nickname || '本机玩家',
          factionId: h.factionId || profile.factionId || 'gemini',
          score: h.score || 0,
          won: Boolean(h.won),
          clearedTiles: h.clearedTiles ?? (h.won ? STAGE2_TOTAL_TILES : 0),
          leftTiles: h.leftTiles ?? (h.won ? 0 : STAGE2_TOTAL_TILES),
          timeSec: h.timeSec || 0,
          propsUsed: h.propsUsed || 0,
          reviveUsed: Boolean(h.reviveUsed),
          dateKey: h.dateKey || '',
          isMe: true,
        }));
      return {
        mode: 'local',
        dateKey,
        rows: assignLocalTiedRanks(sorted),
        me: null,
        totalPlayers: sorted.length,
        serverTime: 0,
      };
    }

    const t = tab === 'all' ? 'all' : 'daily';
    const remote = this.cache[t];
    const remoteFresh = Boolean(remote && Array.isArray(remote.rows) && (t === 'all' || remote.dateKey === dateKey));
    const myBest = t === 'daily' ? profile.dailyBest?.[dateKey] || null : profile.bestRun || null;
    const claimed = Boolean(profile.nickname);

    // If authoritative remote board is already in sync with local best & claimed nickname, return directly
    if (remoteFresh) {
      const remoteHasMe = Boolean(remote.me);
      const remoteSyncedWithLocal =
        !myBest ||
        (remoteHasMe &&
          Boolean(remote.me.claimed) === claimed &&
          (!claimed || remote.me.nickname === profile.nickname) &&
          (remote.me.score || 0) >= (myBest.score || 0));

      if (remoteSyncedWithLocal) {
        return {
          mode: this.status === 'live' ? 'live' : 'cached',
          dateKey: remote.dateKey || dateKey,
          rows: remote.rows,
          me: remote.me || null,
          totalPlayers: remote.totalPlayers ?? remote.rows.length,
          serverTime: remote.serverTime || this.lastSyncAt,
        };
      }
    }

    // Build merged board (real remote rows when connected/cached, or offline baseline only when no server cache exists)
    const usingRemoteBase = remoteFresh;
    const base = (
      usingRemoteBase
        ? remote.rows.filter((r) => !r.isMe)
        : (t === 'daily' ? buildDailyBaseline(dateKey).rows : buildAllTimeBaseline())
    ).map((r) => ({ ...r, isMe: false }));

    let me = null;
    if (myBest && myBest.score > 0) {
      if (claimed) {
        base.push({
          name: profile.nickname,
          factionId: myBest.factionId || profile.factionId || 'gemini',
          score: myBest.score,
          won: Boolean(myBest.won),
          clearedTiles: myBest.clearedTiles,
          leftTiles: myBest.leftTiles,
          timeSec: myBest.timeSec,
          propsUsed: myBest.propsUsed || 0,
          reviveUsed: Boolean(myBest.reviveUsed),
          isMe: true,
        });
      } else {
        me = {
          claimed: false,
          nickname: '',
          factionId: myBest.factionId || profile.factionId || 'gemini',
          score: myBest.score,
          won: Boolean(myBest.won),
          clearedTiles: myBest.clearedTiles,
          leftTiles: myBest.leftTiles,
          timeSec: myBest.timeSec,
          propsUsed: myBest.propsUsed || 0,
          reviveUsed: Boolean(myBest.reviveUsed),
          rank: null,
          nextTarget: null,
        };
      }
    }

    base.sort((a, b) => b.score - a.score);
    const ranked = assignLocalTiedRanks(base);
    const myIdx = ranked.findIndex((r) => r.isMe);
    if (myIdx !== -1) {
      const mine = ranked[myIdx];
      let nextTarget = null;
      for (let i = myIdx - 1; i >= 0; i--) {
        if (ranked[i].score > mine.score) {
          nextTarget = {
            name: ranked[i].name,
            score: ranked[i].score,
            gap: ranked[i].score - mine.score,
            won: ranked[i].won,
            timeSec: ranked[i].timeSec,
          };
          break;
        }
      }
      me = {
        claimed: true,
        nickname: profile.nickname,
        factionId: mine.factionId,
        score: mine.score,
        won: mine.won,
        clearedTiles: mine.clearedTiles,
        leftTiles: mine.leftTiles,
        timeSec: mine.timeSec,
        propsUsed: mine.propsUsed,
        reviveUsed: mine.reviveUsed,
        rank: mine.rank,
        nextTarget,
      };
    }

    return {
      mode: usingRemoteBase ? 'cached' : 'local',
      dateKey: usingRemoteBase ? (remote.dateKey || dateKey) : dateKey,
      rows: ranked.slice(0, 50),
      me,
      totalPlayers: usingRemoteBase ? Math.max(remote.totalPlayers || 0, ranked.length) : ranked.length,
      serverTime: usingRemoteBase ? (remote.serverTime || this.lastSyncAt) : 0,
    };
  }
}
