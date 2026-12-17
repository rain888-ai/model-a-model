import {
  getBeijingDateKey,
  handleOptions,
  isValidClientId,
  jsonResp,
  sanitizeNickname,
  signRunToken,
  verifyRunPlausibility,
} from '../_shared.js';

export async function onRequestOptions() {
  return handleOptions();
}

async function computeRankAndGap(db, clientId, dateKey = null) {
  const mySql = dateKey
    ? `SELECT score, claimed, won, time_sec, props_used, cleared_tiles, left_tiles FROM scores_daily WHERE date_key = ? AND client_id = ?`
    : `SELECT score, claimed, won, time_sec, props_used, cleared_tiles, left_tiles FROM scores_all WHERE client_id = ?`;
  const myRow = dateKey
    ? await db.prepare(mySql).bind(dateKey, clientId).first()
    : await db.prepare(mySql).bind(clientId).first();

  if (!myRow || !myRow.claimed) {
    return { rank: null, score: myRow ? myRow.score : 0, nextTarget: null };
  }

  const aboveSql = dateKey
    ? `SELECT COUNT(*) AS cnt FROM scores_daily WHERE date_key = ? AND claimed = 1 AND score > ?`
    : `SELECT COUNT(*) AS cnt FROM scores_all WHERE claimed = 1 AND score > ?`;
  const above = dateKey
    ? await db.prepare(aboveSql).bind(dateKey, myRow.score).first()
    : await db.prepare(aboveSql).bind(myRow.score).first();

  const nextSql = dateKey
    ? `SELECT nickname, score, won, time_sec FROM scores_daily WHERE date_key = ? AND claimed = 1 AND score > ? ORDER BY score ASC, updated_at ASC LIMIT 1`
    : `SELECT nickname, score, won, time_sec FROM scores_all WHERE claimed = 1 AND score > ? ORDER BY score ASC, updated_at ASC LIMIT 1`;
  const nextRow = dateKey
    ? await db.prepare(nextSql).bind(dateKey, myRow.score).first()
    : await db.prepare(nextSql).bind(myRow.score).first();

  return {
    rank: (above?.cnt || 0) + 1,
    score: myRow.score,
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

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env?.DB) {
    return jsonResp({ ok: false, error: 'DB_NOT_BOUND' }, 503);
  }

  let body = {};
  try {
    body = await request.json();
  } catch {
    return jsonResp({ ok: false, error: 'INVALID_JSON' }, 400);
  }

  const clientId = body.clientId;
  if (!isValidClientId(clientId)) {
    return jsonResp({ ok: false, error: 'INVALID_CLIENT_ID' }, 400);
  }

  const nowMs = Date.now();
  let sessionRow = null;
  let dateKey = getBeijingDateKey(nowMs);

  // Verify run session token if provided (offline retries without session still pass plausibility checks)
  if (body.runId && body.runToken) {
    sessionRow = await env.DB.prepare(
      `SELECT run_id, client_id, started_at, date_key, is_daily, status FROM run_sessions WHERE run_id = ?`
    )
      .bind(body.runId)
      .first();

    if (sessionRow) {
      if (sessionRow.client_id !== clientId) {
        return jsonResp({ ok: false, verified: false, reason: '会话身份不匹配' }, 403);
      }
      if (sessionRow.status === 'submitted') {
        return jsonResp({ ok: false, verified: false, reason: '该局战绩已核验提交' }, 409);
      }
      const expected = await signRunToken(sessionRow.run_id, clientId, sessionRow.started_at, env.LEADERBOARD_SECRET);
      if (expected !== body.runToken) {
        return jsonResp({ ok: false, verified: false, reason: '核验签名无效' }, 403);
      }
      dateKey = sessionRow.date_key;
    }
  } else if (body.startedAtClient) {
    const ageMs = nowMs - Number(body.startedAtClient);
    if (ageMs < -60_000 || ageMs > 30 * 86400 * 1000) {
      return jsonResp({ ok: false, verified: false, reason: '离线战绩已超过30天补传有效期' }, 400);
    }
    dateKey = getBeijingDateKey(Number(body.startedAtClient));
  }

  const check = verifyRunPlausibility(body, sessionRow, nowMs);
  if (!check.ok) {
    return jsonResp({ ok: false, verified: false, reason: check.reason }, 422);
  }

  const c = check.clean;
  let nickname = sanitizeNickname(body.nickname);
  if (!nickname) {
    const existingPlayer = await env.DB.prepare(`SELECT nickname FROM players WHERE client_id = ?`)
      .bind(clientId)
      .first();
    if (existingPlayer?.nickname) nickname = existingPlayer.nickname;
  }
  const claimed = nickname ? 1 : 0;

  const currentDateKey = getBeijingDateKey(nowMs);
  const prevDaily = await computeRankAndGap(env.DB, clientId, currentDateKey);
  const prevAll = await computeRankAndGap(env.DB, clientId, null);

  if (nickname) {
    await env.DB.prepare(
      `INSERT INTO players (client_id, nickname, faction_id, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(client_id) DO UPDATE SET
         nickname = excluded.nickname,
         faction_id = excluded.faction_id,
         updated_at = excluded.updated_at`
    )
      .bind(clientId, nickname, c.factionId, nowMs)
      .run();
  }

  // Update daily global attempts/clears & AI Faction War count
  await env.DB.prepare(
    `INSERT INTO daily_stats (date_key, attempts, clears)
     VALUES (?, 1, ?)
     ON CONFLICT(date_key) DO UPDATE SET
       attempts = attempts + 1,
       clears = clears + excluded.clears`
  )
    .bind(dateKey, c.won)
    .run();

  if (c.won) {
    await env.DB.prepare(
      `INSERT INTO faction_daily (date_key, faction_id, clears)
       VALUES (?, ?, 1)
       ON CONFLICT(date_key, faction_id) DO UPDATE SET clears = clears + 1`
    )
      .bind(dateKey, c.factionId)
      .run();
  }

  // Upsert All-Time personal best (never overwrite a higher personal best)
  await env.DB.prepare(
    `INSERT INTO scores_all (client_id, nickname, claimed, faction_id, score, won, cleared_tiles, left_tiles, time_sec, props_used, revive_used, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(client_id) DO UPDATE SET
       nickname = CASE WHEN excluded.claimed = 1 THEN excluded.nickname ELSE scores_all.nickname END,
       claimed = MAX(scores_all.claimed, excluded.claimed),
       faction_id = CASE WHEN excluded.score > scores_all.score THEN excluded.faction_id ELSE scores_all.faction_id END,
       score = CASE WHEN excluded.score > scores_all.score THEN excluded.score ELSE scores_all.score END,
       won = CASE WHEN excluded.score > scores_all.score THEN excluded.won ELSE scores_all.won END,
       cleared_tiles = CASE WHEN excluded.score > scores_all.score THEN excluded.cleared_tiles ELSE scores_all.cleared_tiles END,
       left_tiles = CASE WHEN excluded.score > scores_all.score THEN excluded.left_tiles ELSE scores_all.left_tiles END,
       time_sec = CASE WHEN excluded.score > scores_all.score THEN excluded.time_sec ELSE scores_all.time_sec END,
       props_used = CASE WHEN excluded.score > scores_all.score THEN excluded.props_used ELSE scores_all.props_used END,
       revive_used = CASE WHEN excluded.score > scores_all.score THEN excluded.revive_used ELSE scores_all.revive_used END,
       updated_at = CASE WHEN excluded.score > scores_all.score THEN excluded.updated_at ELSE scores_all.updated_at END`
  )
    .bind(clientId, nickname, claimed, c.factionId, c.score, c.won, c.clearedTiles, c.leftTiles, c.timeSec, c.propsUsed, c.reviveUsed, nowMs)
    .run();

  // Upsert Daily personal best (anchored to run's Beijing date)
  if (dateKey === currentDateKey) {
    await env.DB.prepare(
      `INSERT INTO scores_daily (date_key, client_id, nickname, claimed, faction_id, score, won, cleared_tiles, left_tiles, time_sec, props_used, revive_used, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(date_key, client_id) DO UPDATE SET
         nickname = CASE WHEN excluded.claimed = 1 THEN excluded.nickname ELSE scores_daily.nickname END,
         claimed = MAX(scores_daily.claimed, excluded.claimed),
         faction_id = CASE WHEN excluded.score > scores_daily.score THEN excluded.faction_id ELSE scores_daily.faction_id END,
         score = CASE WHEN excluded.score > scores_daily.score THEN excluded.score ELSE scores_daily.score END,
         won = CASE WHEN excluded.score > scores_daily.score THEN excluded.won ELSE scores_daily.won END,
         cleared_tiles = CASE WHEN excluded.score > scores_daily.score THEN excluded.cleared_tiles ELSE scores_daily.cleared_tiles END,
         left_tiles = CASE WHEN excluded.score > scores_daily.score THEN excluded.left_tiles ELSE scores_daily.left_tiles END,
         time_sec = CASE WHEN excluded.score > scores_daily.score THEN excluded.time_sec ELSE scores_daily.time_sec END,
         props_used = CASE WHEN excluded.score > scores_daily.score THEN excluded.props_used ELSE scores_daily.props_used END,
         revive_used = CASE WHEN excluded.score > scores_daily.score THEN excluded.revive_used ELSE scores_daily.revive_used END,
         updated_at = CASE WHEN excluded.score > scores_daily.score THEN excluded.updated_at ELSE scores_daily.updated_at END`
    )
      .bind(currentDateKey, clientId, nickname, claimed, c.factionId, c.score, c.won, c.clearedTiles, c.leftTiles, c.timeSec, c.propsUsed, c.reviveUsed, nowMs)
      .run();
  }

  if (sessionRow) {
    await env.DB.prepare(`UPDATE run_sessions SET status = 'submitted' WHERE run_id = ?`)
      .bind(sessionRow.run_id)
      .run();
  }

  const nextDaily = await computeRankAndGap(env.DB, clientId, currentDateKey);
  const nextAll = await computeRankAndGap(env.DB, clientId, null);
  const dailyRankDelta = prevDaily.rank && nextDaily.rank ? prevDaily.rank - nextDaily.rank : 0;
  const allRankDelta = prevAll.rank && nextAll.rank ? prevAll.rank - nextAll.rank : 0;

  return jsonResp({
    ok: true,
    verified: true,
    claimed: Boolean(claimed),
    nickname,
    score: c.score,
    bestDailyScore: nextDaily.score,
    bestAllScore: nextAll.score,
    dailyRank: nextDaily.rank,
    allRank: nextAll.rank,
    rankDelta: dailyRankDelta || allRankDelta,
    dailyNextTarget: nextDaily.nextTarget,
    allNextTarget: nextAll.nextTarget,
    dateKey: currentDateKey,
    serverTime: nowMs,
  });
}
