// ============================================================================
// 《模了个型 · MODEL A MODEL》 — Live Global Synced Leaderboard Server
// Cloud Run + Named Firestore Enterprise DB (model-a-model-db)
// Serves both static game assets (/) and cross-origin /api/* endpoints
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

import {
  VALID_FACTIONS,
  assignTiedRanks,
  getBeijingDateKey,
  isValidClientId,
  normalizeFactionId,
  sanitizeNickname,
  signRunToken,
  verifyRunPlausibility,
} from './functions/api/_shared.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
const RUN_SECRET = process.env.LEADERBOARD_SECRET || 'model-a-model-live-v4';

// Load Firebase project & named Firestore Enterprise database config
function loadFirebaseConfig() {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'firebase-applet-config.json'), 'utf8');
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

const fbCfg = loadFirebaseConfig();
const PROJECT_ID = fbCfg.projectId || process.env.GOOGLE_CLOUD_PROJECT || 'autonomous-dynamics-hm2sj';
const DATABASE_ID = fbCfg.firestoreDatabaseId || process.env.FIRESTORE_DATABASE_ID || 'model-a-model-db';

const adminApp = getApps().length ? getApps()[0] : initializeApp({ projectId: PROJECT_ID });
const db = getFirestore(adminApp, DATABASE_ID);

// Short read-through cache (4s TTL, invalidated on every write) to keep Firestore reads ultra-lean under X traffic spikes
const BOARD_CACHE_TTL_MS = 4000;
const boardCache = {
  all: { ts: 0, docs: null },
  daily: new Map(), // dateKey -> { ts, docs }
  stats: new Map(), // dateKey -> { ts, data }
};

function invalidateCaches(dateKey = null) {
  boardCache.all.ts = 0;
  boardCache.all.docs = null;
  if (dateKey) {
    boardCache.daily.delete(dateKey);
    boardCache.stats.delete(dateKey);
  } else {
    boardCache.daily.clear();
    boardCache.stats.clear();
  }
}

async function getClaimedBoardDocs(tab, dateKey) {
  const now = Date.now();
  if (tab === 'all') {
    if (boardCache.all.docs && now - boardCache.all.ts < BOARD_CACHE_TTL_MS) {
      return boardCache.all.docs;
    }
    const snap = await db.collection('scores_all').where('claimed', '==', true).get();
    const docs = snap.docs
      .map((d) => d.data())
      .sort((a, b) => (b.score - a.score) || ((a.updatedAt || 0) - (b.updatedAt || 0)));
    boardCache.all = { ts: now, docs };
    return docs;
  }

  const cached = boardCache.daily.get(dateKey);
  if (cached && now - cached.ts < BOARD_CACHE_TTL_MS) {
    return cached.docs;
  }
  const snap = await db.collection('scores_daily').where('dateKey', '==', dateKey).get();
  const docs = snap.docs
    .map((d) => d.data())
    .filter((r) => Boolean(r.claimed))
    .sort((a, b) => (b.score - a.score) || ((a.updatedAt || 0) - (b.updatedAt || 0)));
  boardCache.daily.set(dateKey, { ts: now, docs });
  return docs;
}

async function getDailyStatsData(dateKey) {
  const now = Date.now();
  const cached = boardCache.stats.get(dateKey);
  if (cached && now - cached.ts < BOARD_CACHE_TTL_MS) {
    return cached.data;
  }
  const snap = await db.collection('daily_stats').doc(dateKey).get();
  const raw = snap.exists ? snap.data() : {};
  const factions = {};
  for (const fid of VALID_FACTIONS) {
    factions[fid] = Number(raw?.factions?.[fid] || 0);
  }
  const data = {
    attempts: Number(raw?.attempts || 0),
    clears: Number(raw?.clears || 0),
    factions,
  };
  boardCache.stats.set(dateKey, { ts: now, data });
  return data;
}

async function computeRankAndGap(tab, dateKey, clientId) {
  if (!isValidClientId(clientId)) return null;
  const docRef = tab === 'daily'
    ? db.collection('scores_daily').doc(`${dateKey}_${clientId}`)
    : db.collection('scores_all').doc(clientId);
  const snap = await docRef.get();
  if (!snap.exists) return null;
  const myRow = snap.data();

  const base = {
    claimed: Boolean(myRow.claimed),
    nickname: myRow.nickname || '',
    factionId: myRow.factionId || 'gemini',
    score: Number(myRow.score || 0),
    won: Boolean(myRow.won),
    clearedTiles: Number(myRow.clearedTiles || 0),
    leftTiles: Number(myRow.leftTiles || 0),
    timeSec: Number(myRow.timeSec || 0),
    propsUsed: Number(myRow.propsUsed || 0),
    reviveUsed: Boolean(myRow.reviveUsed),
  };

  if (!base.claimed) {
    return { ...base, rank: null, nextTarget: null };
  }

  const sorted = await getClaimedBoardDocs(tab, dateKey);
  let aboveCount = 0;
  let nextRow = null;
  for (const r of sorted) {
    if (Number(r.score || 0) > base.score) {
      aboveCount++;
      nextRow = r;
    }
  }

  return {
    ...base,
    rank: aboveCount + 1,
    nextTarget: nextRow
      ? {
          name: nextRow.nickname || '玩家',
          score: Number(nextRow.score || 0),
          gap: Number(nextRow.score || 0) - base.score,
          won: Boolean(nextRow.won),
          timeSec: Number(nextRow.timeSec || 0),
        }
      : null,
  };
}

async function upsertPersonalBest(docRef, row) {
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (!snap.exists) {
      tx.set(docRef, row);
      return;
    }
    const prev = snap.data();
    const keepNew = row.score > Number(prev.score || 0);
    tx.set(docRef, {
      ...prev,
      nickname: row.claimed ? row.nickname : (prev.nickname || ''),
      claimed: Boolean(prev.claimed || row.claimed),
      factionId: keepNew ? row.factionId : (prev.factionId || row.factionId),
      score: keepNew ? row.score : Number(prev.score || 0),
      won: keepNew ? row.won : Boolean(prev.won),
      clearedTiles: keepNew ? row.clearedTiles : Number(prev.clearedTiles || 0),
      leftTiles: keepNew ? row.leftTiles : Number(prev.leftTiles || 0),
      timeSec: keepNew ? row.timeSec : Number(prev.timeSec || 0),
      propsUsed: keepNew ? row.propsUsed : Number(prev.propsUsed || 0),
      reviveUsed: keepNew ? row.reviveUsed : Boolean(prev.reviveUsed),
      updatedAt: keepNew ? row.updatedAt : Number(prev.updatedAt || row.updatedAt),
    });
  });
}

// ============================================================================
// Express App Setup
// ============================================================================
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '128kb' }));

// CORS + no-store for all /api/* routes (supports cross-origin GitHub Pages + same-origin Cloud Run)
app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'model-a-model', dateKey: getBeijingDateKey(), serverTime: Date.now() });
});

// 1. POST /api/run/start — Issue anti-tamper session token
app.post('/api/run/start', async (req, res) => {
  try {
    const body = req.body || {};
    const clientId = body.clientId;
    if (!isValidClientId(clientId)) {
      res.status(400).json({ ok: false, error: 'INVALID_CLIENT_ID' });
      return;
    }

    const nowMs = Date.now();
    const dateKey = getBeijingDateKey(nowMs);
    const isDaily = body.isDaily !== false;
    const runId = crypto.randomUUID();
    const runToken = await signRunToken(runId, clientId, nowMs, RUN_SECRET);

    await db.collection('run_sessions').doc(runId).set({
      runId,
      clientId,
      startedAt: nowMs,
      dateKey,
      isDaily,
      status: 'open',
    });

    res.json({
      ok: true,
      runId,
      runToken,
      startedAt: nowMs,
      dateKey,
      serverTime: nowMs,
    });
  } catch (err) {
    console.error('[api/run/start]', err);
    res.status(500).json({ ok: false, error: 'INTERNAL_ERROR' });
  }
});

// 2. POST /api/run/submit — Verify anti-tamper checkpoints, compute score, upsert personal best
app.post('/api/run/submit', async (req, res) => {
  try {
    const body = req.body || {};
    const clientId = body.clientId;
    if (!isValidClientId(clientId)) {
      res.status(400).json({ ok: false, error: 'INVALID_CLIENT_ID' });
      return;
    }

    const nowMs = Date.now();
    let sessionRow = null;
    let sessionRef = null;
    let dateKey = getBeijingDateKey(nowMs);

    if (body.runId && body.runToken) {
      sessionRef = db.collection('run_sessions').doc(String(body.runId));
      const snap = await sessionRef.get();
      if (snap.exists) {
        const s = snap.data();
        if (s.clientId !== clientId) {
          res.status(403).json({ ok: false, verified: false, reason: '会话身份不匹配' });
          return;
        }
        if (s.status === 'submitted') {
          res.status(409).json({ ok: false, verified: false, reason: '该局战绩已核验提交' });
          return;
        }
        const expected = await signRunToken(s.runId, clientId, s.startedAt, RUN_SECRET);
        if (expected !== body.runToken) {
          res.status(403).json({ ok: false, verified: false, reason: '核验签名无效' });
          return;
        }
        sessionRow = { started_at: s.startedAt, date_key: s.dateKey };
        dateKey = s.dateKey;
      }
    } else if (body.startedAtClient) {
      const ageMs = nowMs - Number(body.startedAtClient);
      if (ageMs < -120_000 || ageMs > 30 * 86400 * 1000) {
        res.status(400).json({ ok: false, verified: false, reason: '离线战绩已超过30天补传有效期' });
        return;
      }
      dateKey = getBeijingDateKey(Number(body.startedAtClient));
    }

    const check = verifyRunPlausibility(body, sessionRow, nowMs);
    if (!check.ok) {
      res.status(422).json({ ok: false, verified: false, reason: check.reason });
      return;
    }

    const c = check.clean;
    let nickname = sanitizeNickname(body.nickname);
    if (!nickname) {
      const playerSnap = await db.collection('players').doc(clientId).get();
      if (playerSnap.exists && playerSnap.data()?.nickname) {
        nickname = playerSnap.data().nickname;
      }
    }
    const claimed = Boolean(nickname);

    const currentDateKey = getBeijingDateKey(nowMs);
    const prevDaily = await computeRankAndGap('daily', currentDateKey, clientId);
    const prevAll = await computeRankAndGap('all', currentDateKey, clientId);

    if (nickname) {
      await db.collection('players').doc(clientId).set(
        { clientId, nickname, factionId: c.factionId, updatedAt: nowMs },
        { merge: true }
      );
    }

    // Atomic daily global attempts, clears & 8-faction standings update
    const statsUpdate = {
      dateKey,
      attempts: FieldValue.increment(1),
      clears: FieldValue.increment(c.won ? 1 : 0),
      updatedAt: nowMs,
    };
    if (c.won) {
      statsUpdate[`factions.${c.factionId}`] = FieldValue.increment(1);
    }
    await db.collection('daily_stats').doc(dateKey).set(statsUpdate, { merge: true });

    const scoreDoc = {
      clientId,
      nickname,
      claimed,
      factionId: c.factionId,
      score: c.score,
      won: Boolean(c.won),
      clearedTiles: c.clearedTiles,
      leftTiles: c.leftTiles,
      timeSec: c.timeSec,
      propsUsed: c.propsUsed,
      reviveUsed: Boolean(c.reviveUsed),
      updatedAt: nowMs,
    };

    await upsertPersonalBest(db.collection('scores_all').doc(clientId), scoreDoc);
    if (dateKey === currentDateKey) {
      await upsertPersonalBest(
        db.collection('scores_daily').doc(`${currentDateKey}_${clientId}`),
        { ...scoreDoc, dateKey: currentDateKey }
      );
    }

    if (sessionRef && sessionRow) {
      await sessionRef.update({ status: 'submitted', submittedAt: nowMs });
    }

    invalidateCaches(currentDateKey);

    const [nextDaily, nextAll] = await Promise.all([
      computeRankAndGap('daily', currentDateKey, clientId),
      computeRankAndGap('all', currentDateKey, clientId),
    ]);
    const dailyDelta = prevDaily?.rank && nextDaily?.rank ? prevDaily.rank - nextDaily.rank : 0;
    const allDelta = prevAll?.rank && nextAll?.rank ? prevAll.rank - nextAll.rank : 0;

    res.json({
      ok: true,
      verified: true,
      claimed,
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
  } catch (err) {
    console.error('[api/run/submit]', err);
    res.status(500).json({ ok: false, error: 'INTERNAL_ERROR' });
  }
});

// 3. POST /api/profile — Play-First Claim-Later & Rename (preserves personal best)
app.post('/api/profile', async (req, res) => {
  try {
    const body = req.body || {};
    const clientId = body.clientId;
    if (!isValidClientId(clientId)) {
      res.status(400).json({ ok: false, error: 'INVALID_CLIENT_ID' });
      return;
    }

    const nickname = sanitizeNickname(body.nickname);
    if (!nickname) {
      res.status(400).json({ ok: false, error: 'INVALID_NICKNAME', reason: '请输入 1-14 位有效昵称' });
      return;
    }

    const factionId = normalizeFactionId(body.factionId);
    const nowMs = Date.now();
    const dateKey = getBeijingDateKey(nowMs);

    await db.collection('players').doc(clientId).set(
      { clientId, nickname, factionId, updatedAt: nowMs },
      { merge: true }
    );

    const allRef = db.collection('scores_all').doc(clientId);
    const allSnap = await allRef.get();
    if (allSnap.exists) {
      await allRef.update({ nickname, claimed: true });
    }

    const dailySnaps = await db.collection('scores_daily').where('clientId', '==', clientId).get();
    if (!dailySnaps.empty) {
      const batch = db.batch();
      dailySnaps.docs.forEach((d) => batch.update(d.ref, { nickname, claimed: true }));
      await batch.commit();
    }

    invalidateCaches();

    const [meDaily, meAll] = await Promise.all([
      computeRankAndGap('daily', dateKey, clientId),
      computeRankAndGap('all', dateKey, clientId),
    ]);

    res.json({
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
  } catch (err) {
    console.error('[api/profile]', err);
    res.status(500).json({ ok: false, error: 'INTERNAL_ERROR' });
  }
});

// 4. GET /api/leaderboard — Top-50 Daily / All-Time boards + tied ranks + me + AI Faction War
app.get('/api/leaderboard', async (req, res) => {
  try {
    const tab = req.query.tab === 'all' ? 'all' : 'daily';
    const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : '';
    const nowMs = Date.now();
    const reqDate = typeof req.query.date === 'string' ? req.query.date.slice(0, 10) : '';
    const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(reqDate) ? reqDate : getBeijingDateKey(nowMs);

    const [sorted, stats, me] = await Promise.all([
      getClaimedBoardDocs(tab, dateKey),
      getDailyStatsData(dateKey),
      isValidClientId(clientId) ? computeRankAndGap(tab, dateKey, clientId) : Promise.resolve(null),
    ]);

    const rows = assignTiedRanks(
      sorted.slice(0, 50).map((row) => ({
        name: row.nickname || '玩家',
        factionId: row.factionId || 'gemini',
        score: Number(row.score || 0),
        won: Boolean(row.won),
        clearedTiles: Number(row.clearedTiles || 0),
        leftTiles: Number(row.leftTiles || 0),
        timeSec: Number(row.timeSec || 0),
        propsUsed: Number(row.propsUsed || 0),
        reviveUsed: Boolean(row.reviveUsed),
        updatedAt: Number(row.updatedAt || 0),
        isMe: Boolean(clientId && row.clientId === clientId),
      }))
    );

    res.json({
      ok: true,
      tab,
      dateKey,
      serverTime: nowMs,
      totalPlayers: sorted.length,
      totalAttempts: stats.attempts,
      totalClears: stats.clears,
      factions: stats.factions,
      rows,
      me,
    });
  } catch (err) {
    console.error('[api/leaderboard]', err);
    res.status(500).json({ ok: false, error: 'INTERNAL_ERROR' });
  }
});

// Serve static game assets safely (only public game files — never config/server files)
app.use('/assets', express.static(path.join(__dirname, 'assets'), { maxAge: '7d' }));
app.use('/js', express.static(path.join(__dirname, 'js'), { maxAge: '1h' }));
app.get('/style.css', (_req, res) => res.sendFile(path.join(__dirname, 'style.css')));
app.get(['/', '/index.html'], (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));

app.listen(PORT, HOST, () => {
  console.log(`[Model-a-Model Live Server] Listening on http://localhost:${PORT} (project=${PROJECT_ID}, db=${DATABASE_ID})`);
});
