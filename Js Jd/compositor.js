/**
 * 9:16 Vertical Canvas Compositor.
 * Renders main video framing, color grades, B-roll overlays,
 * viral top progress bar, and word-highlighted Whisper captions.
 */

function getFilterString(colorGrade) {
  switch (colorGrade) {
    case 'vibrant':
      return 'saturate(1.32) contrast(1.08) brightness(1.03)';
    case 'cinema':
      return 'contrast(1.12) saturate(0.92) sepia(0.14)';
    case 'bw':
      return 'grayscale(1) contrast(1.18)';
    default:
      return 'none';
  }
}

function drawVideoCover(ctx, video, dx, dy, dw, dh, zoom = 1, panX = 0, panY = 0) {
  const vw = video.videoWidth || 720;
  const vh = video.videoHeight || 1280;
  if (!vw || !vh) return;

  const targetRatio = dw / dh;
  const videoRatio = vw / vh;

  let sw;
  let sh;
  if (videoRatio > targetRatio) {
    sh = vh;
    sw = vh * targetRatio;
  } else {
    sw = vw;
    sh = vw / targetRatio;
  }

  sw /= zoom;
  sh /= zoom;

  const maxOffsetX = Math.max(0, (vw - sw) / 2);
  const maxOffsetY = Math.max(0, (vh - sh) / 2);

  const sx = (vw - sw) / 2 + (panX / 50) * maxOffsetX;
  const sy = (vh - sh) / 2 + (panY / 50) * maxOffsetY;

  ctx.drawImage(video, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawVideoContain(ctx, video, dx, dy, dw, dh, zoom = 1, panX = 0, panY = 0) {
  const vw = video.videoWidth || 720;
  const vh = video.videoHeight || 1280;
  if (!vw || !vh) return;

  const scale = Math.min(dw / vw, dh / vh) * zoom;
  const rw = vw * scale;
  const rh = vh * scale;
  const rx = dx + (dw - rw) / 2 + (panX / 100) * dw * 0.4;
  const ry = dy + (dh - rh) / 2 + (panY / 100) * dh * 0.4;

  ctx.drawImage(video, 0, 0, vw, vh, rx, ry, rw, rh);
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawMainLayer(ctx, mainVideo, W, H, framing) {
  const filter = getFilterString(framing.colorGrade);
  ctx.save();
  if ('filter' in ctx) ctx.filter = filter;

  if (framing.mode === 'cover') {
    drawVideoCover(ctx, mainVideo, 0, 0, W, H, framing.zoom, framing.panX, framing.panY);
  } else if (framing.mode === 'blur') {
    ctx.save();
    if ('filter' in ctx) {
      ctx.filter = `${filter === 'none' ? '' : filter + ' '}blur(24px) brightness(0.45)`.trim();
    }
    drawVideoCover(ctx, mainVideo, -24, -24, W + 48, H + 48, 1.05, 0, 0);
    ctx.restore();
    drawVideoContain(ctx, mainVideo, 0, 0, W, H, framing.zoom, framing.panX, framing.panY);
  } else {
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#090b10');
    grad.addColorStop(1, '#141926');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
    drawVideoContain(ctx, mainVideo, 0, 0, W, H, framing.zoom, framing.panX, framing.panY);
  }
  ctx.restore();
}

function drawOverlayLayer(ctx, mainVideo, brollVideo, layout, W, H, framing) {
  if (!brollVideo || brollVideo.readyState < 2) return;

  if (layout === 'split') {
    const halfH = Math.floor(H / 2);
    // Top half: B-roll
    ctx.save();
    drawRoundedRectPath(ctx, 0, 0, W, halfH, 0);
    ctx.clip();
    drawVideoCover(ctx, brollVideo, 0, 0, W, halfH, 1, 0, 0);
    ctx.restore();

    // Bottom half: Main speaker
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, halfH, W, H - halfH);
    ctx.clip();
    drawVideoCover(ctx, mainVideo, 0, halfH, W, H - halfH, framing.zoom, framing.panX, framing.panY);
    ctx.restore();

    // Crisp divider
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(0, halfH - 2, W, 4);
    return;
  }

  if (layout === 'pip') {
    // Full B-roll background
    drawVideoCover(ctx, brollVideo, 0, 0, W, H, 1, 0, 0);

    // Main speaker in rounded PiP box (top-right to avoid bottom captions)
    const pipW = Math.round(W * 0.34);
    const pipH = Math.round(pipW * 1.45);
    const pad = Math.round(W * 0.045);
    const px = W - pipW - pad;
    const py = Math.round(H * 0.09);

    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 20;
    drawRoundedRectPath(ctx, px, py, pipW, pipH, 18);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.clip();
    drawVideoCover(ctx, mainVideo, px, py, pipW, pipH, framing.zoom, framing.panX, framing.panY);
    ctx.restore();

    ctx.save();
    drawRoundedRectPath(ctx, px, py, pipW, pipH, 18);
    ctx.lineWidth = Math.max(3, W * 0.005);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Default: 'full' 9:16 cutaway
  drawVideoCover(ctx, brollVideo, 0, 0, W, H, 1, 0, 0);
}

function drawCaptions(ctx, state, W, H, currentTime) {
  const { captionStyle, captions } = state;
  if (!captionStyle.enabled || !captions.length) return;

  const active = captions.find((c) => currentTime >= c.start && currentTime <= c.end);
  if (!active || !active.text.trim()) return;

  const scale = W / 720;
  const fontSize = Math.round(captionStyle.fontSize * scale);
  const lineHeight = Math.round(fontSize * 1.24);
  const maxWidth = W * 0.84;

  ctx.save();
  ctx.font = `900 ${fontSize}px "Inter", "Segoe UI", system-ui, sans-serif`;
  ctx.textBaseline = 'middle';

  // Build word items with active highlight flag
  const wordItems =
    Array.isArray(active.words) && active.words.length > 0
      ? active.words.map((w) => ({
          text: w.text,
          active: currentTime >= w.start && currentTime <= w.end + 0.06,
        }))
      : active.text
          .trim()
          .split(/\s+/)
          .map((t) => ({ text: t, active: false }));

  // Wrap word items into lines
  const lines = [];
  let curLine = [];
  let curWidth = 0;
  const spaceW = ctx.measureText(' ').width;

  for (const item of wordItems) {
    const label = captionStyle.preset === 'hormozi' ? item.text.toUpperCase() : item.text;
    const wWidth = ctx.measureText(label).width;
    const needed = curLine.length > 0 ? spaceW + wWidth : wWidth;
    if (curLine.length > 0 && curWidth + needed > maxWidth) {
      lines.push({ items: curLine, width: curWidth });
      curLine = [{ ...item, label, width: wWidth }];
      curWidth = wWidth;
    } else {
      curLine.push({ ...item, label, width: wWidth });
      curWidth += needed;
    }
  }
  if (curLine.length > 0) {
    lines.push({ items: curLine, width: curWidth });
  }

  let anchorY;
  if (captionStyle.position === 'top') {
    anchorY = H * 0.18;
  } else if (captionStyle.position === 'middle') {
    anchorY = H * 0.5;
  } else {
    anchorY = H * 0.76;
  }

  const totalHeight = lines.length * lineHeight;
  const startY = anchorY - totalHeight / 2 + lineHeight / 2;

  // Optional pill backdrop behind the whole block
  if (captionStyle.preset === 'pill') {
    const widest = Math.max(...lines.map((l) => l.width));
    const padX = 24 * scale;
    const padY = 14 * scale;
    const boxW = widest + padX * 2;
    const boxH = totalHeight + padY * 2;
    ctx.fillStyle = 'rgba(10, 12, 18, 0.78)';
    drawRoundedRectPath(ctx, (W - boxW) / 2, anchorY - boxH / 2, boxW, boxH, 18 * scale);
    ctx.fill();
  }

  lines.forEach((line, lineIdx) => {
    const y = startY + lineIdx * lineHeight;
    let cursorX = (W - line.width) / 2;

    line.items.forEach((word, idx) => {
      if (idx > 0) cursorX += spaceW;

      ctx.save();
      if (captionStyle.preset === 'neon') {
        ctx.shadowColor = word.active ? captionStyle.accentColor : '#06b6d4';
        ctx.shadowBlur = (word.active ? 22 : 12) * scale;
      } else {
        ctx.shadowColor = 'rgba(0,0,0,0.85)';
        ctx.shadowBlur = 10 * scale;
        ctx.shadowOffsetY = 3 * scale;
      }

      if (captionStyle.preset === 'hormozi' || captionStyle.preset === 'neon' || captionStyle.preset === 'pill') {
        ctx.lineWidth = Math.max(4, fontSize * 0.16);
        ctx.strokeStyle = 'rgba(0,0,0,0.92)';
        ctx.lineJoin = 'round';
        ctx.strokeText(word.label, cursorX, y);
      } else {
        ctx.lineWidth = Math.max(3, fontSize * 0.12);
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        ctx.lineJoin = 'round';
        ctx.strokeText(word.label, cursorX, y);
      }

      ctx.fillStyle = word.active ? captionStyle.accentColor : '#ffffff';
      ctx.fillText(word.label, cursorX, y);
      ctx.restore();

      cursorX += word.width;
    });
  });

  ctx.restore();
}

/**
 * Render one complete 9:16 composite frame onto target canvas.
 */
export function renderCompositeFrame(canvas, state, mainVideoEl, activeBrollTrack, activeBrollVideoEl) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#090b10';
  ctx.fillRect(0, 0, W, H);

  if (!mainVideoEl || mainVideoEl.readyState < 2) {
    return;
  }

  if (activeBrollTrack && activeBrollVideoEl && activeBrollVideoEl.readyState >= 2) {
    drawOverlayLayer(ctx, mainVideoEl, activeBrollVideoEl, activeBrollTrack.layout, W, H, state.framing);
  } else {
    drawMainLayer(ctx, mainVideoEl, W, H, state.framing);
  }

  // Top viral retention progress bar
  if (state.framing.progressBar && state.mainVideo.duration > 0) {
    const trimStart = state.mainVideo.trimStart || 0;
    const trimEnd = state.mainVideo.trimEnd || state.mainVideo.duration;
    const span = Math.max(0.1, trimEnd - trimStart);
    const pct = Math.max(0, Math.min(1, (state.playback.currentTime - trimStart) / span));
    const barH = Math.max(6, Math.round(H * 0.005));
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(0, 0, W, barH);
    const grad = ctx.createLinearGradient(0, 0, W * pct, 0);
    grad.addColorStop(0, '#8b5cf6');
    grad.addColorStop(1, '#06b6d4');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W * pct, barH);
  }

  drawCaptions(ctx, state, W, H, state.playback.currentTime);
}
