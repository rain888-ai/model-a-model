// ============================================================================
// 《模了个型 · MODEL A MODEL》 — Shared Leaderboard Utilities & Anti-Tamper Validator
// Mirrors xiangnningm.pages.dev & swordfront Cloudflare Pages + D1 architecture
// ============================================================================

export const VALID_FACTIONS = new Set([
  'gpt', 'claude', 'gemini', 'grok', 'deepseek', 'kimi', 'doubao', 'qwen',
]);

export const STAGE2_TOTAL_TILES = 168;

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
};

export function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

export function handleOptions() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

// Compute Beijing Date Key (YYYY-MM-DD anchored to UTC+8 00:00)
export function getBeijingDateKey(nowMs = Date.now()) {
  const bj = new Date(nowMs + 8 * 3600 * 1000);
  const y = bj.getUTCFullYear();
  const m = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidClientId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(id);
}

export function normalizeFactionId(raw) {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return VALID_FACTIONS.has(s) ? s : 'gemini';
}

// 1-14 chars: strips leading @, allows CJK, Kana, letters, digits, space, . _ · -
export function sanitizeNickname(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/^@+/, '')
    .replace(/\s+/g, ' ')
    .replace(/[^\u4e00-\u9fa5\u3040-\u30ffA-Za-z0-9 ._·-]/g, '')
    .trim()
    .slice(0, 14);
}

// Server-authoritative composite leaderboard score (算力分)
// Guarantees Stage 2 clears ALWAYS outrank uncleared progress;
// Among clears, 0-tool runs + faster time dominate the top!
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

  // Non-clear progress run (max ~67,800 so clears strictly win; min 100 so even 0-match runs can claim a spot)
  const tilePts = cleared * 400;
  const paceBonus = cleared >= 3 ? Math.max(0, 600 - Math.min(600, sec)) : 100;
  return tilePts + paceBonus;
}

export async function signRunToken(runId, clientId, startedAt, secret) {
  const data = new TextEncoder().encode(`${runId}:${clientId}:${startedAt}:${secret || 'model-a-model-live-v3'}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// Anti-tamper plausibility validation for Stage 2 submissions
export function verifyRunPlausibility(payload, sessionRow, nowMs = Date.now()) {
  const totalTiles = Math.floor(Number(payload.totalTiles) || STAGE2_TOTAL_TILES);
  const clearedTiles = Math.floor(Number(payload.clearedTiles) || 0);
  const leftTiles = Math.floor(Number(payload.leftTiles) || 0);
  const propsUsed = Math.floor(Number(payload.propsUsed) || 0);
  const reviveUsed = Boolean(payload.reviveUsed);
  const timeSec = Math.floor(Number(payload.timeSec) || 0);
  const won = Boolean(payload.won);
  const isDaily = payload.isDaily !== false;
  const factionId = normalizeFactionId(payload.factionId);

  if (totalTiles !== STAGE2_TOTAL_TILES) {
    return { ok: false, reason: '仅第 2 关算力炼狱计入排行榜' };
  }
  if (clearedTiles < 0 || clearedTiles > STAGE2_TOTAL_TILES) {
    return { ok: false, reason: '消除牌数异常' };
  }
  if (leftTiles < 0 || leftTiles > STAGE2_TOTAL_TILES || clearedTiles + leftTiles !== STAGE2_TOTAL_TILES) {
    return { ok: false, reason: '牌局残局数量不一致' };
  }
  if (clearedTiles % 3 !== 0) {
    return { ok: false, reason: '三消数量核验未通过' };
  }
  if (won && (leftTiles !== 0 || clearedTiles !== STAGE2_TOTAL_TILES)) {
    return { ok: false, reason: '通关残局核验未通过' };
  }
  if (propsUsed < 0 || propsUsed > 3) {
    return { ok: false, reason: '道具消耗数异常' };
  }
  if (timeSec < 1 || timeSec > 14400) {
    return { ok: false, reason: '对局耗时异常' };
  }

  // Human speed floor: 56 triples cannot be physically clicked/cleared faster than ~18s
  if (won && timeSec < 18) {
    return { ok: false, reason: '通关速度超过人手极限' };
  }
  // Max plausible clear rate (~9 tiles/sec + generous slack for combos)
  if (clearedTiles > Math.max(24, timeSec * 10 + 18)) {
    return { ok: false, reason: '消除速率超出合理上限' };
  }

  // Wall-clock check against server session start (allows pauses/backgrounding)
  if (sessionRow) {
    const wallSec = Math.max(1, Math.floor((nowMs - sessionRow.started_at) / 1000) + 8);
    if (timeSec > wallSec + 25) {
      return { ok: false, reason: '对局时钟核验未通过' };
    }
  }

  // Monotonic checkpoint verification
  if (Array.isArray(payload.checkpoints) && payload.checkpoints.length > 0) {
    let prevCleared = -1;
    for (const cp of payload.checkpoints.slice(0, 64)) {
      const cc = Number(cp.c) || 0;
      if (cc < prevCleared || cc > STAGE2_TOTAL_TILES) {
        return { ok: false, reason: '分段消除轨迹不一致' };
      }
      prevCleared = cc;
    }
    if (prevCleared > clearedTiles + 3) {
      return { ok: false, reason: '分段终点数据不匹配' };
    }
  }

  const score = computeRunScore({
    won,
    clearedTiles,
    timeSec,
    propsUsed,
    reviveUsed,
  });

  return {
    ok: true,
    clean: {
      won: won ? 1 : 0,
      isDaily: isDaily ? 1 : 0,
      factionId,
      clearedTiles,
      leftTiles,
      timeSec,
      propsUsed,
      reviveUsed: reviveUsed ? 1 : 0,
      score,
    },
  };
}

// Assign competition ranks with ties sharing rank (同分并列: 1, 2, 2, 4)
export function assignTiedRanks(rows) {
  let prevScore = null;
  let currentRank = 0;
  return rows.map((row, idx) => {
    if (prevScore === null || row.score !== prevScore) {
      currentRank = idx + 1;
      prevScore = row.score;
    }
    return { ...row, rank: currentRank };
  });
}
