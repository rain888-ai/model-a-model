#!/usr/bin/env node
// ============================================================================
// 《模了个型 · MODEL A MODEL》 — Local Full-Stack Dev & QA Server
// Serves static assets + exact same /api/leaderboard, /api/run/*, /api/profile contract
// ============================================================================

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  VALID_FACTIONS,
  assignTiedRanks,
  computeRunScore,
  getBeijingDateKey,
  isValidClientId,
  normalizeFactionId,
  sanitizeNickname,
  signRunToken,
  verifyRunPlausibility,
} from '../functions/api/_shared.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8790);
const SECRET = process.env.LEADERBOARD_SECRET || 'model-a-model-live-v3';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const now = Date.now();
const todayKey = getBeijingDateKey(now);

// Seed realistic AI community leaderboard (mix of 0-tool clears, normal clears, and near-clear OOM runs)
const SEED_ROWS = [
  { client_id: 'seed_01', nickname: 'RainG999', faction_id: 'gemini', won: 1, cleared_tiles: 168, left_tiles: 0, time_sec: 158, props_used: 0, revive_used: 0, updated_at: now - 3600_000 * 5 },
  { client_id: 'seed_02', nickname: 'DeepSeekFan', faction_id: 'deepseek', won: 1, cleared_tiles: 168, left_tiles: 0, time_sec: 194, props_used: 0, revive_used: 0, updated_at: now - 3600_000 * 4 },
  { client_id: 'seed_03', nickname: 'TokenBurner', faction_id: 'gpt', won: 1, cleared_tiles: 168, left_tiles: 0, time_sec: 236, props_used: 0, revive_used: 0, updated_at: now - 3600_000 * 3 },
  { client_id: 'seed_04', nickname: 'ClaudeMax200', faction_id: 'claude', won: 1, cleared_tiles: 168, left_tiles: 0, time_sec: 274, props_used: 1, revive_used: 0, updated_at: now - 3600_000 * 3 },
  { client_id: 'seed_05', nickname: 'GrokColossus', faction_id: 'grok', won: 1, cleared_tiles: 168, left_tiles: 0, time_sec: 318, props_used: 2, revive_used: 0, updated_at: now - 3600_000 * 2 },
  { client_id: 'seed_06', nickname: 'Kimi200K', faction_id: 'kimi', won: 1, cleared_tiles: 168, left_tiles: 0, time_sec: 356, props_used: 3, revive_used: 0, updated_at: now - 3600_000 * 2 },
  { client_id: 'seed_07', nickname: '豆包红围巾', faction_id: 'doubao', won: 0, cleared_tiles: 159, left_tiles: 9, time_sec: 280, props_used: 3, revive_used: 1, updated_at: now - 3600_000 },
  { client_id: 'seed_08', nickname: 'Qwen开源王', faction_id: 'qwen', won: 0, cleared_tiles: 147, left_tiles: 21, time_sec: 245, props_used: 2, revive_used: 1, updated_at: now - 2400_000 },
  { client_id: 'seed_09', nickname: 'VibeCoder_X', faction_id: 'gpt', won: 0, cleared_tiles: 126, left_tiles: 42, time_sec: 192, props_used: 1, revive_used: 1, updated_at: now - 1500_000 },
  { client_id: 'seed_10', nickname: 'OOM_Survivor', faction_id: 'claude', won: 0, cleared_tiles: 84, left_tiles: 84, time_sec: 135, props_used: 0, revive_used: 0, updated_at: now - 600_000 },
];

const db = {
  players: new Map(),
  sessions: new Map(),
  all: new Map(),
  daily: new Map(), // `${dateKey}:${clientId}` -> row
  dailyStats: new Map(), // dateKey -> { attempts, clears }
  factionDaily: new Map(), // `${dateKey}:${factionId}` -> clears
};

const initialFactions = {
  gemini: 1842,
  gpt: 1795,
  deepseek: 1710,
  claude: 1638,
  grok: 1492,
  doubao: 1425,
  kimi: 1364,
  qwen: 1288,
};
let initClears = 0;
for (const [fid, cnt] of Object.entries(initialFactions)) {
  db.factionDaily.set(`${todayKey}:${fid}`, cnt);
  initClears += cnt;
}
db.dailyStats.set(todayKey, { attempts: Math.round(initClears / 0.0184), clears: initClears });

for (const r of SEED_ROWS) {
  const score = computeRunScore({
    won: Boolean(r.won),
    clearedTiles: r.cleared_tiles,
    timeSec: r.time_sec,
    propsUsed: r.props_used,
    reviveUsed: Boolean(r.revive_used),
  });
  db.players.set(r.client_id, { client_id: r.client_id, nickname: r.nickname, faction_id: r.faction_id, updated_at: r.updated_at });
  db.all.set(r.client_id, { ...r, score, claimed: 1 });
  db.daily.set(`${todayKey}:${r.client_id}`, { ...r, date_key: todayKey, score, claimed: 1 });
}

function sendJson(res, data, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 256) reject(new Error('TOO_LARGE'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function getSortedBoard(tab, dateKey) {
  const arr = [];
  if (tab === 'daily') {
    for (const row of db.daily.values()) {
      if (row.date_key === dateKey && row.claimed === 1) arr.push(row);
    }
  } else {
    for (const row of db.all.values()) {
      if (row.claimed === 1) arr.push(row);
    }
  }
  arr.sort((a, b) => (b.score - a.score) || (a.updated_at - b.updated_at));
  return arr;
}

function computeMyRank(tab, dateKey, clientId) {
  const myRow = tab === 'daily' ? db.daily.get(`${dateKey}:${clientId}`) : db.all.get(clientId);
  if (!myRow) return null;
  const base = {
    claimed: Boolean(myRow.claimed),
    nickname: myRow.nickname,
    factionId: myRow.faction_id,
    score: myRow.score,
    won: Boolean(myRow.won),
    clearedTiles: myRow.cleared_tiles,
    leftTiles: myRow.left_tiles,
    timeSec: myRow.time_sec,
    propsUsed: myRow.props_used,
    reviveUsed: Boolean(myRow.revive_used),
  };
  if (!myRow.claimed) {
    return { ...base, rank: null, nextTarget: null };
  }
  const sorted = getSortedBoard(tab, dateKey);
  let aboveCount = 0;
  let nextRow = null;
  for (const r of sorted) {
    if (r.score > myRow.score) {
      aboveCount++;
      nextRow = r;
    }
  }
  return {
    ...base,
    rank: aboveCount + 1,
    nextTarget: nextRow
      ? {
          name: nextRow.nickname,
          score: nextRow.score,
          gap: nextRow.score - myRow.score,
          won: Boolean(nextRow.won),
          timeSec: nextRow.time_sec,
        }
      : null,
  };
}

function upsertScore(map, key, row) {
  const prev = map.get(key);
  if (!prev) {
    map.set(key, { ...row });
    return;
  }
  const keepNew = row.score > prev.score;
  map.set(key, {
    ...prev,
    nickname: row.claimed ? row.nickname : prev.nickname,
    claimed: Math.max(prev.claimed, row.claimed),
    faction_id: keepNew ? row.faction_id : prev.faction_id,
    score: keepNew ? row.score : prev.score,
    won: keepNew ? row.won : prev.won,
    cleared_tiles: keepNew ? row.cleared_tiles : prev.cleared_tiles,
    left_tiles: keepNew ? row.left_tiles : prev.left_tiles,
    time_sec: keepNew ? row.time_sec : prev.time_sec,
    props_used: keepNew ? row.props_used : prev.props_used,
    revive_used: keepNew ? row.revive_used : prev.revive_used,
    updated_at: keepNew ? row.updated_at : prev.updated_at,
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  if (pathname === '/api/run/start' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      if (!isValidClientId(body.clientId)) return sendJson(res, { ok: false, error: 'INVALID_CLIENT_ID' }, 400);
      const nowMs = Date.now();
      const dateKey = getBeijingDateKey(nowMs);
      const runId = crypto.randomUUID();
      const runToken = await signRunToken(runId, body.clientId, nowMs, SECRET);
      db.sessions.set(runId, {
        run_id: runId,
        client_id: body.clientId,
        started_at: nowMs,
        date_key: dateKey,
        is_daily: body.isDaily === false ? 0 : 1,
        status: 'open',
      });
      return sendJson(res, { ok: true, runId, runToken, startedAt: nowMs, dateKey, serverTime: nowMs });
    } catch {
      return sendJson(res, { ok: false, error: 'BAD_REQUEST' }, 400);
    }
  }

  if (pathname === '/api/run/submit' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const clientId = body.clientId;
      if (!isValidClientId(clientId)) return sendJson(res, { ok: false, error: 'INVALID_CLIENT_ID' }, 400);
      const nowMs = Date.now();
      let sessionRow = null;
      let dateKey = getBeijingDateKey(nowMs);
      if (body.runId && body.runToken) {
        sessionRow = db.sessions.get(body.runId) || null;
        if (sessionRow) {
          if (sessionRow.client_id !== clientId) return sendJson(res, { ok: false, verified: false, reason: '会话身份不匹配' }, 403);
          if (sessionRow.status === 'submitted') return sendJson(res, { ok: false, verified: false, reason: '该局战绩已核验提交' }, 409);
          const expected = await signRunToken(sessionRow.run_id, clientId, sessionRow.started_at, SECRET);
          if (expected !== body.runToken) return sendJson(res, { ok: false, verified: false, reason: '核验签名无效' }, 403);
          dateKey = sessionRow.date_key;
        }
      }

      const check = verifyRunPlausibility(body, sessionRow, nowMs);
      if (!check.ok) return sendJson(res, { ok: false, verified: false, reason: check.reason }, 422);

      const c = check.clean;
      let nickname = sanitizeNickname(body.nickname);
      if (!nickname && db.players.has(clientId)) nickname = db.players.get(clientId).nickname;
      const claimed = nickname ? 1 : 0;

      const currentDateKey = getBeijingDateKey(nowMs);
      const prevDaily = computeMyRank('daily', currentDateKey, clientId);
      const prevAll = computeMyRank('all', currentDateKey, clientId);

      if (nickname) {
        db.players.set(clientId, { client_id: clientId, nickname, faction_id: c.factionId, updated_at: nowMs });
      }

      const st = db.dailyStats.get(dateKey) || { attempts: 0, clears: 0 };
      st.attempts += 1;
      if (c.won) st.clears += 1;
      db.dailyStats.set(dateKey, st);

      if (c.won) {
        const fk = `${dateKey}:${c.factionId}`;
        db.factionDaily.set(fk, (db.factionDaily.get(fk) || 0) + 1);
      }

      const baseRow = {
        client_id: clientId,
        nickname,
        claimed,
        faction_id: c.factionId,
        score: c.score,
        won: c.won,
        cleared_tiles: c.clearedTiles,
        left_tiles: c.leftTiles,
        time_sec: c.timeSec,
        props_used: c.propsUsed,
        revive_used: c.reviveUsed,
        updated_at: nowMs,
      };
      upsertScore(db.all, clientId, baseRow);
      if (dateKey === currentDateKey) {
        upsertScore(db.daily, `${currentDateKey}:${clientId}`, { ...baseRow, date_key: currentDateKey });
      }
      if (sessionRow) sessionRow.status = 'submitted';

      const nextDaily = computeMyRank('daily', currentDateKey, clientId);
      const nextAll = computeMyRank('all', currentDateKey, clientId);
      const dailyDelta = prevDaily?.rank && nextDaily?.rank ? prevDaily.rank - nextDaily.rank : 0;
      const allDelta = prevAll?.rank && nextAll?.rank ? prevAll.rank - nextAll.rank : 0;

      return sendJson(res, {
        ok: true,
        verified: true,
        claimed: Boolean(claimed),
        nickname,
        score: c.score,
        bestDailyScore: nextDaily?.score ?? c.score,
        bestAllScore: nextAll?.score ?? c.score,
        dailyRank: nextDaily?.rank ?? null,
        allRank: nextAll?.rank ?? null,
        rankDelta: dailyDelta || allDelta,
        dailyNextTarget: nextDaily?.nextTarget ?? null,
        allNextTarget: nextAll?.nextTarget ?? null,
        dateKey: currentDateKey,
        serverTime: nowMs,
      });
    } catch {
      return sendJson(res, { ok: false, error: 'BAD_REQUEST' }, 400);
    }
  }

  if (pathname === '/api/leaderboard' && req.method === 'GET') {
    const tab = url.searchParams.get('tab') === 'all' ? 'all' : 'daily';
    const clientId = url.searchParams.get('clientId') || '';
    const nowMs = Date.now();
    const reqDate = (url.searchParams.get('date') || '').slice(0, 10);
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(reqDate) ? reqDate : getBeijingDateKey(nowMs);
    const sorted = getSortedBoard(tab, dateKey);
    const rows = assignTiedRanks(
      sorted.slice(0, 50).map((row) => ({
        name: row.nickname,
        factionId: row.faction_id,
        score: row.score,
        won: Boolean(row.won),
        clearedTiles: row.cleared_tiles,
        leftTiles: row.left_tiles,
        timeSec: row.time_sec,
        propsUsed: row.props_used,
        reviveUsed: Boolean(row.revive_used),
        updatedAt: row.updated_at,
        isMe: Boolean(clientId && row.client_id === clientId),
      }))
    );

    const factions = {};
    for (const fid of VALID_FACTIONS) {
      factions[fid] = db.factionDaily.get(`${dateKey}:${fid}`) || 0;
    }
    const st = db.dailyStats.get(dateKey) || { attempts: 0, clears: 0 };
    const me = isValidClientId(clientId) ? computeMyRank(tab, dateKey, clientId) : null;

    return sendJson(res, {
      ok: true,
      tab,
      dateKey,
      serverTime: nowMs,
      totalPlayers: sorted.length,
      totalAttempts: st.attempts,
      totalClears: st.clears,
      factions,
      rows,
      me,
    });
  }

  if (pathname === '/api/profile' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const clientId = body.clientId;
      if (!isValidClientId(clientId)) return sendJson(res, { ok: false, error: 'INVALID_CLIENT_ID' }, 400);
      const nickname = sanitizeNickname(body.nickname);
      if (!nickname) return sendJson(res, { ok: false, error: 'INVALID_NICKNAME', reason: '请输入 1-14 位有效昵称' }, 400);
      const factionId = normalizeFactionId(body.factionId);
      const nowMs = Date.now();
      const dateKey = getBeijingDateKey(nowMs);

      db.players.set(clientId, { client_id: clientId, nickname, faction_id: factionId, updated_at: nowMs });
      if (db.all.has(clientId)) {
        const r = db.all.get(clientId);
        r.nickname = nickname;
        r.claimed = 1;
      }
      for (const r of db.daily.values()) {
        if (r.client_id === clientId) {
          r.nickname = nickname;
          r.claimed = 1;
        }
      }
      const meDaily = computeMyRank('daily', dateKey, clientId);
      const meAll = computeMyRank('all', dateKey, clientId);
      return sendJson(res, {
        ok: true,
        nickname,
        factionId,
        dailyRank: meDaily?.rank ?? null,
        allRank: meAll?.rank ?? null,
        dailyNextTarget: meDaily?.nextTarget ?? null,
        allNextTarget: meAll?.nextTarget ?? null,
        dateKey,
        serverTime: nowMs,
      });
    } catch {
      return sendJson(res, { ok: false, error: 'BAD_REQUEST' }, 400);
    }
  }

  // Static file serving
  let relPath = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const fullPath = path.resolve(ROOT, '.' + relPath);
  if (!fullPath.startsWith(ROOT) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[Model-a-Model Dev API] Listening on http://127.0.0.1:${PORT} (date=${todayKey})`);
});
