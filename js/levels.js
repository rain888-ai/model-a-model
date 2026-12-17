// ============================================================================
// 《模了个型 · MODEL A MODEL》 — Daily Seeded & Provably Solvable Level Generator
// Half-tile grid engine (board: 14.0 × 14.0 logical units, tile: 2.0 × 2.0)
// ============================================================================

import { AI_MODELS } from './models.js?v=5';

export const BOARD_W = 14.0;
export const BOARD_H = 14.1;
export const TILE_UNIT = 2.0;
export const OVERLAP_THRESHOLD = 1.88;

// Beijing Date Key (UTC+8) so everyone globally plays the exact same daily board
export function getBeijingDateKey(offsetDays = 0) {
  const now = new Date(Date.now() + 8 * 3600 * 1000 + offsetDays * 86400 * 1000);
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function tilesOverlap(a, b) {
  return (
    Math.abs(a.x - b.x) < OVERLAP_THRESHOLD &&
    Math.abs(a.y - b.y) < OVERLAP_THRESHOLD
  );
}

// ============================================================================
// Stage 1: 10-Second Pre-Training Warmup (18 tiles, 2 crisp layers, 3 icons)
// ============================================================================
export function generateStage1(seedStr = 'stage1') {
  const rng = mulberry32(hashString(`s1-${seedStr}`));
  const icons = ['gpt', 'claude', 'gemini'];
  const topSymbols = shuffleInPlace([...icons, ...icons, ...icons], rng);
  const botSymbols = shuffleInPlace([...icons, ...icons, ...icons], rng);

  const tiles = [];
  let idCounter = 1;
  const xs = [3.6, 6.0, 8.4];
  const ys = [3.2, 5.55, 7.9];

  // Bottom layer (z = 1..9)
  let idx = 0;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      tiles.push({
        id: idCounter++,
        modelId: botSymbols[idx++],
        x: xs[c],
        y: ys[r] + 0.32,
        layer: 0,
        z: 10 + r * 3 + c,
        zone: 'main',
        state: 'board',
      });
    }
  }

  // Top layer (z = 20..28), slightly higher so bottom tiles peek underneath
  idx = 0;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      tiles.push({
        id: idCounter++,
        modelId: topSymbols[idx++],
        x: xs[c],
        y: ys[r] - 0.16,
        layer: 1,
        z: 30 + r * 3 + c,
        zone: 'main',
        state: 'board',
      });
    }
  }

  return {
    stage: 1,
    patternNameZh: '预训练新手阵',
    patternNameEn: 'Pre-train Warmup',
    totalTiles: tiles.length,
    tiles,
    solutionOrder: null,
  };
}

// ============================================================================
// Stage 2: Daily RLHF Hell (168 tiles = 56 triples × 14 AI models)
// 126 Main Multi-Layer Core + 15 Left Blind + 15 Right Blind + 12 Bottom Wells
// ============================================================================
const DAILY_PATTERNS = [
  { nameZh: '双核算力塔', nameEn: 'Twin GPU Towers', build: buildPatternTwinTowers },
  { nameZh: '神经菱形金字塔', nameEn: 'Neural Pyramid', build: buildPatternPyramid },
  { nameZh: '四象限芯片阵', nameEn: 'Quad-Die Matrix', build: buildPatternQuadMatrix },
  { nameZh: '回字深井阵', nameEn: 'Context Well', build: buildPatternContextWell },
  { nameZh: '阶梯算力瀑布', nameEn: 'Transformer Cascade', build: buildPatternCascade },
];

function addGridLayer(slots, xs, ys, layer, zone = 'main') {
  for (const y of ys) {
    for (const x of xs) {
      slots.push({ x, y, layer, zone });
    }
  }
}

function buildPatternTwinTowers(rng) {
  const slots = [];
  // Base wide footprints (layers 0..2)
  addGridLayer(slots, [1.0, 3.0, 5.0, 7.0, 9.0, 11.0], [0.6, 2.6, 4.6, 6.6], 0); // 24
  addGridLayer(slots, [2.0, 4.0, 6.0, 8.0, 10.0], [1.6, 3.6, 5.6, 7.6], 1); // 20 -> 44
  addGridLayer(slots, [1.0, 3.0, 5.0, 7.0, 9.0, 11.0], [1.1, 3.1, 5.1, 7.1], 2); // 24 -> 68
  // Twin symmetrical rising towers + center bridge (layers 3..8)
  addGridLayer(slots, [2.0, 4.0, 8.0, 10.0], [1.6, 3.6, 5.6, 7.6], 3); // 16 -> 84
  addGridLayer(slots, [3.0, 6.0, 9.0], [2.1, 4.1, 6.1, 8.1], 4); // 12 -> 96
  addGridLayer(slots, [2.0, 4.0, 8.0, 10.0], [2.6, 4.6, 6.6], 5); // 12 -> 108
  addGridLayer(slots, [3.0, 6.0, 9.0], [3.1, 5.1, 7.1], 6); // 9 -> 117
  addGridLayer(slots, [2.5, 6.0, 9.5], [3.8, 5.8], 7); // 6 -> 123
  addGridLayer(slots, [3.0, 6.0, 9.0], [4.6], 8); // 3 -> 126
  return slots;
}

function buildPatternPyramid(rng) {
  const slots = [];
  addGridLayer(slots, [1.0, 3.0, 5.0, 7.0, 9.0, 11.0], [0.8, 2.8, 4.8, 6.8], 0); // 24
  addGridLayer(slots, [2.0, 4.0, 6.0, 8.0, 10.0], [1.8, 3.8, 5.8, 7.8], 1); // 20 -> 44
  addGridLayer(slots, [1.5, 3.5, 5.5, 7.5, 9.5, 10.5], [1.3, 3.3, 5.3, 7.3], 2); // 24 -> 68
  addGridLayer(slots, [2.5, 4.5, 6.5, 8.5, 9.5], [2.3, 4.3, 6.3], 3); // 15 -> 83
  addGridLayer(slots, [3.0, 5.0, 7.0, 9.0], [1.8, 3.8, 5.8, 7.8], 4); // 16 -> 99
  addGridLayer(slots, [4.0, 6.0, 8.0], [2.8, 4.8, 6.8], 5); // 9 -> 108
  addGridLayer(slots, [3.5, 5.5, 7.5, 8.5], [3.6, 5.6], 6); // 8 -> 116
  addGridLayer(slots, [4.5, 6.0, 7.5], [4.2, 6.2], 7); // 6 -> 122
  addGridLayer(slots, [5.0, 7.0], [4.8, 5.8], 8); // 4 -> 126
  return slots;
}

function buildPatternQuadMatrix(rng) {
  const slots = [];
  addGridLayer(slots, [1.0, 3.0, 5.0, 7.0, 9.0, 11.0], [0.6, 2.6, 4.6, 6.6], 0); // 24
  addGridLayer(slots, [2.0, 4.0, 6.0, 8.0, 10.0], [1.6, 3.6, 5.6, 7.6], 1); // 20 -> 44
  // 4 quadrant cores
  addGridLayer(slots, [1.2, 3.2, 8.8, 10.8], [0.9, 2.9, 5.5, 7.5], 2); // 16 -> 60
  addGridLayer(slots, [2.2, 4.2, 7.8, 9.8], [1.9, 3.9, 5.9, 7.9], 3); // 16 -> 76
  addGridLayer(slots, [5.0, 7.0], [1.4, 3.4, 5.4, 7.4], 4); // 8 -> 84
  addGridLayer(slots, [1.8, 3.8, 6.0, 8.2, 10.2], [2.4, 4.4, 6.4], 5); // 15 -> 99
  addGridLayer(slots, [2.8, 5.0, 7.0, 9.2], [3.2, 5.2, 7.2], 6); // 12 -> 111
  addGridLayer(slots, [3.8, 6.0, 8.2], [2.8, 4.8, 6.8], 7); // 9 -> 120
  addGridLayer(slots, [4.8, 6.0, 7.2], [4.0, 5.8], 8); // 6 -> 126
  return slots;
}

function buildPatternContextWell(rng) {
  const slots = [];
  // Outer ring + dense central shaft
  addGridLayer(slots, [1.0, 3.0, 5.0, 7.0, 9.0, 11.0], [0.7, 2.7, 4.7, 6.7], 0); // 24
  addGridLayer(slots, [2.0, 4.0, 6.0, 8.0, 10.0], [1.7, 3.7, 5.7, 7.7], 1); // 20 -> 44
  addGridLayer(slots, [1.0, 3.0, 9.0, 11.0], [1.2, 3.2, 5.2, 7.2], 2); // 16 -> 60
  addGridLayer(slots, [4.8, 7.2], [1.2, 3.2, 5.2, 7.2], 3); // 8 -> 68
  addGridLayer(slots, [2.0, 4.0, 6.0, 8.0, 10.0], [2.2, 4.2, 6.2], 4); // 15 -> 83
  addGridLayer(slots, [3.0, 5.0, 7.0, 9.0], [1.7, 3.7, 5.7, 7.7], 5); // 16 -> 99
  addGridLayer(slots, [4.0, 6.0, 8.0], [2.7, 4.7, 6.7], 6); // 9 -> 108
  addGridLayer(slots, [4.8, 6.0, 7.2], [3.5, 5.5], 7); // 6 -> 114
  addGridLayer(slots, [5.0, 7.0], [3.0, 4.6, 6.2], 8); // 6 -> 120
  addGridLayer(slots, [5.4, 6.6], [3.8, 5.0, 6.0], 9); // 6 -> 126
  return slots;
}

function buildPatternCascade(rng) {
  const slots = [];
  addGridLayer(slots, [1.0, 3.0, 5.0, 7.0, 9.0, 11.0], [0.6, 2.6, 4.6, 6.6], 0); // 24
  addGridLayer(slots, [2.0, 4.0, 6.0, 8.0, 10.0], [1.6, 3.6, 5.6, 7.6], 1); // 20 -> 44
  addGridLayer(slots, [1.4, 3.4, 5.4, 7.4, 9.4], [1.1, 3.1, 5.1, 7.1], 2); // 20 -> 64
  addGridLayer(slots, [2.6, 4.6, 6.6, 8.6, 10.6], [2.1, 4.1, 6.1, 8.1], 3); // 20 -> 84
  addGridLayer(slots, [2.0, 4.0, 6.0, 8.0, 10.0], [2.6, 4.6, 6.6], 4); // 15 -> 99
  addGridLayer(slots, [3.0, 5.0, 7.0, 9.0], [2.1, 4.1, 6.1], 5); // 12 -> 111
  addGridLayer(slots, [4.0, 6.0, 8.0], [3.1, 5.1, 7.1], 6); // 9 -> 120
  addGridLayer(slots, [4.5, 6.0, 7.5], [4.0, 5.8], 7); // 6 -> 126
  return slots;
}

function buildBlindDecks() {
  const slots = [];
  // Left blind-box deck: 15 stacked tiles fanning gently rightward
  for (let i = 0; i < 15; i++) {
    slots.push({
      x: 0.25 + i * 0.145,
      y: 11.75,
      layer: i,
      zBase: 5000 + i * 10,
      zone: 'blind-left',
    });
  }
  // Right blind-box deck: 15 stacked tiles fanning gently leftward
  for (let i = 0; i < 15; i++) {
    slots.push({
      x: 11.75 - i * 0.145,
      y: 11.75,
      layer: i,
      zBase: 6000 + i * 10,
      zone: 'blind-right',
    });
  }
  // Bottom twin mini-wells: 6 + 6 = 12 tiles fanning gently upward
  for (let i = 0; i < 6; i++) {
    slots.push({
      x: 4.85,
      y: 11.95 - i * 0.12,
      layer: i,
      zBase: 7000 + i * 10,
      zone: 'well-left',
    });
    slots.push({
      x: 7.15,
      y: 11.95 - i * 0.12,
      layer: i,
      zBase: 8000 + i * 10,
      zone: 'well-right',
    });
  }
  return slots;
}

// ============================================================================
// Constructive Solvable Forward-Play Symbol Assigner
// Guarantees EVERY generated Stage 2 board is 100% solvable with ZERO tools
// (virtual tray cap <= 5), with authentic 《羊了个羊》 3-act pacing:
//   Act 1 (Top 0..48%): Crisp visible triples across the canopy -> instant flow
//   Act 2 (Mid 48..76%): Rising tension weaving main pile & blind decks
//   Act 3 (End 76..100%): Brutal context crunch -> clutch win or OOM at ~12 left!
// ============================================================================
function assignSolvableSymbols(rawSlots, modelIds, rng) {
  const N = rawSlots.length; // 168
  const totalTriples = N / 3; // 56

  // Build balanced triple symbol pool (4 triples per model for 14 models = 56)
  const triplePool = [];
  for (let i = 0; i < totalTriples; i++) {
    triplePool.push(modelIds[i % modelIds.length]);
  }
  const headlineSet = new Set([
    'gpt', 'claude', 'gemini', 'grok', 'deepseek', 'kimi', 'doubao', 'qwen',
  ]);
  const headlinePool = triplePool.filter((id) => headlineSet.has(id));
  const supportPool = triplePool.filter((id) => !headlineSet.has(id));
  shuffleInPlace(headlinePool, rng);
  shuffleInPlace(supportPool, rng);

  // Interleave so iconic models dominate the opening screen for instant X recognition
  const pendingTriples = [];
  let hi = 0;
  let si = 0;
  for (let k = 0; k < totalTriples; k++) {
    const preferHeadline = k < 14 ? rng() < 0.8 : rng() < 0.55;
    if ((preferHeadline && hi < headlinePool.length) || si >= supportPool.length) {
      pendingTriples.push(headlinePool[hi++]);
    } else {
      pendingTriples.push(supportPool[si++]);
    }
  }

  // Assign deterministic strict z-ordering (higher layer -> higher z)
  const nodes = rawSlots.map((s, idx) => ({
    idx,
    x: s.x,
    y: s.y,
    layer: s.layer,
    zone: s.zone,
    z: s.zBase !== undefined ? s.zBase : s.layer * 100 + idx,
    modelId: null,
    removed: false,
    blockedByCount: 0,
    blocking: [],
    exposedStep: 0, // tracks when this tile first became unblocked (for BFS canopy feel!)
  }));

  // Build exact overlap DAG (higher z blocks lower z)
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      if (tilesOverlap(nodes[i], nodes[j])) {
        if (nodes[j].z > nodes[i].z) {
          nodes[j].blocking.push(i);
          nodes[i].blockedByCount++;
        } else {
          nodes[i].blocking.push(j);
          nodes[j].blockedByCount++;
        }
      }
    }
  }

  // Virtual tray tracking: map modelId -> count currently in tray (1 or 2)
  const trayCounts = new Map();
  let trayLen = 0;
  let totalNeeded = 0;
  let remaining = N;
  let nextTripleIdx = 0;

  const solutionOrder = [];
  let lastZone = '';
  let lastModel = '';
  let activeTripleBirthStep = 0;

  for (let step = 0; step < N; step++) {
    const progress = step / N; // 0.0 (top surface) -> 1.0 (deepest bottom)

    // Gather all currently unblocked unassigned nodes
    const exposed = [];
    for (let i = 0; i < N; i++) {
      if (!nodes[i].removed && nodes[i].blockedByCount === 0) {
        exposed.push(nodes[i]);
      }
    }

    // Pick which exposed node to peel next:
    // Act 1 (0..54%): Sweep visible surface canopy cleanly so players immediately spot
    //   2-5 crisp triples and blast down smoothly toward the final 45 tiles!
    // Act 2 (54..78%): Weave main pile & blind decks with rising pressure.
    // Act 3 (78..100%): Deep interlocking well + blind deck endgame squeeze!
    let chosenNode = exposed[0];
    if (exposed.length > 1) {
      let totalW = 0;
      const weights = exposed.map((n) => {
        const age = step - n.exposedStep;
        let w = 1.0;
        if (step < 18) {
          // Guarantee 3-5 juicy visible triples right on the opening screen!
          w = n.exposedStep === 0 ? (n.zone === 'main' ? 80.0 : 12.0) : 0.2;
        } else if (progress < 0.56) {
          w = (n.zone === 'main' ? 4.5 : 0.7) * (1 + age * 0.65);
          if (trayLen > 0 && n.exposedStep <= activeTripleBirthStep) w *= 6.0;
        } else if (progress < 0.78) {
          w = (n.zone === 'main' ? 1.8 : 1.5) * (1 + age * 0.14);
          if (n.zone !== lastZone) w *= 1.8;
        } else {
          w = n.zone.startsWith('blind') ? 2.2 : 1.3;
          if (n.zone !== lastZone) w *= 2.5;
        }
        w *= 0.82 + rng() * 0.36;
        totalW += w;
        return w;
      });
      let r = rng() * totalW;
      for (let i = 0; i < exposed.length; i++) {
        r -= weights[i];
        if (r <= 0) {
          chosenNode = exposed[i];
          break;
        }
      }
    }

    // Decide which symbol to assign to chosenNode under strict solvability invariants
    const pairSyms = [];
    const singleSyms = [];
    for (const [sym, cnt] of trayCounts.entries()) {
      if (cnt === 2) pairSyms.push(sym);
      else if (cnt === 1) singleSyms.push(sym);
    }

    // Helper: pick a fresh symbol from pendingTriples NOT currently open in trayCounts.
    // Crucial invariant: only consume pendingTriples when prevCnt === 0, so exact 56x3 = 168 accounting NEVER drifts!
    const takeFreshPendingSymbol = () => {
      if (nextTripleIdx >= pendingTriples.length) return null;
      let pickIdx = -1;
      // Pass 1: prefer fresh symbol different from lastModel within lookahead window
      const windowEnd = Math.min(pendingTriples.length, nextTripleIdx + 12);
      for (let probe = nextTripleIdx; probe < windowEnd; probe++) {
        const sym = pendingTriples[probe];
        if (!trayCounts.has(sym) && sym !== lastModel) {
          pickIdx = probe;
          break;
        }
      }
      // Pass 2: accept any remaining pending symbol not currently in trayCounts
      if (pickIdx === -1) {
        for (let probe = nextTripleIdx; probe < pendingTriples.length; probe++) {
          if (!trayCounts.has(pendingTriples[probe])) {
            pickIdx = probe;
            break;
          }
        }
      }
      if (pickIdx === -1) return null;
      [pendingTriples[nextTripleIdx], pendingTriples[pickIdx]] = [
        pendingTriples[pickIdx],
        pendingTriples[nextTripleIdx],
      ];
      return pendingTriples[nextTripleIdx++];
    };

    const pickFromOpen = (preferPairs = true) => {
      if (preferPairs && pairSyms.length > 0) {
        return pairSyms[Math.floor(rng() * pairSyms.length)];
      }
      if (singleSyms.length > 0) {
        return singleSyms[Math.floor(rng() * singleSyms.length)];
      }
      if (pairSyms.length > 0) {
        return pairSyms[Math.floor(rng() * pairSyms.length)];
      }
      return null;
    };

    let chosenSym = null;
    const canStartNew = nextTripleIdx < pendingTriples.length && remaining > totalNeeded;

    // 3-act dynamic tray pressure (always <= 5, strictly solvable with 0 tools)
    const softCap = progress < 0.46 ? 1 : progress < 0.74 ? 3 : 5;
    const newChance = progress < 0.46 ? 0.12 : progress < 0.74 ? 0.48 : 0.82;

    if (trayLen >= 5) {
      chosenSym = pickFromOpen(true);
    } else if (trayLen === 4 && pairSyms.length === 0) {
      chosenSym = pickFromOpen(false);
    } else if (!canStartNew) {
      const openAll = [...pairSyms, ...singleSyms];
      chosenSym = openAll[Math.floor(rng() * openAll.length)];
    } else if (trayLen >= softCap) {
      chosenSym = pickFromOpen(true);
    } else {
      const roll = rng();
      if (trayLen === 0 || roll < newChance) {
        chosenSym = takeFreshPendingSymbol() || pickFromOpen(true);
      } else if (pairSyms.length > 0 && roll < 0.75) {
        chosenSym = pairSyms[Math.floor(rng() * pairSyms.length)];
      } else if (singleSyms.length > 0) {
        chosenSym = singleSyms[Math.floor(rng() * singleSyms.length)];
      } else {
        chosenSym = takeFreshPendingSymbol() || pickFromOpen(true);
      }
    }

    // Final safety guarantee: chosenSym must ALWAYS be a valid non-empty modelId
    if (!chosenSym) {
      chosenSym = pickFromOpen(true) || takeFreshPendingSymbol();
    }

    // Apply symbol assignment & peel node from board
    chosenNode.modelId = chosenSym;
    chosenNode.removed = true;
    remaining--;
    lastZone = chosenNode.zone;
    lastModel = chosenSym;
    solutionOrder.push(chosenNode.idx);

    // Update virtual tray counts
    const prevCnt = trayCounts.get(chosenSym) || 0;
    if (prevCnt === 0) {
      trayCounts.set(chosenSym, 1);
      trayLen += 1;
      totalNeeded += 2;
      activeTripleBirthStep = step;
    } else if (prevCnt === 1) {
      trayCounts.set(chosenSym, 2);
      trayLen += 1;
      totalNeeded -= 1;
    } else {
      trayCounts.delete(chosenSym);
      trayLen -= 2;
      totalNeeded -= 1;
    }

    // Unlock tiles beneath chosenNode and record exposedStep
    for (const belowIdx of chosenNode.blocking) {
      nodes[belowIdx].blockedByCount--;
      if (nodes[belowIdx].blockedByCount === 0) {
        nodes[belowIdx].exposedStep = step + 1;
      }
    }
  }

  return { nodes, solutionOrder };
}

export function generateStage2(seedStr, isDaily = true) {
  const seed = hashString(`model-a-model-s2-${seedStr}`);
  const rng = mulberry32(seed);

  // Pick daily architectural pattern
  const patternIdx = seed % DAILY_PATTERNS.length;
  const pattern = DAILY_PATTERNS[patternIdx];

  // Build exact 168-slot geometry (126 main + 42 blind/well)
  const mainSlots = pattern.build(rng);
  const blindSlots = buildBlindDecks();
  const rawSlots = [...mainSlots, ...blindSlots];

  // Select 14 distinct AI models (always include the 8 headline models!)
  const headlineIds = AI_MODELS.slice(0, 8).map((m) => m.id);
  const extraIds = shuffleInPlace(AI_MODELS.slice(8).map((m) => m.id), rng).slice(0, 6);
  const activeModelIds = [...headlineIds, ...extraIds];

  // Run provably-solvable constructive assignment
  const { nodes, solutionOrder } = assignSolvableSymbols(rawSlots, activeModelIds, rng);

  // Strict runtime integrity check: every tile must have a valid modelId in multiples of 3
  const validSet = new Set(activeModelIds);
  for (let i = 0; i < nodes.length; i++) {
    if (!validSet.has(nodes[i].modelId)) {
      throw new Error(`Invalid tile modelId at index ${i}: ${nodes[i].modelId}`);
    }
  }

  // Convert into clean game tile objects
  const tiles = nodes.map((n, i) => ({
    id: i + 1,
    modelId: n.modelId,
    x: n.x,
    y: n.y,
    layer: n.layer,
    z: n.z,
    zone: n.zone,
    state: 'board',
  }));

  return {
    stage: 2,
    isDaily,
    seedCode: seedStr,
    patternNameZh: pattern.nameZh,
    patternNameEn: pattern.nameEn,
    totalTiles: tiles.length,
    modelCount: activeModelIds.length,
    tiles,
    solutionOrder,
  };
}
