// Cloudflare Pages Function — Real-Time Daily AI Faction War & Speedrun API
// Bind D1 database as `DB` in wrangler.toml / Cloudflare Pages settings

const VALID_FACTIONS = new Set([
  'gpt', 'claude', 'gemini', 'grok', 'deepseek', 'kimi', 'doubao', 'qwen',
]);

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function onRequestGet({ request, env }) {
  if (!env || !env.DB) {
    return jsonRes({ ok: false, error: 'DB_NOT_BOUND' }, 503);
  }
  const url = new URL(request.url);
  const dateKey = (url.searchParams.get('date') || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    return jsonRes({ ok: false, error: 'INVALID_DATE' }, 400);
  }

  try {
    const totals = await env.DB.prepare(
      `SELECT attempts, clears FROM daily_stats WHERE date_key = ?`
    )
      .bind(dateKey)
      .first();

    const factionRows = await env.DB.prepare(
      `SELECT faction_id, clears FROM faction_daily WHERE date_key = ?`
    )
      .bind(dateKey)
      .all();

    const speedRows = await env.DB.prepare(
      `SELECT nickname, faction_id, time_sec, props_used
       FROM daily_speedruns
       WHERE date_key = ?
       ORDER BY time_sec ASC, props_used ASC, created_at ASC
       LIMIT 20`
    )
      .bind(dateKey)
      .all();

    const factions = {};
    for (const f of VALID_FACTIONS) factions[f] = 0;
    for (const row of factionRows.results || []) {
      factions[row.faction_id] = row.clears;
    }

    return jsonRes({
      ok: true,
      dateKey,
      totalAttempts: totals ? totals.attempts : 0,
      totalClears: totals ? totals.clears : 0,
      factions,
      speedruns: (speedRows.results || []).map((r) => ({
        nickname: r.nickname,
        factionId: r.faction_id,
        timeSec: r.time_sec,
        propsUsed: r.props_used,
      })),
    });
  } catch (err) {
    return jsonRes({ ok: false, error: String(err) }, 500);
  }
}

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) {
    return jsonRes({ ok: false, error: 'DB_NOT_BOUND' }, 503);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonRes({ ok: false, error: 'BAD_JSON' }, 400);
  }

  const dateKey = String(body.dateKey || '').slice(0, 10);
  const factionId = String(body.factionId || '');
  const won = !!body.won;
  const nickname = String(body.nickname || '算力驯羊师').trim().slice(0, 16) || '算力驯羊师';
  const timeSec = Math.max(10, Math.min(7200, Math.round(Number(body.timeSec) || 120)));
  const propsUsed = Math.max(0, Math.min(4, Math.round(Number(body.propsUsed) || 0)));

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !VALID_FACTIONS.has(factionId)) {
    return jsonRes({ ok: false, error: 'INVALID_PARAMS' }, 400);
  }

  try {
    const stmts = [
      env.DB.prepare(
        `INSERT INTO daily_stats (date_key, attempts, clears) VALUES (?, 1, ?)
         ON CONFLICT(date_key) DO UPDATE SET attempts = attempts + 1, clears = clears + excluded.clears`
      ).bind(dateKey, won ? 1 : 0),
    ];

    if (won) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO faction_daily (date_key, faction_id, clears) VALUES (?, ?, 1)
           ON CONFLICT(date_key, faction_id) DO UPDATE SET clears = clears + 1`
        ).bind(dateKey, factionId)
      );
      stmts.push(
        env.DB.prepare(
          `INSERT INTO daily_speedruns (date_key, nickname, faction_id, time_sec, props_used, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).bind(dateKey, nickname, factionId, timeSec, propsUsed, Date.now())
      );
    }

    await env.DB.batch(stmts);
    return jsonRes({ ok: true });
  } catch (err) {
    return jsonRes({ ok: false, error: String(err) }, 500);
  }
}
