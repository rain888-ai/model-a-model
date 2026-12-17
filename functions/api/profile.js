import {
  getBeijingDateKey,
  handleOptions,
  isValidClientId,
  jsonResp,
  normalizeFactionId,
  sanitizeNickname,
} from './_shared.js';

export async function onRequestOptions() {
  return handleOptions();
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

  const nickname = sanitizeNickname(body.nickname);
  if (!nickname) {
    return jsonResp({ ok: false, error: 'INVALID_NICKNAME', reason: '请输入 1-14 位有效昵称' }, 400);
  }

  const factionId = normalizeFactionId(body.factionId);
  const nowMs = Date.now();
  const dateKey = getBeijingDateKey(nowMs);

  await env.DB.prepare(
    `INSERT INTO players (client_id, nickname, faction_id, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(client_id) DO UPDATE SET
       nickname = excluded.nickname,
       faction_id = excluded.faction_id,
       updated_at = excluded.updated_at`
  )
    .bind(clientId, nickname, factionId, nowMs)
    .run();

  // Play-first, claim-later: publish any already-verified unclaimed score & preserve personal best on rename
  await env.DB.prepare(`UPDATE scores_all SET nickname = ?, claimed = 1 WHERE client_id = ?`)
    .bind(nickname, clientId)
    .run();

  await env.DB.prepare(`UPDATE scores_daily SET nickname = ?, claimed = 1 WHERE client_id = ?`)
    .bind(nickname, clientId)
    .run();

  const myDaily = await env.DB.prepare(
    `SELECT score FROM scores_daily WHERE date_key = ? AND client_id = ? AND claimed = 1`
  )
    .bind(dateKey, clientId)
    .first();

  const myAll = await env.DB.prepare(
    `SELECT score FROM scores_all WHERE client_id = ? AND claimed = 1`
  )
    .bind(clientId)
    .first();

  let dailyRank = null;
  let dailyNextTarget = null;
  if (myDaily) {
    const above = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM scores_daily WHERE date_key = ? AND claimed = 1 AND score > ?`
    )
      .bind(dateKey, myDaily.score)
      .first();
    dailyRank = (above?.cnt || 0) + 1;

    const nextRow = await env.DB.prepare(
      `SELECT nickname, score, won, time_sec FROM scores_daily
       WHERE date_key = ? AND claimed = 1 AND score > ?
       ORDER BY score ASC, updated_at ASC LIMIT 1`
    )
      .bind(dateKey, myDaily.score)
      .first();
    if (nextRow) {
      dailyNextTarget = {
        name: nextRow.nickname,
        score: nextRow.score,
        gap: nextRow.score - myDaily.score,
        won: Boolean(nextRow.won),
        timeSec: nextRow.time_sec,
      };
    }
  }

  let allRank = null;
  let allNextTarget = null;
  if (myAll) {
    const above = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM scores_all WHERE claimed = 1 AND score > ?`
    )
      .bind(myAll.score)
      .first();
    allRank = (above?.cnt || 0) + 1;

    const nextRow = await env.DB.prepare(
      `SELECT nickname, score, won, time_sec FROM scores_all
       WHERE claimed = 1 AND score > ?
       ORDER BY score ASC, updated_at ASC LIMIT 1`
    )
      .bind(myAll.score)
      .first();
    if (nextRow) {
      allNextTarget = {
        name: nextRow.nickname,
        score: nextRow.score,
        gap: nextRow.score - myAll.score,
        won: Boolean(nextRow.won),
        timeSec: nextRow.time_sec,
      };
    }
  }

  return jsonResp({
    ok: true,
    nickname,
    factionId,
    dailyRank,
    allRank,
    dailyNextTarget,
    allNextTarget,
    dateKey,
    serverTime: nowMs,
  });
}
