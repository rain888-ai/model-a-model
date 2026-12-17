import {
  VALID_FACTIONS,
  assignTiedRanks,
  getBeijingDateKey,
  handleOptions,
  isValidClientId,
  jsonResp,
} from './_shared.js';

export async function onRequestOptions() {
  return handleOptions();
}

export async function onRequestGet(context) {
  const { request, env } = context;
  if (!env?.DB) {
    return jsonResp({ ok: false, error: 'DB_NOT_BOUND' }, 503);
  }

  const url = new URL(request.url);
  const tabParam = url.searchParams.get('tab') || 'daily';
  const tab = tabParam === 'all' ? 'all' : 'daily';
  const clientId = url.searchParams.get('clientId') || '';
  const nowMs = Date.now();
  const reqDate = (url.searchParams.get('date') || '').slice(0, 10);
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(reqDate) ? reqDate : getBeijingDateKey(nowMs);

  const listQuery = tab === 'daily'
    ? env.DB.prepare(
        `SELECT client_id, nickname, faction_id, score, won, cleared_tiles, left_tiles, time_sec, props_used, revive_used, updated_at
         FROM scores_daily
         WHERE date_key = ? AND claimed = 1
         ORDER BY score DESC, updated_at ASC
         LIMIT 50`
      ).bind(dateKey)
    : env.DB.prepare(
        `SELECT client_id, nickname, faction_id, score, won, cleared_tiles, left_tiles, time_sec, props_used, revive_used, updated_at
         FROM scores_all
         WHERE claimed = 1
         ORDER BY score DESC, updated_at ASC
         LIMIT 50`
      );

  const countQuery = tab === 'daily'
    ? env.DB.prepare(`SELECT COUNT(*) AS total FROM scores_daily WHERE date_key = ? AND claimed = 1`).bind(dateKey)
    : env.DB.prepare(`SELECT COUNT(*) AS total FROM scores_all WHERE claimed = 1`);

  const statsQuery = env.DB.prepare(`SELECT attempts, clears FROM daily_stats WHERE date_key = ?`).bind(dateKey);
  const factionQuery = env.DB.prepare(`SELECT faction_id, clears FROM faction_daily WHERE date_key = ?`).bind(dateKey);

  const [listRes, countRes, statsRes, factionRes] = await Promise.all([
    listQuery.all(),
    countQuery.first(),
    statsQuery.first(),
    factionQuery.all(),
  ]);

  const rawRows = (listRes.results || []).map((row) => ({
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
  }));
  const rows = assignTiedRanks(rawRows);

  const factions = {};
  for (const fid of VALID_FACTIONS) factions[fid] = 0;
  for (const r of factionRes.results || []) {
    if (VALID_FACTIONS.has(r.faction_id)) factions[r.faction_id] = r.clears;
  }

  let me = null;
  if (isValidClientId(clientId)) {
    const myRow = tab === 'daily'
      ? await env.DB.prepare(
          `SELECT nickname, claimed, faction_id, score, won, cleared_tiles, left_tiles, time_sec, props_used, revive_used
           FROM scores_daily WHERE date_key = ? AND client_id = ?`
        ).bind(dateKey, clientId).first()
      : await env.DB.prepare(
          `SELECT nickname, claimed, faction_id, score, won, cleared_tiles, left_tiles, time_sec, props_used, revive_used
           FROM scores_all WHERE client_id = ?`
        ).bind(clientId).first();

    if (myRow) {
      let rank = null;
      let nextTarget = null;
      if (myRow.claimed) {
        const above = tab === 'daily'
          ? await env.DB.prepare(
              `SELECT COUNT(*) AS cnt FROM scores_daily WHERE date_key = ? AND claimed = 1 AND score > ?`
            ).bind(dateKey, myRow.score).first()
          : await env.DB.prepare(
              `SELECT COUNT(*) AS cnt FROM scores_all WHERE claimed = 1 AND score > ?`
            ).bind(myRow.score).first();
        rank = (above?.cnt || 0) + 1;

        const nextRow = tab === 'daily'
          ? await env.DB.prepare(
              `SELECT nickname, score, won, time_sec FROM scores_daily
               WHERE date_key = ? AND claimed = 1 AND score > ?
               ORDER BY score ASC, updated_at ASC LIMIT 1`
            ).bind(dateKey, myRow.score).first()
          : await env.DB.prepare(
              `SELECT nickname, score, won, time_sec FROM scores_all
               WHERE claimed = 1 AND score > ?
               ORDER BY score ASC, updated_at ASC LIMIT 1`
            ).bind(myRow.score).first();

        if (nextRow) {
          nextTarget = {
            name: nextRow.nickname,
            score: nextRow.score,
            gap: nextRow.score - myRow.score,
            won: Boolean(nextRow.won),
            timeSec: nextRow.time_sec,
          };
        }
      }

      me = {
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
        rank,
        nextTarget,
      };
    }
  }

  return jsonResp({
    ok: true,
    tab,
    dateKey,
    serverTime: nowMs,
    totalPlayers: countRes?.total || rows.length,
    totalAttempts: statsRes?.attempts || 0,
    totalClears: statsRes?.clears || 0,
    factions,
    rows,
    me,
  });
}
