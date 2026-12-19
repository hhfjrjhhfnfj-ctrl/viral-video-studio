/**
 * Interactive multi-track timeline renderer & pointer event controller.
 * Supports desktop mouse and mobile touch dragging for scrubbing,
 * trimming V1, moving/resizing V2 B-Roll overlays, and jumping to T1 captions.
 */

import { clamp, formatTime } from './state.js';

export class TimelineController {
  constructor(elements, callbacks) {
    this.el = elements;
    this.cb = callbacks;
    this.dragState = null;
    this.bindEvents();
  }

  getTrackHeadWidth() {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--track-head-w');
    return parseInt(raw, 10) || 96;
  }

  bindEvents() {
    // Scrub playhead via ruler pointer down/move
    this.el.ruler.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.el.ruler.setPointerCapture(e.pointerId);
      const t = this.clientXToTime(e.clientX);
      this.dragState = { type: 'scrub' };
      this.cb.onSeek(t);
    });

    this.el.ruler.addEventListener('pointermove', (e) => {
      if (this.dragState?.type === 'scrub') {
        this.cb.onSeek(this.clientXToTime(e.clientX));
      }
    });

    this.el.ruler.addEventListener('pointerup', () => {
      this.dragState = null;
    });

    // Trim handles on main clip
    this.el.trimLeft.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.el.trimLeft.setPointerCapture(e.pointerId);
      this.dragState = { type: 'trim-left', startX: e.clientX };
    });

    this.el.trimRight.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.el.trimRight.setPointerCapture(e.pointerId);
      this.dragState = { type: 'trim-right', startX: e.clientX };
    });

    window.addEventListener('pointermove', (e) => {
      if (!this.dragState || this.dragState.type === 'scrub') return;
      const state = this.cb.getState();
      const pxPerSec = state.timelineZoom;
      const duration = state.mainVideo.duration || 0;
      if (!duration) return;

      if (this.dragState.type === 'trim-left') {
        const t = clamp(this.clientXToTime(e.clientX), 0, state.mainVideo.trimEnd - 0.5);
        this.cb.onTrimChange(Number(t.toFixed(2)), state.mainVideo.trimEnd);
      } else if (this.dragState.type === 'trim-right') {
        const t = clamp(this.clientXToTime(e.clientX), state.mainVideo.trimStart + 0.5, duration);
        this.cb.onTrimChange(state.mainVideo.trimStart, Number(t.toFixed(2)));
      } else if (this.dragState.type === 'move-broll') {
        const dx = e.clientX - this.dragState.startX;
        const nextStart = clamp(this.dragState.origStart + dx / pxPerSec, 0, Math.max(0, duration - 0.5));
        this.cb.onUpdateBrollTrack(this.dragState.trackId, { start: Number(nextStart.toFixed(2)) });
      } else if (this.dragState.type === 'resize-broll') {
        const dx = e.clientX - this.dragState.startX;
        const nextDur = clamp(this.dragState.origDur + dx / pxPerSec, 0.5, duration);
        this.cb.onUpdateBrollTrack(this.dragState.trackId, { duration: Number(nextDur.toFixed(2)) });
      }
    });

    window.addEventListener('pointerup', () => {
      this.dragState = null;
    });
  }

  clientXToTime(clientX) {
    const state = this.cb.getState();
    const rect = this.el.ruler.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left);
    const t = x / state.timelineZoom;
    return clamp(t, 0, state.mainVideo.duration || 0);
  }

  render(state) {
    const duration = Math.max(state.mainVideo.duration || 0, 10);
    const pxPerSec = state.timelineZoom;
    const laneWidth = Math.max(600, Math.ceil(duration * pxPerSec) + 80);
    const headW = this.getTrackHeadWidth();

    this.el.inner.style.width = `${laneWidth + headW}px`;
    this.el.ruler.style.width = `${laneWidth}px`;
    this.el.captionsLane.style.width = `${laneWidth}px`;
    this.el.brollLane.style.width = `${laneWidth}px`;
    this.el.mainLane.style.width = `${laneWidth}px`;

    // Render ruler ticks
    this.el.ruler.innerHTML = '';
    const step = pxPerSec < 35 ? 5 : pxPerSec < 75 ? 2 : 1;
    for (let t = 0; t <= Math.ceil(duration); t += step) {
      const tick = document.createElement('div');
      tick.className = 'tl-tick';
      tick.style.left = `${t * pxPerSec}px`;
      tick.textContent = formatTime(t, false);
      this.el.ruler.appendChild(tick);
    }

    // Render V1 Main clip & waveform
    if (state.mainVideo.url && state.mainVideo.duration > 0) {
      this.el.mainClip.classList.remove('hidden');
      const leftPx = state.mainVideo.trimStart * pxPerSec;
      const widthPx = Math.max(24, (state.mainVideo.trimEnd - state.mainVideo.trimStart) * pxPerSec);
      this.el.mainClip.style.left = `${leftPx}px`;
      this.el.mainClip.style.width = `${widthPx}px`;
      this.drawWaveform(state.mainVideo.waveformPeaks, Math.ceil(state.mainVideo.duration * pxPerSec));
    } else {
      this.el.mainClip.classList.add('hidden');
    }

    // Render T1 Captions blocks
    this.el.captionsLane.innerHTML = '';
    for (const cap of state.captions) {
      const block = document.createElement('div');
      block.className = 'tl-cap-block';
      block.style.left = `${cap.start * pxPerSec}px`;
      block.style.width = `${Math.max(18, (cap.end - cap.start) * pxPerSec)}px`;
      block.textContent = cap.text;
      block.title = `${formatTime(cap.start)} - ${cap.text}`;
      block.addEventListener('click', () => this.cb.onSeek(cap.start));
      this.el.captionsLane.appendChild(block);
    }

    // Render V2 B-Roll blocks
    this.el.brollLane.innerHTML = '';
    for (const tr of state.brollTracks) {
      const item = document.createElement('div');
      item.className = `tl-broll-clip${state.selectedBrollTrackId === tr.id ? ' selected' : ''}`;
      item.style.left = `${tr.start * pxPerSec}px`;
      item.style.width = `${Math.max(28, tr.duration * pxPerSec)}px`;
      item.textContent = `${tr.name} (${tr.layout})`;

      item.addEventListener('pointerdown', (e) => {
        if (e.target.classList.contains('tl-broll-resize')) return;
        e.stopPropagation();
        this.cb.onSelectBroll(tr.id);
        this.dragState = {
          type: 'move-broll',
          trackId: tr.id,
          startX: e.clientX,
          origStart: tr.start,
        };
      });

      const handle = document.createElement('div');
      handle.className = 'tl-broll-resize';
      handle.title = 'Drag to resize duration';
      handle.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.cb.onSelectBroll(tr.id);
        this.dragState = {
          type: 'resize-broll',
          trackId: tr.id,
          startX: e.clientX,
          origDur: tr.duration,
        };
      });

      item.appendChild(handle);
      this.el.brollLane.appendChild(item);
    }

    this.updatePlayhead(state);
  }

  updatePlayhead(state) {
    const headW = this.getTrackHeadWidth();
    const x = headW + (state.playback.currentTime || 0) * state.timelineZoom;
    this.el.playhead.style.left = `${x}px`;
  }

  drawWaveform(peaks, targetWidth) {
    const canvas = this.el.waveformCanvas;
    const w = Math.max(100, targetWidth);
    const h = 44;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);

    if (!peaks || peaks.length === 0) return;
    ctx.fillStyle = 'rgba(196, 181, 253, 0.55)';
    const barW = Math.max(2, w / peaks.length);
    for (let i = 0; i < peaks.length; i++) {
      const amp = Math.max(0.08, peaks[i]);
      const barH = amp * (h - 8);
      const x = (i / peaks.length) * w;
      const y = (h - barH) / 2;
      ctx.fillRect(x, y, Math.max(1, barW - 1), barH);
    }
  }
}
