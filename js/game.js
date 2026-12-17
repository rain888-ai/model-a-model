// ============================================================================
// 《模了个型 · MODEL A MODEL》 — High-Performance 60fps Game Engine
// Optimizations for X Mobile In-App WebView:
//  - Precomputed static overlap adjacency DAG (O(deg) incremental unlocks!)
//  - O(1) direct tile.el DOM handles (zero querySelectorAll scans during play)
//  - Cached tray slot rects (zero forced synchronous reflows on tap)
//  - Monotonic runEpoch + animation/FX cleanup (zero timer or DOM leaks)
//  - In-place image swap on Shuffle (zero 168-node DOM recreation)
//  - Eager img.decode() bitmap warmup (zero first-frame hitch)
// ============================================================================

import { AI_MODELS, MODEL_BY_ID, FACTIONS, I18N, renderLogoHtml, loadModelLogoImage } from './models.js?v=3';
import {
  BOARD_W,
  BOARD_H,
  TILE_UNIT,
  tilesOverlap,
  getBeijingDateKey,
  generateStage1,
  generateStage2,
  shuffleInPlace,
} from './levels.js?v=3';
import { sound } from './audio.js?v=3';
import {
  STAGE2_TOTAL_TILES,
  LeaderboardClient,
  loadProfile,
  saveProfile,
  sanitizeNicknameClient,
  formatSyncClock,
  computeRunScore,
} from './leaderboard.js?v=3';
import { generateSharePoster } from './poster.js?v=3';

// ============================================================================
// App, Leaderboard & Game State
// ============================================================================
const profile = loadProfile();
const lb = new LeaderboardClient();

const appState = {
  screen: 'home', // 'home' | 'game'
  lang: profile.lang || 'zh',
  summaryData: null,
  rankTab: 'daily', // 'daily' | 'all' | 'factions' | 'local'
  lastPosterDataUrl: null,
  lastResultPayload: null,
  nickModalReturnTo: 'rank',
};

const game = {
  active: false,
  locked: false,
  runEpoch: 0, // Monotonic epoch cancels stale timers/flights across restarts
  stage: 1,
  isDaily: true,
  seedCode: '',
  patternNameZh: '',
  patternNameEn: '',
  tiles: [],
  tray: [],
  dockBays: [[], [], []],
  history: [],
  tools: { out: 1, undo: 1, shuffle: 1 },
  propsUsed: 0,
  reviveUsed: false,
  startTimeMs: 0,
  elapsedSec: 0,
  timerInterval: null,
  combo: 0,
  lastMatchTimeMs: 0,
  unitPx: 26,
  tileW: 52,
  tileH: 58,
  leftDeckCount: 0,
  rightDeckCount: 0,
  remainingCount: 0,
  cachedSlots: [], // Cached tray slot geometry (avoids reflow on every tap)
  trayElMap: new Map(), // O(1) tray DOM node lookup
  inFlightIds: new Set(), // Tracks tiles currently flying into tray
};

// ============================================================================
// DOM References
// ============================================================================
const $ = (id) => document.getElementById(id);

const els = {
  stageShell: $('stage-shell'),
  grassLayer: $('grassLayer'),
  screenHome: $('screen-home'),
  screenGame: $('screen-game'),

  // Home controls
  nickInput: $('nickInput'),
  btnLang: $('btnLang'),
  btnAudioHome: $('btnAudioHome'),
  homeTitle: $('homeTitle'),
  homeSub: $('homeSub'),
  homeTagline: $('homeTagline'),
  statClearRate: $('statClearRate'),
  lblClearRate: $('lblClearRate'),
  statTotalCleared: $('statTotalCleared'),
  lblTotalCleared: $('lblTotalCleared'),
  statMyClears: $('statMyClears'),
  lblMyClears: $('lblMyClears'),
  lblSelectFaction: $('lblSelectFaction'),
  homeDatePill: $('homeDatePill'),
  factionGrid: $('factionGrid'),
  btnStartDaily: $('btnStartDaily'),
  txtStartDaily: $('txtStartDaily'),
  btnStartEndless: $('btnStartEndless'),
  txtStartEndless: $('txtStartEndless'),
  btnOpenRank: $('btnOpenRank'),
  txtBtnRank: $('txtBtnRank'),
  btnOpenRules: $('btnOpenRules'),
  txtBtnRules: $('txtBtnRules'),

  // Game HUD & Board
  btnGameHome: $('btnGameHome'),
  btnGameRestart: $('btnGameRestart'),
  btnGameRank: $('btnGameRank'),
  btnAudioGame: $('btnAudioGame'),
  stageBadge: $('stageBadge'),
  remainingText: $('remainingText'),
  timerText: $('timerText'),
  boardWrap: $('boardWrap'),
  board: $('board'),
  deckCounterLeft: $('deckCounterLeft'),
  deckCounterRight: $('deckCounterRight'),
  fxLayer: $('fxLayer'),
  dockArea: $('dockArea'),
  dockSlots: $('dockSlots'),
  dangerBanner: $('dangerBanner'),
  trayFrame: $('trayFrame'),
  traySlots: $('traySlots'),
  trayTiles: $('trayTiles'),
  flightLayer: $('flightLayer'),
  toast: $('toast'),

  // Power-ups
  btnToolOut: $('btnToolOut'),
  btnToolUndo: $('btnToolUndo'),
  btnToolShuffle: $('btnToolShuffle'),
  countOut: $('countOut'),
  countUndo: $('countUndo'),
  countShuffle: $('countShuffle'),
  txtPropOut: $('txtPropOut'),
  txtPropUndo: $('txtPropUndo'),
  txtPropShuffle: $('txtPropShuffle'),

  // Modals
  modalStage2: $('modal-stage2'),
  s1ClearTitle: $('s1ClearTitle'),
  s1ClearSub: $('s1ClearSub'),
  s1ClearRateText: $('s1ClearRateText'),
  s1ClearWarn: $('s1ClearWarn'),
  btnEnterStage2: $('btnEnterStage2'),
  txtEnterStage2: $('txtEnterStage2'),

  modalRevive: $('modal-revive'),
  reviveTitle: $('reviveTitle'),
  reviveSub: $('reviveSub'),
  btnDoRevive: $('btnDoRevive'),
  txtBtnRevive: $('txtBtnRevive'),
  btnGiveUp: $('btnGiveUp'),

  modalResult: $('modal-result'),
  resFactionIcon: $('resFactionIcon'),
  resTitle: $('resTitle'),
  resSub: $('resSub'),
  tragedyBox: $('tragedyBox'),
  tragedyDiag: $('tragedyDiag'),
  tragedyTray: $('tragedyTray'),
  resStatTime: $('resStatTime'),
  resStatCleared: $('resStatCleared'),
  resStatLeft: $('resStatLeft'),
  resStatProps: $('resStatProps'),
  lblResTime: $('lblResTime'),
  lblResCleared: $('lblResCleared'),
  lblResLeft: $('lblResLeft'),
  lblResProps: $('lblResProps'),
  resRankBar: $('resRankBar'),
  resRankText: $('resRankText'),
  resRankDelta: $('resRankDelta'),
  btnResEditNick: $('btnResEditNick'),
  txtResEditNick: $('txtResEditNick'),
  resClaimRow: $('resClaimRow'),
  resClaimInput: $('resClaimInput'),
  btnResClaim: $('btnResClaim'),
  btnSharePoster: $('btnSharePoster'),
  txtSharePoster: $('txtSharePoster'),
  btnCopyXText: $('btnCopyXText'),
  txtCopyX: $('txtCopyX'),
  btnResRetry: $('btnResRetry'),
  btnResRank: $('btnResRank'),
  txtResRank: $('txtResRank'),
  btnResHome: $('btnResHome'),

  modalRank: $('modal-rank'),
  rankTitle: $('rankTitle'),
  btnCloseRank: $('btnCloseRank'),
  rankSyncPill: $('rankSyncPill'),
  rankTabs: $('rankTabs'),
  tabDaily: $('tabDaily'),
  tabAll: $('tabAll'),
  tabFactions: $('tabFactions'),
  tabLocal: $('tabLocal'),
  rankMeBanner: $('rankMeBanner'),
  rankMeTitle: $('rankMeTitle'),
  rankMeSub: $('rankMeSub'),
  btnRankClaimNick: $('btnRankClaimNick'),
  rankList: $('rankList'),
  rankSyncFoot: $('rankSyncFoot'),
  btnRankEditNick: $('btnRankEditNick'),
  btnRankRefresh: $('btnRankRefresh'),
  btnRankDone: $('btnRankDone'),

  modalNick: $('modal-nick'),
  nickModalTitle: $('nickModalTitle'),
  nickModalSub: $('nickModalSub'),
  btnCloseNick: $('btnCloseNick'),
  modalNickInput: $('modalNickInput'),
  btnCancelNick: $('btnCancelNick'),
  btnSaveNick: $('btnSaveNick'),

  modalRules: $('modal-rules'),
  rulesTitle: $('rulesTitle'),
  btnCloseRules: $('btnCloseRules'),
  rulesList: $('rulesList'),
  btnRulesOk: $('btnRulesOk'),

  modalPoster: $('modal-poster'),
  posterReadyHint: $('posterReadyHint'),
  btnClosePoster: $('btnClosePoster'),
  posterImg: $('posterImg'),
  btnDownloadPoster: $('btnDownloadPoster'),
  txtDownloadPoster: $('txtDownloadPoster'),
};

function t(key) {
  return I18N[appState.lang][key];
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

let toastTimer = null;
function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove('show');
  }, 1900);
}

// ============================================================================
// Lightweight Ambient Pasture Grass (8 crisp tufts for lean mobile paint)
// ============================================================================
function populatePastureGrass() {
  const spots = [
    [9, 19], [85, 16], [13, 38], [89, 36],
    [8, 63], [88, 61], [24, 83], [76, 84],
  ];
  els.grassLayer.innerHTML = spots
    .map(
      ([x, y], i) => `
    <svg class="grass-tuft" style="left:${x}%;top:${y}%;animation-delay:${(i * 0.45).toFixed(2)}s" viewBox="0 0 24 16">
      <path d="M12 15 Q9 7 4 4 M12 15 Q12 6 12 2 M12 15 Q15 7 20 5" fill="none" stroke="#3f731b" stroke-width="2.6" stroke-linecap="round"/>
    </svg>`
    )
    .join('');
}

// ============================================================================
// Localization & Audio UI Sync
// ============================================================================
function syncAudioIcons() {
  const iconHref = sound.muted ? '#ico-sound-off' : '#ico-sound-on';
  els.btnAudioHome.querySelector('use').setAttribute('href', iconHref);
  els.btnAudioGame.querySelector('use').setAttribute('href', iconHref);
}

function applyLanguage() {
  document.documentElement.lang = appState.lang === 'zh' ? 'zh-CN' : 'en';
  els.btnLang.textContent = appState.lang === 'zh' ? 'EN' : '中';

  els.nickInput.placeholder = t('nickPlaceholder');
  els.homeTitle.textContent = t('gameTitle');
  els.homeSub.textContent = t('gameSub');
  els.homeTagline.textContent = t('tagline');
  els.lblClearRate.textContent = t('todayRateLabel');
  els.lblTotalCleared.textContent = t('todayClearedLabel');
  els.lblMyClears.textContent = t('myStreakLabel');
  els.lblSelectFaction.textContent = t('selectFaction');
  els.txtStartDaily.textContent = t('startDaily');
  els.txtStartEndless.textContent = t('startEndless');
  els.txtBtnRank.textContent = t('btnRank');
  els.txtBtnRules.textContent = t('btnRules');

  els.txtPropOut.textContent = t('propOut');
  els.txtPropUndo.textContent = t('propUndo');
  els.txtPropShuffle.textContent = t('propShuffle');
  els.dangerBanner.textContent = t('dangerWarn');

  els.s1ClearTitle.textContent = t('stage1ClearTitle');
  els.s1ClearSub.textContent = t('stage1ClearSub');
  els.s1ClearWarn.textContent = t('stage1ClearWarn');
  els.txtEnterStage2.textContent = t('enterStage2');

  els.reviveTitle.textContent = t('reviveTitle');
  els.reviveSub.textContent = t('reviveSub');
  els.txtBtnRevive.textContent = t('btnRevive');
  els.btnGiveUp.textContent = t('btnGiveUp');

  els.lblResTime.textContent = t('statTime');
  els.lblResCleared.textContent = t('statCleared');
  els.lblResLeft.textContent = t('statLeft');
  els.lblResProps.textContent = t('statProps');
  els.resClaimInput.placeholder = t('claimPlaceholder');
  els.btnResClaim.textContent = t('btnClaimSubmit');
  els.txtResEditNick.textContent = appState.lang === 'zh' ? '改名' : 'Edit';
  els.txtSharePoster.textContent = t('btnSharePoster');
  els.txtCopyX.textContent = t('btnCopyX');
  els.txtResRank.textContent = t('btnResRank');
  els.btnResHome.textContent = t('btnHome');
  if (appState.lastResultPayload) {
    els.btnResRetry.textContent = appState.lastResultPayload.won ? t('btnRetryWin') : t('btnRetryLose');
  }

  els.tabDaily.textContent = t('rankTabDaily');
  els.tabAll.textContent = t('rankTabAll');
  els.tabFactions.textContent = t('rankTabFactions');
  els.tabLocal.textContent = t('rankTabLocal');
  els.btnRankClaimNick.textContent = t('btnRankClaim');
  els.btnRankEditNick.textContent = t('btnEditNick');
  els.btnRankRefresh.textContent = t('btnRankRefresh');
  els.btnRankDone.textContent = t('btnRankClose');

  els.nickModalTitle.textContent = t('nickModalTitle');
  els.nickModalSub.textContent = t('nickModalSub');
  els.modalNickInput.placeholder = t('claimPlaceholder');
  els.btnCancelNick.textContent = t('nickModalCancel');
  els.btnSaveNick.textContent = t('nickModalSave');

  els.rulesTitle.textContent = t('rulesTitle');
  els.rulesList.innerHTML = t('rulesItems')
    .map((line) => `<li>${line}</li>`)
    .join('');
  els.btnRulesOk.textContent = t('rulesClose');

  els.posterReadyHint.textContent = t('posterReady');
  els.txtDownloadPoster.textContent = t('btnDownloadPoster');

  renderHomeSummary();
  if (game.active) {
    updateGameHud();
    updateDeckCountersUI();
  }
  if (!els.modalRank.hidden) renderRankList();
}

// ============================================================================
// Home Screen, Faction Selector & Live Synced Leaderboard UI
// ============================================================================
function renderFactionGrid() {
  const summary = appState.summaryData || lb.getSummaryView(profile);
  const countsMap = {};
  for (const f of summary.factions) countsMap[f.id] = f.count;

  els.factionGrid.innerHTML = FACTIONS.map((f) => {
    const selected = f.id === profile.factionId;
    const count = countsMap[f.id];
    const scoreStr = count !== undefined ? `${count.toLocaleString()}` : '---';
    const label = appState.lang === 'zh' ? f.nameZh : f.nameEn;
    return `
      <button class="faction-chip ${selected ? 'selected' : ''}" type="button" data-faction="${f.id}" role="radio" aria-checked="${selected}" aria-label="${label}" title="${label}">
        <span class="faction-chip-icon">${renderLogoHtml(f.id)}</span>
        <span class="faction-chip-score">${scoreStr}</span>
      </button>
    `;
  }).join('');

  els.factionGrid.querySelectorAll('.faction-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      profile.factionId = btn.dataset.faction;
      saveProfile(profile);
      sound.playPick();
      renderFactionGrid();
    });
  });
}

function renderHomeSummary() {
  const summary = lb.getSummaryView(profile);
  appState.summaryData = summary;
  els.homeDatePill.textContent = summary.dateKey;
  els.statClearRate.textContent = `${summary.clearRate.toFixed(2)}%`;
  els.statTotalCleared.textContent = summary.totalClears.toLocaleString();
  els.statMyClears.textContent = String(profile.myClears || 0);
  els.s1ClearRateText.textContent = `${summary.clearRate.toFixed(2)}%`;
  renderFactionGrid();
}

function updateRankSyncPill(mode) {
  const pill = els.rankSyncPill;
  if (!pill) return;
  if (lb.status === 'live') {
    pill.className = 'sync-pill live';
    pill.textContent = t('rankSyncLive');
  } else if (lb.status === 'retry') {
    pill.className = 'sync-pill retry';
    pill.textContent = `${t('rankSyncRetry')} (${lb.pendingQueue.length})`;
  } else if (mode === 'cached') {
    pill.className = 'sync-pill';
    pill.textContent = t('rankSyncCached');
  } else {
    pill.className = 'sync-pill';
    pill.textContent = t('rankSyncLocal');
  }
}

async function refreshLeaderboardData() {
  renderHomeSummary();
  if (!els.modalRank.hidden) renderRankList();
  await lb.syncAllAndFlush(profile.nickname, profile.factionId);
  renderHomeSummary();
  if (!els.modalRank.hidden) renderRankList();
}

function setActiveRankTab(tab) {
  appState.rankTab = tab;
  els.rankTabs.querySelectorAll('.seg-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.rankTab === tab);
  });
  renderRankList();
}

function formatRunDetailLine(row, model, isZh) {
  const team = isZh ? model.orgZh : model.orgEn;
  if (row.won) {
    const toolLabel = row.propsUsed === 0 && !row.reviveUsed
      ? (isZh ? '0 道具封神' : '0 Tools')
      : (isZh ? `${row.propsUsed} 道具通关` : `${row.propsUsed} tools`);
    return `${team} · ${toolLabel}`;
  }
  return isZh
    ? `${team} · 仅剩 ${row.leftTiles} 张`
    : `${team} · ${row.leftTiles} left`;
}

function renderRankList() {
  const tab = appState.rankTab;
  const view = lb.getBoardView(tab, profile);
  const isZh = appState.lang === 'zh';

  updateRankSyncPill(view.mode);

  // Modal Title
  if (tab === 'daily') els.rankTitle.textContent = t('rankTitleDaily');
  else if (tab === 'all') els.rankTitle.textContent = t('rankTitleAll');
  else if (tab === 'factions') els.rankTitle.textContent = t('rankTitleFactions');
  else els.rankTitle.textContent = t('rankTitleLocal');

  // Pinned Personal Rank Banner (xiangni / swordfront style)
  if (tab === 'factions') {
    const myIdx = view.factions.findIndex((f) => f.id === profile.factionId);
    const mine = view.factions[myIdx] || view.factions[0];
    const teamName = isZh ? mine.orgZh : mine.orgEn;
    els.rankMeTitle.textContent = isZh
      ? `我效忠的战队：${teamName} · 第 ${myIdx + 1} 名`
      : `My AI Team: ${teamName} · Rank #${myIdx + 1}`;
    els.rankMeSub.textContent = isZh
      ? `今日已累计训出 ${mine.count.toLocaleString()} 只算力羊 · 通关第 2 关即可 +1`
      : `${mine.count.toLocaleString()} clears today · Beat Stage 2 to add +1`;
    els.btnRankClaimNick.hidden = Boolean(profile.nickname);
  } else if (tab === 'local') {
    const nickLabel = profile.nickname ? `@${profile.nickname}` : (isZh ? '未设玩家名' : 'Guest');
    els.rankMeTitle.textContent = isZh
      ? `${nickLabel} · 最高 ${Number(profile.bestScore || 0).toLocaleString()} 分`
      : `${nickLabel} · Best ${Number(profile.bestScore || 0).toLocaleString()} pts`;
    els.rankMeSub.textContent = isZh
      ? `累计挑战 ${profile.myAttempts || 0} 局 · 通关 ${profile.myClears || 0} 次${profile.bestTimeSec ? ` · 最快 ${formatTime(profile.bestTimeSec)}` : ''}`
      : `${profile.myAttempts || 0} runs · ${profile.myClears || 0} clears${profile.bestTimeSec ? ` · Best ${formatTime(profile.bestTimeSec)}` : ''}`;
    els.btnRankClaimNick.hidden = Boolean(profile.nickname);
  } else if (view.me && view.me.rank) {
    const dispName = view.me.nickname || profile.nickname || (isZh ? '玩家' : 'Player');
    els.rankMeTitle.textContent = isZh
      ? `我的排位：第 ${view.me.rank} 名 · @${dispName}（${Number(view.me.score).toLocaleString()} 分）`
      : `My Rank: #${view.me.rank} · @${dispName} (${Number(view.me.score).toLocaleString()} pts)`;
    if (view.me.nextTarget) {
      els.rankMeSub.innerHTML = isZh
        ? `距离上一名「@${escapeHtml(view.me.nextTarget.name)}」仅差 <strong>${Number(view.me.nextTarget.gap).toLocaleString()} 分</strong>，再冲一局即可反超！`
        : `Only <strong>${Number(view.me.nextTarget.gap).toLocaleString()} pts</strong> behind @${escapeHtml(view.me.nextTarget.name)}!`;
    } else {
      els.rankMeSub.innerHTML = isZh
        ? '当前高居 <strong>榜首第一</strong>！稳住你的算力王座！'
        : 'Currently holding <strong>#1 on the board</strong>!';
    }
    els.btnRankClaimNick.hidden = true;
  } else if (view.me && !view.me.claimed && view.me.score > 0) {
    els.rankMeTitle.textContent = isZh
      ? `已核验最高成绩：${Number(view.me.score).toLocaleString()} 分（尚未公开）`
      : `Verified Best: ${Number(view.me.score).toLocaleString()} pts (Unclaimed)`;
    els.rankMeSub.textContent = isZh
      ? '先打后取名：填写玩家名字后立即公开排位，不丢任何历史纪录！'
      : 'Enter your player name to publish your verified score immediately!';
    els.btnRankClaimNick.hidden = false;
  } else {
    els.rankMeTitle.textContent = profile.nickname
      ? (isZh ? `@${profile.nickname} · 今日暂未上榜` : `@${profile.nickname} · Not ranked yet`)
      : (isZh ? '尚未录入玩家名字 · 游客模式' : 'Guest Mode · No Name Set');
    els.rankMeSub.textContent = isZh
      ? '完成一局第 2 关即可核验计入全服前 50 强排行榜！'
      : 'Play a Stage 2 run to claim your spot in the Top 50!';
    els.btnRankClaimNick.hidden = Boolean(profile.nickname);
  }

  // Render list rows
  if (tab === 'factions') {
    const maxCount = Math.max(1, ...view.factions.map((f) => f.count));
    els.rankList.innerHTML = view.factions
      .map((f, i) => {
        const pct = Math.max(12, Math.round((f.count / maxCount) * 100));
        const isMine = f.id === profile.factionId;
        const topCls = i === 0 ? 'top1' : i === 1 ? 'top2' : i === 2 ? 'top3' : '';
        const name = isZh ? f.orgZh : f.orgEn;
        return `
          <div class="rank-row ${isMine ? 'mine' : ''}">
            <div class="rank-pos ${topCls}">${i + 1}</div>
            <div class="rank-logo">${renderLogoHtml(f.id)}</div>
            <div class="rank-info">
              <div class="rank-name-line">
                <span class="rank-name">${name}</span>
                ${isMine ? `<span class="rank-me-chip">${isZh ? '我' : 'ME'}</span>` : ''}
              </div>
              <div class="rank-bar-track">
                <div class="rank-bar-fill" style="width:${pct}%;background:${f.color}"></div>
              </div>
            </div>
            <div class="rank-score">${f.count.toLocaleString()}</div>
          </div>
        `;
      })
      .join('');
  } else if (!view.rows.length) {
    els.rankList.innerHTML = `<div class="rank-empty">${
      isZh ? '暂无记录，快打一局第 2 关抢占榜首！' : 'No runs yet — enter Stage 2 to claim #1!'
    }</div>`;
  } else {
    els.rankList.innerHTML = view.rows
      .map((row, idx) => {
        const rank = row.rank || idx + 1;
        const model = MODEL_BY_ID[row.factionId] || MODEL_BY_ID.gemini;
        const topCls = rank === 1 ? 'top1' : rank === 2 ? 'top2' : rank === 3 ? 'top3' : '';
        const detailStr = formatRunDetailLine(row, model, isZh);
        const primaryMetric = row.won
          ? formatTime(row.timeSec)
          : `${row.clearedTiles}/${STAGE2_TOTAL_TILES}`;
        const subMetric = `${Number(row.score || 0).toLocaleString()} ${isZh ? '分' : 'pts'}`;
        return `
          <div class="rank-row ${row.isMe ? 'mine' : ''}">
            <div class="rank-pos ${topCls}">${rank}</div>
            <div class="rank-logo">${renderLogoHtml(model.id)}</div>
            <div class="rank-info">
              <div class="rank-name-line">
                <span class="rank-name">@${escapeHtml(row.name || '玩家')}</span>
                ${row.isMe ? `<span class="rank-me-chip">${isZh ? '我' : 'ME'}</span>` : ''}
              </div>
              <div class="rank-sub">${escapeHtml(detailStr)}${row.dateKey ? ` · ${row.dateKey}` : ''}</div>
            </div>
            <div class="rank-right-col">
              <div class="rank-score ${row.won ? 'clear-tag' : ''}">${primaryMetric}</div>
              <div class="rank-score-sub">${subMetric}</div>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Sync status footer
  const pendingNote = lb.pendingQueue.length > 0
    ? (isZh ? ` · 待补传 ${lb.pendingQueue.length} 局` : ` · ${lb.pendingQueue.length} pending`)
    : '';
  if (view.mode === 'live' && view.serverTime) {
    els.rankSyncFoot.textContent = isZh
      ? `实时全服同步 · 更新至 ${formatSyncClock(view.serverTime)} · 每日 00:00 重置今日榜${pendingNote}`
      : `Live Global Sync · Updated ${formatSyncClock(view.serverTime)} · Resets 00:00 UTC+8${pendingNote}`;
  } else if (view.mode === 'cached' && view.serverTime) {
    els.rankSyncFoot.textContent = isZh
      ? `离线缓存快照（${formatSyncClock(view.serverTime)}）· 联网后自动补传核验${pendingNote}`
      : `Cached snapshot (${formatSyncClock(view.serverTime)}) · Auto-syncs when online${pendingNote}`;
  } else {
    els.rankSyncFoot.textContent = isZh
      ? `同分并列 · 每日 00:00 (北京时间) 重置 · 绑定 Cloudflare Pages + D1 自动激活全服实时同步${pendingNote}`
      : `Tied ranks · Daily reset 00:00 UTC+8 · Deploy on Cloudflare Pages + D1 for live global sync${pendingNote}`;
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

// ============================================================================
// Screen Switching & Zero-Reflow Cached Board/Slot Layout
// ============================================================================
function clearTransientFx() {
  game.inFlightIds.clear();
  els.flightLayer.innerHTML = '';
  els.fxLayer.innerHTML = '';
}

function switchScreen(name) {
  appState.screen = name;
  els.screenHome.classList.toggle('active', name === 'home');
  els.screenGame.classList.toggle('active', name === 'game');
  if (name === 'game') {
    requestAnimationFrame(() => {
      layoutBoard();
      renderTrayTiles();
    });
  } else {
    game.runEpoch++;
    clearTransientFx();
    stopTimer();
    sound.setTension(false);
    refreshLeaderboardData();
  }
}

function cacheTraySlotGeometry() {
  const slotEls = els.traySlots.querySelectorAll('.tray-slot');
  const parentRect = els.trayTiles.getBoundingClientRect();
  if (!parentRect.width) return;
  game.cachedSlots = Array.from(slotEls).map((el) => {
    const r = el.getBoundingClientRect();
    return {
      left: r.left - parentRect.left,
      width: r.width,
      height: r.height,
      absLeft: r.left,
      absTop: r.top,
    };
  });
}

function getSlotGeometry(slotIdx) {
  if (!game.cachedSlots.length) cacheTraySlotGeometry();
  const idx = Math.min(slotIdx, Math.max(0, game.cachedSlots.length - 1));
  return game.cachedSlots[idx] || { left: 0, width: 44, height: 50, absLeft: 0, absTop: 0 };
}

function layoutBoard() {
  const wrapRect = els.boardWrap.getBoundingClientRect();
  if (!wrapRect.width || !wrapRect.height) return;

  const effectiveH = BOARD_H + 0.45;
  const unitPx = Math.min((wrapRect.width - 4) / BOARD_W, (wrapRect.height - 8) / effectiveH);
  game.unitPx = unitPx;
  game.tileW = Math.floor(unitPx * TILE_UNIT);
  game.tileH = Math.floor(game.tileW * 1.12);

  const boardPxW = Math.round(BOARD_W * unitPx);
  const boardPxH = Math.round(effectiveH * unitPx);
  els.board.style.width = `${boardPxW}px`;
  els.board.style.height = `${boardPxH}px`;

  // Anchor blind-deck counters right underneath left & right stacks
  const boardTopInWrap = (wrapRect.height - boardPxH) / 2;
  const deckBottomPx = Math.round(boardTopInWrap + 11.75 * unitPx + game.tileH + 8);
  const clampedTop = `${Math.min(wrapRect.height - 22, deckBottomPx)}px`;
  els.deckCounterLeft.style.top = clampedTop;
  els.deckCounterRight.style.top = clampedTop;

  // Update existing board tile elements directly via O(1) tile.el handle
  for (let i = 0; i < game.tiles.length; i++) {
    const tile = game.tiles[i];
    if (tile.state === 'board' && tile.el) {
      tile.el.style.width = `${game.tileW}px`;
      tile.el.style.height = `${game.tileH}px`;
      tile.el.style.left = `${Math.round(tile.x * game.unitPx)}px`;
      tile.el.style.top = `${Math.round(tile.y * game.unitPx)}px`;
    }
  }

  cacheTraySlotGeometry();
  if (game.active) renderTrayTiles();
}

// ============================================================================
// Game Lifecycle & Precomputed Static Overlap DAG (O(deg) Unlocks!)
// ============================================================================
function startTimer() {
  stopTimer();
  game.startTimeMs = Date.now();
  game.elapsedSec = 0;
  els.timerText.textContent = '00:00';
  game.timerInterval = setInterval(() => {
    if (!game.active || game.locked) return;
    game.elapsedSec = (Date.now() - game.startTimeMs) / 1000;
    els.timerText.textContent = formatTime(game.elapsedSec);
  }, 500);
}

function stopTimer() {
  if (game.timerInterval) {
    clearInterval(game.timerInterval);
    game.timerInterval = null;
  }
}

function startRun({ isDaily = true, skipStage1 = false }) {
  sound.ensureContext();
  sound.startBgm();
  closeAllModals();

  game.isDaily = isDaily;
  game.seedCode = isDaily ? getBeijingDateKey() : `RND-${Date.now().toString(36).toUpperCase().slice(-5)}`;

  switchScreen('game');

  if (skipStage1 || !isDaily) {
    loadStage(2);
  } else {
    loadStage(1);
  }
}

function buildStaticOverlapGraph(tiles) {
  const n = tiles.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = tiles[i];
      const b = tiles[j];
      if (tilesOverlap(a, b)) {
        if (b.z > a.z) {
          b.blocking.push(a);
          a.blockedByCount++;
        } else {
          a.blocking.push(b);
          b.blockedByCount++;
        }
      }
    }
  }
  for (let i = 0; i < n; i++) {
    tiles[i].blocked = tiles[i].blockedByCount > 0;
  }
}

function loadStage(stageNum) {
  // Increment epoch & clear all transient DOM/timers so zero memory ever accumulates
  game.runEpoch++;
  clearTransientFx();
  game.trayElMap.clear();
  els.trayTiles.innerHTML = '';

  // Detach old tile DOM references cleanly for GC
  for (let i = 0; i < game.tiles.length; i++) {
    game.tiles[i].el = null;
  }

  const levelData =
    stageNum === 1
      ? generateStage1(game.seedCode)
      : generateStage2(game.seedCode, game.isDaily);

  game.active = true;
  game.locked = false;
  game.stage = stageNum;
  game.patternNameZh = levelData.patternNameZh;
  game.patternNameEn = levelData.patternNameEn;
  game.tiles = levelData.tiles.map((item) => ({
    ...item,
    blocked: false,
    blockedByCount: 0,
    blocking: [],
    pendingClear: false,
    dockBay: -1,
    el: null,
  }));
  game.tray = [];
  game.dockBays = [[], [], []];
  game.history = [];
  game.tools = stageNum === 1 ? { out: 0, undo: 0, shuffle: 0 } : { out: 1, undo: 1, shuffle: 1 };
  game.propsUsed = 0;
  game.reviveUsed = false;
  game.combo = 0;
  game.lastMatchTimeMs = 0;
  game.remainingCount = game.tiles.length;

  game.leftDeckCount = 0;
  game.rightDeckCount = 0;
  for (let i = 0; i < game.tiles.length; i++) {
    if (game.tiles[i].zone === 'blind-left') game.leftDeckCount++;
    else if (game.tiles[i].zone === 'blind-right') game.rightDeckCount++;
  }

  buildStaticOverlapGraph(game.tiles);
  sound.setTension(false);

  if (stageNum === 2) {
    lb.startRunSession(game.isDaily);
  }

  requestAnimationFrame(() => {
    layoutBoard();
    renderBoardTiles(true);
    renderDockTiles();
    renderTrayTiles();
    updateDeckCountersUI();
    updateGameHud();
    updateToolsUI();
    updateDangerUI();
    startTimer();
  });
}

// ============================================================================
// Incremental O(deg) Overlap Updates & Pure-Logo Rendering
// ============================================================================
function onBoardTileRemoved(tile) {
  if (tile.el) {
    tile.el.remove();
    tile.el = null;
  }
  if (tile.zone === 'blind-left') game.leftDeckCount--;
  else if (tile.zone === 'blind-right') game.rightDeckCount--;

  // Unlock only the 1..4 tiles directly underneath (O(deg), zero N^2 loop!)
  for (let i = 0; i < tile.blocking.length; i++) {
    const below = tile.blocking[i];
    if (below.state !== 'board') continue;
    below.blockedByCount = Math.max(0, below.blockedByCount - 1);
    if (below.blockedByCount === 0 && below.blocked) {
      below.blocked = false;
      if (below.el) below.el.classList.remove('blocked');
    }
  }
  updateDeckCountersUI();
}

function onBoardTileRestored(tile) {
  if (tile.zone === 'blind-left') game.leftDeckCount++;
  else if (tile.zone === 'blind-right') game.rightDeckCount++;

  // Recompute this tile's own blockedByCount against current board tiles above it
  tile.blockedByCount = 0;
  for (let i = 0; i < game.tiles.length; i++) {
    const other = game.tiles[i];
    if (other.state === 'board' && other.z > tile.z && tilesOverlap(tile, other)) {
      tile.blockedByCount++;
    }
  }
  tile.blocked = tile.blockedByCount > 0;

  // Re-block tiles directly below it
  for (let i = 0; i < tile.blocking.length; i++) {
    const below = tile.blocking[i];
    if (below.state !== 'board') continue;
    below.blockedByCount++;
    if (!below.blocked) {
      below.blocked = true;
      if (below.el) below.el.classList.add('blocked');
    }
  }

  // Re-attach single tile DOM node cleanly without re-rendering whole board!
  const btn = createBoardTileElement(tile, false, 0);
  els.board.appendChild(btn);
  updateDeckCountersUI();
}

function updateDeckCountersUI() {
  const deckPrefix = appState.lang === 'zh' ? '盲盒' : 'Deck';
  if (game.leftDeckCount > 0) {
    els.deckCounterLeft.textContent = `${deckPrefix} ×${game.leftDeckCount}`;
    els.deckCounterLeft.classList.add('visible');
  } else {
    els.deckCounterLeft.classList.remove('visible');
  }
  if (game.rightDeckCount > 0) {
    els.deckCounterRight.textContent = `${deckPrefix} ×${game.rightDeckCount}`;
    els.deckCounterRight.classList.add('visible');
  } else {
    els.deckCounterRight.classList.remove('visible');
  }
}

function buildTileInnerHtml(modelId) {
  return renderLogoHtml(modelId, 'tile-logo');
}

function createBoardTileElement(tile, animatePop, animIdx) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `tile${tile.blocked ? ' blocked' : ''}${animatePop ? ' pop-in' : ''}`;
  btn.dataset.id = String(tile.id);
  btn.style.width = `${game.tileW}px`;
  btn.style.height = `${game.tileH}px`;
  btn.style.left = `${Math.round(tile.x * game.unitPx)}px`;
  btn.style.top = `${Math.round(tile.y * game.unitPx)}px`;
  btn.style.zIndex = String(tile.z);
  if (animatePop) {
    btn.style.animationDelay = `${Math.min(animIdx * 2, 160)}ms`;
  }
  btn.innerHTML = buildTileInnerHtml(tile.modelId);
  btn.addEventListener('click', () => handleTileTap(tile, btn));
  tile.el = btn;
  return btn;
}

function renderBoardTiles(animatePop = false) {
  const boardTiles = game.tiles
    .filter((x) => x.state === 'board')
    .sort((a, b) => a.z - b.z);

  els.board.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (let i = 0; i < boardTiles.length; i++) {
    frag.appendChild(createBoardTileElement(boardTiles[i], animatePop, i));
  }
  els.board.appendChild(frag);
}

function renderDockTiles() {
  const bayEls = els.dockSlots.querySelectorAll('.dock-bay');
  bayEls.forEach((bayEl, bayIdx) => {
    const stack = game.dockBays[bayIdx];
    bayEl.classList.toggle('has-tiles', stack.length > 0);
    bayEl.innerHTML = '';

    stack.forEach((tile, depth) => {
      const isTop = depth === stack.length - 1;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tile${isTop ? '' : ' blocked'}`;
      btn.dataset.id = String(tile.id);
      btn.style.top = `${-depth * 4}px`;
      btn.style.zIndex = String(10 + depth);
      btn.innerHTML = buildTileInnerHtml(tile.modelId);
      if (isTop) {
        btn.addEventListener('click', () => handleTileTap(tile, btn));
      }
      bayEl.appendChild(btn);
    });
  });
}

function renderTrayTiles() {
  const keepIds = new Set();
  for (let i = 0; i < game.tray.length; i++) keepIds.add(game.tray[i].id);

  for (const [id, el] of game.trayElMap.entries()) {
    if (!keepIds.has(id)) {
      el.remove();
      game.trayElMap.delete(id);
    }
  }

  // Position non-matching tiles cleanly without overlapping full-size tiles waiting to pop
  let slotCursor = 0;
  for (let idx = 0; idx < game.tray.length; idx++) {
    const tile = game.tray[idx];
    let el = game.trayElMap.get(tile.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'tray-tile';
      el.dataset.id = String(tile.id);
      el.innerHTML = buildTileInnerHtml(tile.modelId);
      els.trayTiles.appendChild(el);
      game.trayElMap.set(tile.id, el);
    }

    if (!el.classList.contains('matching')) {
      const geom = getSlotGeometry(Math.min(slotCursor++, 6));
      el.style.width = `${geom.width}px`;
      el.style.height = `${geom.height}px`;
      el.style.setProperty('--tx', `${geom.left}px`);
      el.style.transform = `translate3d(${geom.left}px, 0, 0)`;
    }
    el.style.opacity = game.inFlightIds.has(tile.id) ? '0' : '1';
  }
}

function getEffectiveTrayCount() {
  let c = 0;
  for (let i = 0; i < game.tray.length; i++) {
    if (!game.tray[i].pendingClear) c++;
  }
  return c;
}

function updateGameHud() {
  if (game.stage === 1) {
    els.stageBadge.textContent = t('stage1Badge');
    els.stageBadge.classList.remove('hell');
  } else if (game.isDaily) {
    els.stageBadge.textContent = t('stage2Badge');
    els.stageBadge.classList.add('hell');
  } else {
    els.stageBadge.textContent = t('endlessBadge');
    els.stageBadge.classList.add('hell');
  }

  const left = Math.max(0, game.remainingCount);
  els.remainingText.textContent =
    appState.lang === 'zh'
      ? `${t('remaining')} ${left} ${t('tilesUnit')}`
      : `${t('remaining')} ${left}`;
}

function updateToolsUI() {
  const effectiveTray = getEffectiveTrayCount();
  const hasUndoTarget = game.history.some(
    (h) => game.tray.some((tr) => tr.id === h.tile.id && !tr.pendingClear)
  );
  const boardHasTiles = game.tiles.some((x) => x.state === 'board');

  els.countOut.textContent = String(game.tools.out);
  els.countUndo.textContent = String(game.tools.undo);
  els.countShuffle.textContent = String(game.tools.shuffle);

  els.btnToolOut.disabled = game.stage === 1 || game.tools.out <= 0 || effectiveTray === 0 || game.locked;
  els.btnToolUndo.disabled = game.stage === 1 || game.tools.undo <= 0 || !hasUndoTarget || game.locked;
  els.btnToolShuffle.disabled = game.stage === 1 || game.tools.shuffle <= 0 || !boardHasTiles || game.locked;
}

function updateDangerUI() {
  const cnt = getEffectiveTrayCount();
  els.trayFrame.classList.toggle('warn', cnt === 5);
  els.trayFrame.classList.toggle('critical', cnt >= 6);
  els.dangerBanner.classList.toggle('show', cnt >= 6 && game.active && !game.locked);
  sound.setTension(cnt >= 5 && game.stage === 2);
}

// ============================================================================
// GPU Parabolic Flight & Bounded Particle Juice (iOS WKWebView Bulletproof!)
// ============================================================================
function launchFlightClone(modelId, fromRect, toRect, durationMs = 165, onDone) {
  const epoch = game.runEpoch;
  let settled = false;
  let fallbackTimer = null;

  const clone = document.createElement('div');
  clone.className = 'flight-tile';
  clone.style.left = `${fromRect.left}px`;
  clone.style.top = `${fromRect.top}px`;
  clone.style.width = `${fromRect.width}px`;
  clone.style.height = `${fromRect.height}px`;
  clone.innerHTML = buildTileInnerHtml(modelId);
  els.flightLayer.appendChild(clone);

  const finish = () => {
    if (settled) return;
    settled = true;
    if (fallbackTimer) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    clone.remove();
    if (epoch === game.runEpoch && onDone) onDone();
  };

  // Hard timer guard: NEVER rely solely on Web Animations onfinish on iOS WKWebView
  fallbackTimer = setTimeout(finish, durationMs + 45);

  try {
    const dx = toRect.left - fromRect.left;
    const dy = toRect.top - fromRect.top;
    const scaleX = toRect.width / Math.max(1, fromRect.width);
    const scaleY = toRect.height / Math.max(1, fromRect.height);

    const anim = clone.animate(
      [
        { transform: 'translate3d(0px, 0px, 0) scale(1)', offset: 0 },
        { transform: `translate3d(${dx * 0.5}px, ${dy * 0.42 - 20}px, 0) scale(1.05)`, offset: 0.45 },
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})`, offset: 1 },
      ],
      {
        duration: durationMs,
        easing: 'cubic-bezier(0.22, 0.9, 0.28, 1.04)',
        fill: 'forwards',
      }
    );
    anim.onfinish = finish;
    // If iOS WKWebView cancels the animation mid-flight, finish() MUST still settle
    // (runEpoch guard safely suppresses callbacks on stage restart/home switch!)
    anim.oncancel = finish;
  } catch {
    finish();
  }
}

function spawnMatchParticles(cx, cy, color) {
  const frag = document.createDocumentFragment();
  const dots = [];
  for (let i = 0; i < 7; i++) {
    const dot = document.createElement('div');
    dot.className = 'spark-dot';
    const angle = (Math.PI * 2 * i) / 7 + (Math.random() - 0.5) * 0.35;
    const dist = 26 + Math.random() * 34;
    dot.style.left = `${cx - 4}px`;
    dot.style.top = `${cy - 4}px`;
    dot.style.background = i % 2 === 0 ? color : '#fde047';
    dot.style.setProperty('--dx', `${Math.round(Math.cos(angle) * dist)}px`);
    dot.style.setProperty('--dy', `${Math.round(Math.sin(angle) * dist)}px`);
    frag.appendChild(dot);
    dots.push(dot);
  }
  els.flightLayer.appendChild(frag);
  setTimeout(() => {
    for (let i = 0; i < dots.length; i++) dots[i].remove();
  }, 460);
}

function spawnAiQuip(modelId, combo) {
  const model = MODEL_BY_ID[modelId];
  if (!model) return;
  const list = appState.lang === 'zh' ? model.quipsZh : model.quipsEn;
  const text = list[Math.floor(Math.random() * list.length)];

  while (els.fxLayer.childElementCount >= 4) {
    els.fxLayer.firstElementChild.remove();
  }

  const el = document.createElement('div');
  el.className = 'quip-float';
  el.style.color = model.color;
  el.textContent = text;
  els.fxLayer.appendChild(el);
  setTimeout(() => el.remove(), 1150);

  if (combo >= 2) {
    const badge = document.createElement('div');
    badge.className = 'combo-badge';
    badge.textContent = appState.lang === 'zh' ? `×${combo} 算力连击!` : `×${combo} COMBO!`;
    els.fxLayer.appendChild(badge);
    setTimeout(() => badge.remove(), 900);
  }
}

// ============================================================================
// Core Tile Tap & Match-3 Resolution (Zero-Reflow, Epoch-Safe, iOS-Proof)
// ============================================================================
function handleTileTap(tile, sourceEl) {
  if (!game.active || game.locked) return;
  if (tile.state === 'board' && tile.blocked) return;
  if (tile.state !== 'board' && tile.state !== 'dock') return;
  if (getEffectiveTrayCount() >= 7) return;

  sound.ensureContext();
  sound.playPick();

  const fromRect = sourceEl.getBoundingClientRect();
  const originState = tile.state;
  const originDockBay = tile.dockBay;

  if (originState === 'dock') {
    const bay = game.dockBays[originDockBay];
    const idx = bay.indexOf(tile);
    if (idx !== -1) bay.splice(idx, 1);
    tile.dockBay = -1;
  }

  tile.state = 'tray';
  tile.blocked = false;
  game.history.push({ tile, from: originState, dockBay: originDockBay });

  // Group next to matching modelId inside the 7-slot tray
  let insertIdx = game.tray.length;
  for (let i = game.tray.length - 1; i >= 0; i--) {
    if (game.tray[i].modelId === tile.modelId && !game.tray[i].pendingClear) {
      insertIdx = i + 1;
      break;
    }
  }
  game.tray.splice(insertIdx, 0, tile);

  // Check if this completes a 3-match immediately
  const matchingGroup = [];
  for (let i = 0; i < game.tray.length; i++) {
    const x = game.tray[i];
    if (x.modelId === tile.modelId && !x.pendingClear) matchingGroup.push(x);
  }
  const willClear = matchingGroup.length === 3;
  if (willClear) {
    for (let i = 0; i < matchingGroup.length; i++) {
      matchingGroup[i].pendingClear = true;
    }
    game.remainingCount -= 3;
  }

  // O(deg) incremental board update or dock redraw
  if (originState === 'board') {
    onBoardTileRemoved(tile);
  } else {
    renderDockTiles();
  }

  // Compute exact slot index for destination flight target
  game.inFlightIds.add(tile.id);
  renderTrayTiles();
  const destSlotIdx = Math.min(insertIdx, 6);
  const destGeom = getSlotGeometry(destSlotIdx);
  const destRect = {
    left: destGeom.absLeft,
    top: destGeom.absTop,
    width: destGeom.width,
    height: destGeom.height,
  };

  updateGameHud();
  updateToolsUI();
  updateDangerUI();

  const effectiveAfter = getEffectiveTrayCount();
  if (!willClear && effectiveAfter === 6) {
    sound.playDanger();
  }

  const causedOverflow = !willClear && effectiveAfter >= 7;
  if (causedOverflow) {
    game.locked = true;
    updateToolsUI();
  }

  launchFlightClone(tile.modelId, fromRect, destRect, 165, () => {
    game.inFlightIds.delete(tile.id);
    const trayNode = game.trayElMap.get(tile.id);
    if (trayNode) trayNode.style.opacity = '1';

    if (willClear) {
      resolveTripleMatch(matchingGroup, tile.modelId, destGeom);
    } else if (causedOverflow) {
      handleTrayOverflow();
    }
  });
}

function sweepAnyMissedTriples() {
  // Defense-in-depth: guarantee 3 identical non-pending tiles can NEVER sit unmatched in tray
  const byModel = new Map();
  for (let i = 0; i < game.tray.length; i++) {
    const item = game.tray[i];
    if (item.pendingClear) continue;
    let arr = byModel.get(item.modelId);
    if (!arr) {
      arr = [];
      byModel.set(item.modelId, arr);
    }
    arr.push(item);
  }
  for (const [mid, arr] of byModel.entries()) {
    if (arr.length >= 3) {
      const triple = arr.slice(0, 3);
      triple.forEach((m) => {
        m.pendingClear = true;
        game.inFlightIds.delete(m.id);
      });
      game.remainingCount -= 3;
      resolveTripleMatch(triple, mid, getSlotGeometry(0));
    }
  }
}

function resolveTripleMatch(group, modelId, destGeom) {
  const epoch = game.runEpoch;
  const now = Date.now();
  game.combo = now - game.lastMatchTimeMs < 2400 ? game.combo + 1 : 1;
  game.lastMatchTimeMs = now;

  sound.playMatch(game.combo);

  const model = MODEL_BY_ID[modelId] || AI_MODELS[0];
  spawnMatchParticles(
    destGeom.absLeft + destGeom.width * 0.5,
    destGeom.absTop + destGeom.height * 0.5,
    model.color
  );
  spawnAiQuip(modelId, game.combo);

  for (let i = 0; i < group.length; i++) {
    game.inFlightIds.delete(group[i].id);
    const el = game.trayElMap.get(group[i].id);
    if (el) {
      el.style.opacity = '1';
      el.classList.add('matching');
    }
  }

  setTimeout(() => {
    if (epoch !== game.runEpoch) return;
    const groupIds = new Set(group.map((m) => m.id));
    for (let i = 0; i < group.length; i++) {
      group[i].state = 'cleared';
      group[i].pendingClear = false;
    }
    game.tray = game.tray.filter((x) => !groupIds.has(x.id));
    renderTrayTiles();
    updateGameHud();
    updateToolsUI();
    updateDangerUI();

    sweepAnyMissedTriples();

    if (game.stage === 2) {
      const leftNow = Math.max(0, game.remainingCount);
      lb.recordCheckpoint(game.tiles.length - leftNow, leftNow);
    }

    if (game.remainingCount <= 0 && game.active) {
      handleStageClear();
    }
  }, 215);
}

// ============================================================================
// Power-Up Tools (Offload 3 / Rollback / Zero-Churn In-Place Shuffle)
// ============================================================================
function useToolOut(isRevive = false) {
  const activeTray = game.tray.filter((x) => !x.pendingClear);
  if (activeTray.length === 0) {
    showToast(t('toastNoOut'));
    return;
  }
  if (!isRevive) {
    if (game.tools.out <= 0) {
      showToast(t('toastOutUsed'));
      return;
    }
    game.tools.out--;
    game.propsUsed++;
  }

  const epoch = game.runEpoch;
  sound.playTool();
  const toMove = activeTray.slice(0, 3);
  const moveIds = new Set(toMove.map((x) => x.id));

  const startRects = toMove.map((tile) => {
    game.inFlightIds.delete(tile.id);
    const el = game.trayElMap.get(tile.id);
    return el ? el.getBoundingClientRect() : null;
  });

  game.tray = game.tray.filter((x) => !moveIds.has(x.id));
  const bayEls = els.dockSlots.querySelectorAll('.dock-bay');

  toMove.forEach((tile, idx) => {
    tile.state = 'dock';
    tile.dockBay = idx;
    game.dockBays[idx].push(tile);
    const fromRect = startRects[idx];
    const toRect = bayEls[idx].getBoundingClientRect();
    if (fromRect) {
      launchFlightClone(tile.modelId, fromRect, toRect, 185);
    }
  });

  setTimeout(() => {
    if (epoch === game.runEpoch) renderDockTiles();
  }, 160);

  renderTrayTiles();
  updateToolsUI();
  updateDangerUI();
  showToast(isRevive ? t('toastRevived') : t('toastOutDone'));
}

function useToolUndo() {
  if (game.tools.undo <= 0) {
    showToast(t('toastUndoUsed'));
    return;
  }
  let targetIdx = -1;
  for (let i = game.history.length - 1; i >= 0; i--) {
    const entry = game.history[i];
    if (game.tray.some((tr) => tr.id === entry.tile.id && !tr.pendingClear)) {
      targetIdx = i;
      break;
    }
  }
  if (targetIdx === -1) {
    showToast(t('toastNoUndo'));
    return;
  }

  const entry = game.history.splice(targetIdx, 1)[0];
  const tile = entry.tile;
  game.inFlightIds.delete(tile.id);
  const trayEl = game.trayElMap.get(tile.id);
  const fromRect = trayEl ? trayEl.getBoundingClientRect() : null;

  game.tools.undo--;
  game.propsUsed++;
  sound.playTool();

  game.tray = game.tray.filter((x) => x.id !== tile.id);
  renderTrayTiles();

  if (entry.from === 'dock') {
    tile.state = 'dock';
    tile.dockBay = entry.dockBay;
    game.dockBays[entry.dockBay].push(tile);
    const bayEl = els.dockSlots.querySelectorAll('.dock-bay')[entry.dockBay];
    if (fromRect && bayEl) {
      launchFlightClone(tile.modelId, fromRect, bayEl.getBoundingClientRect(), 175, () => {
        renderDockTiles();
      });
    } else {
      renderDockTiles();
    }
  } else {
    tile.state = 'board';
    const boardRect = els.board.getBoundingClientRect();
    const destRect = {
      left: boardRect.left + Math.round(tile.x * game.unitPx),
      top: boardRect.top + Math.round(tile.y * game.unitPx),
      width: game.tileW,
      height: game.tileH,
    };
    if (fromRect) {
      launchFlightClone(tile.modelId, fromRect, destRect, 175, () => {
        onBoardTileRestored(tile);
      });
    } else {
      onBoardTileRestored(tile);
    }
  }

  updateGameHud();
  updateToolsUI();
  updateDangerUI();
  showToast(t('toastUndoDone'));
}

function useToolShuffle() {
  if (game.tools.shuffle <= 0) {
    showToast(t('toastShuffleUsed'));
    return;
  }
  const boardTiles = game.tiles.filter((x) => x.state === 'board');
  if (boardTiles.length < 2) {
    showToast(t('toastNoShuffle'));
    return;
  }

  game.tools.shuffle--;
  game.propsUsed++;
  sound.playShuffle();

  const ids = boardTiles.map((x) => x.modelId);
  shuffleInPlace(ids, Math.random);

  // Zero DOM teardown: swap img.src directly in place on existing tile.el!
  for (let i = 0; i < boardTiles.length; i++) {
    const tile = boardTiles[i];
    tile.modelId = ids[i];
    if (tile.el) {
      const img = tile.el.querySelector('img');
      const model = MODEL_BY_ID[tile.modelId];
      if (img && model) img.src = model.logoUrl;
      // Only animate exposed top tiles so GPU doesn't spin 140 buried tiles at once!
      if (!tile.blocked) {
        tile.el.classList.add('shuffling');
        const target = tile.el;
        setTimeout(() => target.classList.remove('shuffling'), 360);
      }
    }
  }

  updateToolsUI();
  showToast(t('toastShuffleDone'));
}

// ============================================================================
// Stage Clear, Free H100 Revive, Settlement & Play-First Claim-Later Flow
// ============================================================================
function handleStageClear() {
  game.active = false;
  game.locked = true;
  stopTimer();
  sound.setTension(false);
  sound.playWin();

  if (game.stage === 1) {
    const secStr = game.elapsedSec.toFixed(1);
    els.s1ClearTitle.textContent =
      appState.lang === 'zh'
        ? `预训练完成 · ${secStr}s`
        : `Pre-training Done! (${secStr}s)`;
    openModal(els.modalStage2);
    return;
  }

  const finalSec = Math.max(1, Math.round(game.elapsedSec));
  lb.recordCheckpoint(game.tiles.length, 0);
  showResultModal(true, finalSec);
  submitStage2Outcome({
    won: true,
    timeSec: finalSec,
    clearedTiles: game.tiles.length,
    leftTiles: 0,
  });
}

function handleTrayOverflow() {
  if (game.stage === 2 && !game.reviveUsed) {
    sound.playDanger();
    openModal(els.modalRevive);
    return;
  }
  finalizeDefeat();
}

function doFreeRevive() {
  closeModal(els.modalRevive);
  game.reviveUsed = true;
  game.locked = false;
  useToolOut(true);
}

function finalizeDefeat() {
  closeModal(els.modalRevive);
  game.active = false;
  game.locked = true;
  stopTimer();
  sound.setTension(false);
  sound.playLose();

  const finalSec = Math.max(1, Math.round(game.elapsedSec));
  const leftTiles = Math.max(0, game.remainingCount);
  const clearedTiles = Math.max(0, game.tiles.length - leftTiles);

  if (game.stage === 2) {
    lb.recordCheckpoint(clearedTiles, leftTiles);
  }
  showResultModal(false, finalSec);

  if (game.stage === 2) {
    submitStage2Outcome({
      won: false,
      timeSec: finalSec,
      clearedTiles,
      leftTiles,
    });
  }
}

function renderResultRankState({ rank, allRank, rankDelta, nextTarget, score, claimed, queued, rejectedReason }) {
  const isZh = appState.lang === 'zh';
  els.resRankBar.className = 'res-rank-bar';
  els.resRankDelta.hidden = true;
  els.btnResEditNick.hidden = true;

  if (rejectedReason) {
    els.resRankBar.classList.add('retry');
    els.resRankText.textContent = isZh
      ? `本局未入全服榜：${rejectedReason}（已存本机）`
      : `Not published globally: ${rejectedReason} (saved locally)`;
    els.resClaimRow.hidden = true;
    return;
  }

  if (queued) {
    els.resRankBar.classList.add('retry');
    const ptsStr = Number(score || 0).toLocaleString();
    if (profile.nickname) {
      const localDaily = lb.getBoardView('daily', profile);
      const r = localDaily.me?.rank;
      if (appState.lastResultPayload) appState.lastResultPayload.rank = r || null;
      els.resRankText.textContent = isZh
        ? `@${profile.nickname} 本局 ${ptsStr} 分已暂存本机（联网自动补传）`
        : `@${profile.nickname} (${ptsStr} pts) saved locally — auto-syncs online`;
      els.btnResEditNick.hidden = false;
      if (r) {
        els.resRankDelta.textContent = isZh ? `第 ${r} 名` : `#${r}`;
        els.resRankDelta.hidden = false;
      }
      els.resClaimRow.hidden = true;
    } else {
      els.resRankText.textContent = isZh
        ? `本局 ${ptsStr} 分已暂存！输入玩家名字立即录入排行榜`
        : `${ptsStr} pts saved! Enter your player name to claim rank`;
      els.resClaimRow.hidden = false;
    }
    return;
  }

  const bestRank = rank || allRank;
  if (appState.lastResultPayload) {
    appState.lastResultPayload.rank = bestRank || null;
  }

  if (claimed && profile.nickname) {
    els.resRankBar.classList.add('claimed');
    els.resClaimRow.hidden = true;
    els.btnResEditNick.hidden = false;

    if (bestRank) {
      const gapMsg = nextTarget
        ? (isZh ? ` · 距上一名仅差 ${Number(nextTarget.gap).toLocaleString()} 分` : ` · ${Number(nextTarget.gap).toLocaleString()} pts to next`)
        : (isZh ? ' · 登顶今日第一！' : ' · Holding #1!');
      els.resRankText.textContent = isZh
        ? `@${profile.nickname} 已上榜 · 第 ${bestRank} 名${gapMsg}`
        : `@${profile.nickname} ranked #${bestRank}${gapMsg}`;

      if (rankDelta > 0) {
        els.resRankDelta.textContent = isZh ? `↑ 上升 ${rankDelta} 名` : `↑ +${rankDelta}`;
      } else {
        els.resRankDelta.textContent = isZh ? `第 ${bestRank} 名` : `#${bestRank}`;
      }
      els.resRankDelta.hidden = false;
    } else {
      els.resRankText.textContent = isZh
        ? `玩家 @${profile.nickname} 成绩已同步排行榜`
        : `Score synced for @${profile.nickname}`;
    }
  } else {
    els.resClaimRow.hidden = false;
    const ptsStr = Number(score || 0).toLocaleString();
    els.resRankText.textContent = isZh
      ? `本局 ${ptsStr} 分已核验！输入玩家名字立即录入排行榜`
      : `Verified ${ptsStr} pts! Enter your player name to join the board`;
  }
}

async function submitStage2Outcome({ won, timeSec, clearedTiles, leftTiles }) {
  const res = await lb.submitRun(
    {
      won,
      isDaily: game.isDaily,
      factionId: profile.factionId,
      nickname: profile.nickname,
      clearedTiles,
      leftTiles,
      timeSec,
      propsUsed: game.propsUsed,
      reviveUsed: game.reviveUsed,
      dateKey: getBeijingDateKey(),
    },
    profile
  );

  renderHomeSummary();
  if (!res) return;

  if (res.verified === false) {
    renderResultRankState({ rejectedReason: res.reason, score: res.score });
  } else if (res.queued) {
    renderResultRankState({ queued: true, score: res.score });
  } else {
    renderResultRankState({
      rank: res.dailyRank,
      allRank: res.allRank,
      rankDelta: res.rankDelta || 0,
      nextTarget: res.dailyNextTarget || res.allNextTarget,
      score: res.score,
      claimed: Boolean(res.claimed && profile.nickname),
    });
  }
}

function buildDeathDiagnosis(trayIds) {
  const counts = {};
  for (const id of trayIds) counts[id] = (counts[id] || 0) + 1;
  const topIds = Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([id]) => {
      const m = MODEL_BY_ID[id];
      return m ? (appState.lang === 'zh' ? m.nameZh : m.nameEn) : id;
    });
  const topNames = topIds.join(appState.lang === 'zh' ? '、' : ' & ');
  return {
    topNames,
    sentence: t('deathDiagnosis')(topNames),
  };
}

function showResultModal(won, finalSecOverride = null) {
  const faction = MODEL_BY_ID[profile.factionId] || MODEL_BY_ID.gemini;
  const leftTiles = won ? 0 : Math.max(0, game.remainingCount);
  const clearedTiles = Math.max(0, game.tiles.length - leftTiles);
  const timeSec = finalSecOverride ?? Math.max(1, Math.round(game.elapsedSec));
  const timeText = formatTime(timeSec);
  const finalTrayIds = game.tray.filter((x) => !x.pendingClear).map((x) => x.modelId);
  const diag = buildDeathDiagnosis(finalTrayIds);

  els.resFactionIcon.innerHTML = renderLogoHtml(faction.id);
  els.resStatTime.textContent = timeText;
  els.resStatCleared.textContent = String(clearedTiles);
  els.resStatLeft.textContent = String(leftTiles);
  els.resStatProps.textContent = String(game.propsUsed);
  els.btnResRetry.textContent = won ? t('btnRetryWin') : t('btnRetryLose');

  if (won) {
    els.resTitle.textContent = t('winTitle');
    els.resSub.textContent = game.propsUsed === 0 ? t('winSubZero') : t('winSubNormal');
    els.tragedyBox.hidden = true;
  } else {
    els.resTitle.textContent = t('loseTitle');
    els.resSub.textContent = `${t('loseSubPrefix')} ${leftTiles} ${t('loseSubSuffix')}`;
    els.tragedyBox.hidden = false;
    els.tragedyDiag.textContent = diag.sentence;
    els.tragedyTray.innerHTML = finalTrayIds
      .slice(0, 7)
      .map((id) => `<div class="tragedy-mini-tile">${renderLogoHtml(id)}</div>`)
      .join('');
  }

  // Initial Play-First Claim-Later UI state while async submit settles
  const previewScore = computeRunScore({
    won,
    clearedTiles,
    timeSec,
    propsUsed: game.propsUsed,
    reviveUsed: game.reviveUsed,
  });
  els.resRankBar.className = 'res-rank-bar';
  els.resRankDelta.hidden = true;
  els.btnResEditNick.hidden = !profile.nickname;
  els.resClaimRow.hidden = Boolean(profile.nickname);
  els.resClaimInput.value = profile.nickname || '';
  if (game.stage === 2) {
    els.resRankText.textContent = profile.nickname
      ? (appState.lang === 'zh' ? '正在核验并同步全服排行榜...' : 'Syncing score to leaderboard...')
      : (appState.lang === 'zh'
          ? `本局 ${previewScore.toLocaleString()} 分！输入玩家名字立即录入排行榜`
          : `${previewScore.toLocaleString()} pts! Enter your name to join the board`);
  } else {
    els.resRankText.textContent = appState.lang === 'zh'
      ? '通关第 2 关即可计入全服排行榜'
      : 'Enter Stage 2 to rank on the leaderboard';
    els.resClaimRow.hidden = true;
  }

  appState.lastResultPayload = {
    won,
    leftTiles,
    clearedTiles,
    timeSec,
    timeText,
    propsUsed: game.propsUsed,
    finalTrayIds,
    diagnosisText: diag.sentence,
    topNames: diag.topNames,
    factionId: faction.id,
    dateKey: getBeijingDateKey(),
    patternName: appState.lang === 'zh' ? game.patternNameZh : game.patternNameEn,
    score: previewScore,
    rank: null,
  };

  openModal(els.modalResult);
}

async function handleInlineClaim() {
  const clean = sanitizeNicknameClient(els.resClaimInput.value);
  if (!clean) {
    showToast(t('toastNickInvalid'));
    els.resClaimInput.focus();
    return;
  }

  sound.playPick();
  els.btnResClaim.disabled = true;
  els.btnResClaim.textContent = t('btnClaimSaving');
  const res = await lb.claimOrUpdateNickname(clean, profile.factionId, profile);
  els.btnResClaim.disabled = false;
  els.btnResClaim.textContent = t('btnClaimSubmit');

  if (!res || !res.ok) {
    showToast(res?.reason || t('toastNickInvalid'));
    return;
  }

  els.nickInput.value = clean;
  renderHomeSummary();
  renderResultRankState({
    rank: res.dailyRank,
    allRank: res.allRank,
    rankDelta: 0,
    nextTarget: res.dailyNextTarget || res.allNextTarget,
    score: appState.lastResultPayload?.score || profile.bestScore,
    claimed: true,
  });
  showToast(t('toastNickSaved'));
}

function openNickModal(returnTo = 'rank') {
  appState.nickModalReturnTo = returnTo;
  els.modalNickInput.value = profile.nickname || '';
  openModal(els.modalNick);
  setTimeout(() => els.modalNickInput.focus(), 60);
}

async function handleSaveNickModal() {
  const clean = sanitizeNicknameClient(els.modalNickInput.value);
  if (!clean) {
    showToast(t('toastNickInvalid'));
    els.modalNickInput.focus();
    return;
  }

  sound.playPick();
  els.btnSaveNick.disabled = true;
  els.btnSaveNick.textContent = t('btnClaimSaving');
  const res = await lb.claimOrUpdateNickname(clean, profile.factionId, profile);
  els.btnSaveNick.disabled = false;
  els.btnSaveNick.textContent = t('nickModalSave');

  if (!res || !res.ok) {
    showToast(res?.reason || t('toastNickInvalid'));
    return;
  }

  els.nickInput.value = clean;
  closeModal(els.modalNick);
  renderHomeSummary();
  if (!els.modalRank.hidden) renderRankList();
  if (!els.modalResult.hidden) {
    renderResultRankState({
      rank: res.dailyRank,
      allRank: res.allRank,
      rankDelta: 0,
      nextTarget: res.dailyNextTarget || res.allNextTarget,
      score: appState.lastResultPayload?.score || profile.bestScore,
      claimed: true,
    });
  }
  showToast(t('toastNickSaved'));
}

// ============================================================================
// X Viral Share Poster & Copy-Paste Text
// ============================================================================
async function handleOpenSharePoster() {
  const p = appState.lastResultPayload;
  if (!p) return;

  els.btnSharePoster.disabled = true;
  try {
    const clearRateText = appState.summaryData
      ? `${appState.summaryData.clearRate.toFixed(2)}%`
      : '1.84%';

    const dataUrl = await generateSharePoster({
      lang: appState.lang,
      won: p.won,
      nickname: profile.nickname,
      factionId: p.factionId,
      dateKey: p.dateKey,
      patternName: p.patternName,
      timeText: p.timeText,
      clearedTiles: p.clearedTiles,
      leftTiles: p.leftTiles,
      propsUsed: p.propsUsed,
      clearRateText,
      finalTrayIds: p.finalTrayIds,
      diagnosisText: p.diagnosisText,
      rank: p.rank || null,
    });
    appState.lastPosterDataUrl = dataUrl;
    els.posterImg.src = dataUrl;
    openModal(els.modalPoster);
  } finally {
    els.btnSharePoster.disabled = false;
  }
}

function handleDownloadPoster() {
  if (!appState.lastPosterDataUrl) return;
  const a = document.createElement('a');
  a.href = appState.lastPosterDataUrl;
  a.download = `model-a-model-${getBeijingDateKey()}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function handleCopyXText() {
  const p = appState.lastResultPayload;
  if (!p) return;
  const faction = MODEL_BY_ID[p.factionId] || MODEL_BY_ID.gemini;
  const factionLabel = appState.lang === 'zh' ? faction.orgZh : faction.orgEn;

  const text = p.won
    ? t('copyWinText')(factionLabel, p.timeSec, p.propsUsed, p.dateKey)
    : t('copyLoseText')(p.leftTiles, p.topNames || 'GPT', p.dateKey);

  try {
    await navigator.clipboard.writeText(text);
    showToast(t('copiedX'));
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(t('copiedX'));
    } catch {
      showToast(text);
    }
    ta.remove();
  }
}

// ============================================================================
// Modal Helpers (Auto-pauses ambient meadow animations behind modals)
// ============================================================================
function syncModalBodyClass() {
  const anyOpen = [
    els.modalStage2,
    els.modalRevive,
    els.modalResult,
    els.modalRank,
    els.modalNick,
    els.modalRules,
    els.modalPoster,
  ].some((m) => !m.hidden);
  document.body.classList.toggle('modal-open', anyOpen);
}

function openModal(el) {
  el.hidden = false;
  syncModalBodyClass();
}

function closeModal(el) {
  el.hidden = true;
  syncModalBodyClass();
}

function closeAllModals() {
  [
    els.modalStage2,
    els.modalRevive,
    els.modalResult,
    els.modalRank,
    els.modalNick,
    els.modalRules,
    els.modalPoster,
  ].forEach((m) => (m.hidden = true));
  syncModalBodyClass();
}

function openLeaderboardModal(defaultTab = null) {
  if (defaultTab) setActiveRankTab(defaultTab);
  renderRankList();
  openModal(els.modalRank);
  refreshLeaderboardData();
}

// ============================================================================
// Event Wiring & Eager Image Pre-Decode Bootstrap
// ============================================================================
function wireEvents() {
  lb.onChange = () => {
    renderHomeSummary();
    if (!els.modalRank.hidden) renderRankList();
  };

  els.nickInput.value = profile.nickname || '';
  els.nickInput.addEventListener('input', () => {
    profile.nickname = sanitizeNicknameClient(els.nickInput.value);
    saveProfile(profile);
  });
  const syncHomeNick = () => {
    const clean = sanitizeNicknameClient(els.nickInput.value);
    els.nickInput.value = clean;
    if (clean) {
      lb.claimOrUpdateNickname(clean, profile.factionId, profile);
    }
  };
  els.nickInput.addEventListener('change', syncHomeNick);
  els.nickInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      els.nickInput.blur();
      syncHomeNick();
    }
  });

  els.btnLang.addEventListener('click', () => {
    appState.lang = appState.lang === 'zh' ? 'en' : 'zh';
    profile.lang = appState.lang;
    saveProfile(profile);
    sound.playPick();
    applyLanguage();
  });

  const handleToggleAudio = () => {
    sound.toggleMute();
    syncAudioIcons();
  };
  els.btnAudioHome.addEventListener('click', handleToggleAudio);
  els.btnAudioGame.addEventListener('click', handleToggleAudio);

  els.btnStartDaily.addEventListener('click', () => startRun({ isDaily: true, skipStage1: false }));
  els.btnStartEndless.addEventListener('click', () => startRun({ isDaily: false, skipStage1: true }));

  els.btnOpenRank.addEventListener('click', () => {
    sound.playPick();
    openLeaderboardModal('daily');
  });
  els.btnGameRank.addEventListener('click', () => {
    sound.playPick();
    openLeaderboardModal('daily');
  });
  els.btnCloseRank.addEventListener('click', () => closeModal(els.modalRank));
  els.btnRankDone.addEventListener('click', () => closeModal(els.modalRank));

  els.rankTabs.querySelectorAll('.seg-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.playPick();
      setActiveRankTab(btn.dataset.rankTab);
    });
  });

  els.btnRankClaimNick.addEventListener('click', () => {
    sound.playPick();
    openNickModal('rank');
  });
  els.btnRankEditNick.addEventListener('click', () => {
    sound.playPick();
    openNickModal('rank');
  });
  els.btnRankRefresh.addEventListener('click', async () => {
    sound.playPick();
    els.btnRankRefresh.disabled = true;
    await refreshLeaderboardData();
    els.btnRankRefresh.disabled = false;
    showToast(appState.lang === 'zh' ? '榜单已刷新' : 'Leaderboard refreshed');
  });

  // Nickname claim/rename modal
  els.btnCloseNick.addEventListener('click', () => closeModal(els.modalNick));
  els.btnCancelNick.addEventListener('click', () => closeModal(els.modalNick));
  els.btnSaveNick.addEventListener('click', () => handleSaveNickModal());
  els.modalNickInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleSaveNickModal();
  });

  els.btnOpenRules.addEventListener('click', () => {
    sound.playPick();
    openModal(els.modalRules);
  });
  els.btnCloseRules.addEventListener('click', () => closeModal(els.modalRules));
  els.btnRulesOk.addEventListener('click', () => closeModal(els.modalRules));

  // Game Top Bar
  els.btnGameHome.addEventListener('click', () => {
    sound.playPick();
    closeAllModals();
    game.active = false;
    switchScreen('home');
  });
  els.btnGameRestart.addEventListener('click', () => {
    sound.playPick();
    closeAllModals();
    if (game.stage === 1) {
      loadStage(1);
    } else {
      if (!game.isDaily) {
        game.seedCode = `RND-${Date.now().toString(36).toUpperCase().slice(-5)}`;
      }
      loadStage(2);
      showToast(t('toastRestarted'));
    }
  });

  // Power-ups
  els.btnToolOut.addEventListener('click', () => useToolOut(false));
  els.btnToolUndo.addEventListener('click', () => useToolUndo());
  els.btnToolShuffle.addEventListener('click', () => useToolShuffle());

  // Stage 1 -> Stage 2
  els.btnEnterStage2.addEventListener('click', () => {
    sound.playTool();
    closeModal(els.modalStage2);
    loadStage(2);
  });

  // Revive modal
  els.btnDoRevive.addEventListener('click', () => doFreeRevive());
  els.btnGiveUp.addEventListener('click', () => finalizeDefeat());

  // Result modal: inline claim, edit name, adjusted X buttons, retry, leaderboard & home
  els.btnResClaim.addEventListener('click', () => handleInlineClaim());
  els.resClaimInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleInlineClaim();
  });
  els.btnResEditNick.addEventListener('click', () => {
    sound.playPick();
    els.resClaimInput.value = profile.nickname || '';
    els.resClaimRow.hidden = false;
    els.resClaimInput.focus();
  });
  els.btnSharePoster.addEventListener('click', () => handleOpenSharePoster());
  els.btnCopyXText.addEventListener('click', () => handleCopyXText());
  els.btnResRank.addEventListener('click', () => {
    sound.playPick();
    openLeaderboardModal('daily');
  });
  els.btnResRetry.addEventListener('click', () => {
    sound.playPick();
    closeModal(els.modalResult);
    if (!game.isDaily) {
      game.seedCode = `RND-${Date.now().toString(36).toUpperCase().slice(-5)}`;
    }
    loadStage(2);
  });
  els.btnResHome.addEventListener('click', () => {
    sound.playPick();
    closeModal(els.modalResult);
    switchScreen('home');
  });

  // Poster modal
  els.btnClosePoster.addEventListener('click', () => closeModal(els.modalPoster));
  els.btnDownloadPoster.addEventListener('click', () => handleDownloadPoster());

  [els.modalRank, els.modalNick, els.modalRules, els.modalPoster].forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal(backdrop);
    });
  });

  // Auto-flush 30-day pending offline queue when browser reconnects
  window.addEventListener('online', () => {
    refreshLeaderboardData();
  });

  // Throttled resize handling (single rAF)
  let resizeRaf = 0;
  const scheduleLayout = () => {
    if (resizeRaf || appState.screen !== 'game') return;
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = 0;
      if (appState.screen === 'game') layoutBoard();
    });
  };
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(scheduleLayout);
    ro.observe(els.boardWrap);
  }
  window.addEventListener('resize', scheduleLayout, { passive: true });

  // Eagerly preload & bitmap-decode all 16 official HD logos so Stage 2 opens with zero hitch
  AI_MODELS.forEach((m) => {
    loadModelLogoImage(m.id).then((img) => {
      if (img && typeof img.decode === 'function') {
        img.decode().catch(() => {});
      }
    });
  });
}

function init() {
  populatePastureGrass();
  syncAudioIcons();
  wireEvents();
  applyLanguage();
  refreshLeaderboardData();
}

init();
