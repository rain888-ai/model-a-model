// ============================================================================
// 《模了个型 · MODEL A MODEL》 — 1080×1440 HD Share Poster Generator (for X)
// Renders either a Victory Brag Poster or a Viral OOM Tragedy-Tray Poster!
// ============================================================================

import { MODEL_BY_ID, loadModelLogoImage } from './models.js?v=4';

function roundRectPath(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCard(ctx, x, y, w, h, r, fill, stroke = '#243817', shadowOffset = 8) {
  if (shadowOffset > 0) {
    roundRectPath(ctx, x, y + shadowOffset, w, h, r);
    ctx.fillStyle = 'rgba(28, 48, 16, 0.28)';
    ctx.fill();
  }
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.lineWidth = 4;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

export async function generateSharePoster({
  lang = 'zh',
  won,
  nickname,
  factionId,
  dateKey,
  patternName,
  timeText,
  clearedTiles,
  leftTiles,
  propsUsed,
  clearRateText,
  finalTrayIds = [],
  diagnosisText = '',
  rank = null,
}) {
  const W = 1080;
  const H = 1440;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const faction = MODEL_BY_ID[factionId] || MODEL_BY_ID.gemini;
  const isZh = lang === 'zh';

  // Preload official HD PNG logos needed for poster
  const uniqueIds = new Set([faction.id, ...finalTrayIds]);
  const loadedImgs = {};
  await Promise.all(
    [...uniqueIds].map(async (id) => {
      loadedImgs[id] = await loadModelLogoImage(id);
    })
  );

  // 1. Sunlit Meadow Sky-to-Grass Background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  if (won) {
    bg.addColorStop(0, '#c7f282');
    bg.addColorStop(0.55, '#95d650');
    bg.addColorStop(1, '#68ad31');
  } else {
    bg.addColorStop(0, '#bce87a');
    bg.addColorStop(0.52, '#88c948');
    bg.addColorStop(1, '#589b29');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Decorative soft sunlit glow & hills
  const sun = ctx.createRadialGradient(930, 120, 20, 930, 120, 380);
  sun.addColorStop(0, 'rgba(255, 253, 210, 0.72)');
  sun.addColorStop(1, 'rgba(255, 253, 210, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, W, 600);

  ctx.fillStyle = 'rgba(92, 160, 40, 0.35)';
  ctx.beginPath();
  ctx.ellipse(540, 1460, 820, 380, 0, Math.PI, 0);
  ctx.fill();

  // Outer Poster Border
  roundRectPath(ctx, 34, 34, W - 68, H - 68, 42);
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#243817';
  ctx.stroke();

  // 2. Top Eyebrow & Title Lockup
  ctx.textAlign = 'center';
  ctx.fillStyle = '#243817';
  ctx.font = '900 28px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(
    isZh ? `MODEL A MODEL · ${dateKey} · ${patternName}` : `MODEL A MODEL · ${dateKey} · ${patternName}`,
    W / 2,
    114
  );

  // Chunky outlined game title
  ctx.font = '900 108px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.lineWidth = 16;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#243817';
  const titleText = isZh ? '模了个型' : 'MODEL A MODEL';
  ctx.strokeText(titleText, W / 2, 232);
  ctx.fillStyle = '#fffef7';
  ctx.fillText(titleText, W / 2, 232);

  // Player Handle + Optional Live Rank Pill
  const rankSuffix = rank ? (isZh ? `  ·  今日第 ${rank} 名` : `  ·  Rank #${rank}`) : '';
  const handleStr = `@${(nickname || (isZh ? '算力驯羊师' : 'AI_Shepherd')).replace(/^@/, '')}  ·  ${
    isZh ? faction.orgZh : faction.orgEn
  }${rankSuffix}`;
  roundRectPath(ctx, 130, 266, W - 260, 56, 28);
  ctx.fillStyle = 'rgba(255, 253, 245, 0.92)';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#243817';
  ctx.stroke();
  ctx.fillStyle = '#243817';
  ctx.font = '800 25px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(handleStr, W / 2, 303);

  // 3. Main Hero Result Card
  drawCard(ctx, 76, 360, W - 152, 500, 34, '#fffdf6', '#243817', 12);

  // Status Stamp Pill
  const stampFill = won ? '#fde047' : '#ffe4e6';
  const stampStroke = won ? '#243817' : '#e11d48';
  const stampText = won
    ? propsUsed === 0
      ? isZh
        ? '0 道具硬核封神'
        : 'ZERO-TOOL GOD RUN'
      : isZh
        ? '今日第 2 关 · 算力通关'
        : 'STAGE 2 CLEARED'
    : isZh
      ? 'OOM 显存溢出 · 惜败'
      : 'CONTEXT WINDOW OVERFLOW';

  roundRectPath(ctx, 290, 396, W - 580, 56, 28);
  ctx.fillStyle = stampFill;
  ctx.fill();
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = stampStroke;
  ctx.stroke();
  ctx.fillStyle = won ? '#243817' : '#be123c';
  ctx.font = '900 28px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(stampText, W / 2, 434);

  if (won) {
    // Victory Faction Emblem Showcase
    drawCard(ctx, W / 2 - 96, 480, 192, 192, 34, faction.tint, '#243817', 8);
    if (loadedImgs[faction.id]) {
      ctx.drawImage(loadedImgs[faction.id], W / 2 - 68, 508, 136, 136);
    }

    ctx.fillStyle = '#243817';
    ctx.font = '900 50px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(
      isZh ? `为 ${faction.orgZh} 贡献 +1 羊!` : `+1 Point for ${faction.orgEn}!`,
      W / 2,
      746
    );

    ctx.fillStyle = '#4d6b34';
    ctx.font = '800 30px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(
      isZh
        ? `击败全网 98% 选手 · 今日通关率仅 ${clearRateText}`
        : `Survived today’s ${clearRateText} global clear rate!`,
      W / 2,
      804
    );
  } else {
    // Defeat Viral Tragedy Banner + Actual Final 7-Tile Context Tray!
    ctx.fillStyle = '#e11d48';
    ctx.font = '900 72px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(
      isZh ? `就差最后 ${leftTiles} 张牌!` : `ONLY ${leftTiles} TILES LEFT!`,
      W / 2,
      548
    );

    ctx.fillStyle = '#881337';
    ctx.font = '800 29px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(diagnosisText || (isZh ? '7 格上下文彻底卡死' : '7/7 Context Tray Softlocked'), W / 2, 604);

    // Draw Authentic Wooden 7-Slot Tragedy Tray right onto Poster
    drawCard(ctx, 114, 646, W - 228, 168, 24, '#945b2c', '#3a1f0b', 6);
    const slotW = 108;
    const slotH = 122;
    const gap = 12;
    const startX = (W - (slotW * 7 + gap * 6)) / 2;
    const slotY = 668;

    for (let i = 0; i < 7; i++) {
      const sx = startX + i * (slotW + gap);
      const mid = finalTrayIds[i];
      drawCard(ctx, sx, slotY, slotW, slotH, 16, '#fffef9', '#243817', 5);
      if (mid && loadedImgs[mid]) {
        const iconSize = 84;
        ctx.drawImage(
          loadedImgs[mid],
          sx + (slotW - iconSize) / 2,
          slotY + (slotH - iconSize) / 2,
          iconSize,
          iconSize
        );
      }
    }
  }

  // 4. 4-Card Metrics Row
  const metrics = [
    { label: isZh ? '本局耗时' : 'TIME', val: timeText },
    { label: isZh ? '已消除牌数' : 'CLEARED', val: `${clearedTiles}` },
    { label: isZh ? '仅剩牌数' : 'REMAINING', val: `${leftTiles}` },
    { label: isZh ? '使用道具' : 'TOOLS', val: `${propsUsed}` },
  ];

  const cardW = 216;
  const cardGap = 20;
  const rowX = (W - (cardW * 4 + cardGap * 3)) / 2;
  const rowY = 900;

  metrics.forEach((m, idx) => {
    const cx = rowX + idx * (cardW + cardGap);
    drawCard(ctx, cx, rowY, cardW, 174, 24, '#fffdf6', '#243817', 8);
    ctx.fillStyle = idx === 2 && !won ? '#e11d48' : '#243817';
    ctx.font = '900 52px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(m.val, cx + cardW / 2, rowY + 88);

    ctx.fillStyle = '#536e3a';
    ctx.font = '800 24px "PingFang SC", "Microsoft YaHei", sans-serif';
    ctx.fillText(m.label, cx + cardW / 2, rowY + 138);
  });

  // 5. Viral Challenge Callout Box
  drawCard(ctx, 76, 1116, W - 152, 168, 28, '#243817', '#17260e', 0);
  ctx.fillStyle = '#fde047';
  ctx.font = '900 38px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(
    won
      ? isZh
        ? '全网通关率不足 2%？我先过为敬！'
        : 'Under 2% clear rate? Easy work.'
      : isZh
        ? '不服来试试今天这把！你能过算我输'
        : 'Think you can beat today’s seed? Prove it.',
    W / 2,
    1188
  );
  ctx.fillStyle = '#dcfce7';
  ctx.font = '700 22px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText(
    isZh
      ? '无广告 · 点开即玩 · GPT / Claude / Gemini / Grok / DeepSeek / Kimi / 豆包'
      : 'Zero Ads · Instant Play · GPT / Claude / Gemini / Grok / DeepSeek / Kimi',
    W / 2,
    1244
  );

  // 6. Crisp Bottom Branding Watermark (@RainG999)
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255, 254, 245, 0.88)';
  ctx.font = '800 24px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('MODEL A MODEL · AI 圈算力三消', 80, 1362);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(255, 254, 245, 0.78)';
  ctx.font = '800 26px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.fillText('@RainG999', W - 80, 1362);

  return canvas.toDataURL('image/png');
}
