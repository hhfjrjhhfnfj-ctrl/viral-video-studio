/**
 * Viral Video Studio — Main Application Controller
 */

import { AudioMixer, extractAudioData } from './audio.js';
import { extractBrollSuggestions, fetchVideoAsBlobUrl, searchOpenBroll } from './broll.js';
import { renderCompositeFrame } from './compositor.js';
import {
  buildBloggerEmbedSnippet,
  captionsToSrt,
  createDemoClipBlob,
  exportEditedWebM,
} from './exporter.js';
import { clamp, createInitialState, formatTime, uid } from './state.js';
import { TimelineController } from './timeline.js';
import { detectWhisperBackend, transcribeEnglishAudio } from './whisper.js';

const state = createInitialState();
const audioMixer = new AudioMixer();
let mainAudioPcm16k = null;
let rafPlayId = 0;
let exportAbortController = null;
let lastExportUrl = '';

// DOM cache
const $ = (id) => document.getElementById(id);

const els = {
  mainVideoEl: $('main-video-el'),
  previewCanvas: $('preview-canvas'),
  emptyStage: $('empty-stage'),
  safeZone: $('safe-zone-overlay'),

  // Topbar & Stage
  btnDemoVideo: $('btn-demo-video'),
  btnStageDemo: $('btn-stage-demo'),
  btnStageUpload: $('btn-stage-upload'),
  btnTopExport: $('btn-top-export'),
  btnPlay: $('btn-play'),
  btnBack2: $('btn-back-2'),
  btnFwd2: $('btn-fwd-2'),
  btnSafeZone: $('btn-safe-zone'),
  btnMute: $('btn-mute'),
  tcCurrent: $('tc-current'),
  tcTotal: $('tc-total'),

  // Media Tab
  mainDropzone: $('main-dropzone'),
  inputMainVideo: $('input-main-video'),
  mainVideoMeta: $('main-video-meta'),
  metaFilename: $('meta-filename'),
  metaBadge: $('meta-badge'),
  metaRes: $('meta-res'),
  metaAudio: $('meta-audio'),
  inputBrollVideo: $('input-broll-video'),
  brollBin: $('broll-bin'),

  // Captions Tab
  whisperBackendBadge: $('whisper-backend-badge'),
  whisperModel: $('whisper-model'),
  btnRunWhisper: $('btn-run-whisper'),
  whisperProgressWrap: $('whisper-progress-wrap'),
  whisperStatus: $('whisper-status'),
  whisperPct: $('whisper-pct'),
  whisperBar: $('whisper-bar'),
  capStyle: $('cap-style'),
  capPosition: $('cap-position'),
  capSize: $('cap-size'),
  capSizeVal: $('cap-size-val'),
  capAccent: $('cap-accent'),
  capEnabled: $('cap-enabled'),
  btnAddCaption: $('btn-add-caption'),
  btnExportSrt: $('btn-export-srt'),
  capCount: $('cap-count'),
  captionList: $('caption-list'),

  // AI B-Roll Tab
  btnAnalyzeBroll: $('btn-analyze-broll'),
  brollSuggestions: $('broll-suggestions'),
  brollSearchForm: $('broll-search-form'),
  brollQuery: $('broll-query'),
  brollSource: $('broll-source'),
  brollResults: $('broll-results'),

  // Frame Tab
  frameMode: $('frame-mode'),
  frameZoom: $('frame-zoom'),
  frameZoomVal: $('frame-zoom-val'),
  framePanx: $('frame-panx'),
  framePanxVal: $('frame-panx-val'),
  framePany: $('frame-pany'),
  framePanyVal: $('frame-pany-val'),
  btnResetFrame: $('btn-reset-frame'),
  colorGrade: $('color-grade'),
  progressBarEnabled: $('progress-bar-enabled'),
  trimStart: $('trim-start'),
  trimEnd: $('trim-end'),

  // Overlay Tab
  overlayEmpty: $('overlay-empty'),
  overlayEditor: $('overlay-editor'),
  ovTitle: $('ov-title'),
  btnDeleteOverlay: $('btn-delete-overlay'),
  ovLayout: $('ov-layout'),
  ovStart: $('ov-start'),
  ovDuration: $('ov-duration'),
  ovVolume: $('ov-volume'),
  ovVolVal: $('ov-vol-val'),

  // Export Tab
  expRes: $('exp-res'),
  expFps: $('exp-fps'),
  expBitrate: $('exp-bitrate'),
  btnExportWebm: $('btn-export-webm'),
  exportProgressWrap: $('export-progress-wrap'),
  exportStatus: $('export-status'),
  exportPct: $('export-pct'),
  exportBar: $('export-bar'),
  btnCancelExport: $('btn-cancel-export'),
  exportResult: $('export-result'),
  exportedVideoPreview: $('exported-video-preview'),
  btnDownloadWebm: $('btn-download-webm'),

  // Timeline
  btnTlEdit: $('btn-tl-edit'),
  btnTlSplit: $('btn-tl-split'),
  btnTlDel: $('btn-tl-del'),
  tlZoom: $('tl-zoom'),

  // Modal & Toast
  btnEmbedModal: $('btn-embed-modal'),
  embedModal: $('embed-modal'),
  embedModalCloseBg: $('embed-modal-close-bg'),
  btnCloseEmbed: $('btn-close-embed'),
  embedCodeBox: $('embed-code-box'),
  btnCopyEmbed: $('btn-copy-embed'),
  toastContainer: $('toast-container'),
};

function toast(message, type = 'info') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  els.toastContainer.appendChild(node);
  setTimeout(() => node.remove(), 4200);
}

// Timeline instance
const timeline = new TimelineController(
  {
    inner: $('timeline-canvas-inner'),
    ruler: $('tl-ruler'),
    captionsLane: $('tl-captions-lane'),
    brollLane: $('tl-broll-lane'),
    mainLane: $('tl-main-lane'),
    mainClip: $('tl-main-clip'),
    waveformCanvas: $('waveform-canvas'),
    trimLeft: $('trim-handle-left'),
    trimRight: $('trim-handle-right'),
    playhead: $('tl-playhead'),
  },
  {
    getState: () => state,
    onSeek: (time) => seekTo(time),
    onTrimChange: (start, end) => {
      state.mainVideo.trimStart = start;
      state.mainVideo.trimEnd = end;
      els.trimStart.value = start;
      els.trimEnd.value = end;
      timeline.render(state);
    },
    onSelectBroll: (trackId) => selectBrollTrack(trackId),
    onUpdateBrollTrack: (trackId, patch) => {
      const tr = state.brollTracks.find((t) => t.id === trackId);
      if (!tr) return;
      Object.assign(tr, patch);
      if (state.selectedBrollTrackId === trackId) renderOverlayInspector();
      timeline.render(state);
      drawCurrentFrame();
    },
  },
);

// Panel & Mobile Navigation
function switchLeftTab(tabName) {
  document.querySelectorAll('[data-left-tab]').forEach((b) => {
    const active = b.dataset.leftTab === tabName;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  ['media', 'captions', 'broll'].forEach((name) => {
    $(`tab-${name}`).classList.toggle('active', name === tabName);
  });
}

function switchRightTab(tabName) {
  document.querySelectorAll('[data-right-tab]').forEach((b) => {
    const active = b.dataset.rightTab === tabName;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', String(active));
  });
  ['frame', 'overlay', 'export'].forEach((name) => {
    $(`tab-${name}`).classList.toggle('active', name === tabName);
  });
}

function switchMobilePane(target) {
  document.querySelectorAll('[data-mobile-nav]').forEach((b) => {
    b.classList.toggle('active', b.dataset.mobileNav === target);
  });

  const leftPanel = $('left-panel');
  const rightPanel = $('right-panel');
  const stagePanel = document.querySelector('.stage-panel');

  leftPanel.classList.remove('mobile-active');
  rightPanel.classList.remove('mobile-active');
  stagePanel.classList.remove('mobile-active');

  if (target === 'preview') {
    stagePanel.classList.add('mobile-active');
  } else if (['media', 'captions', 'broll'].includes(target)) {
    leftPanel.classList.add('mobile-active');
    switchLeftTab(target);
  } else if (['frame', 'overlay', 'export'].includes(target)) {
    rightPanel.classList.add('mobile-active');
    switchRightTab(target);
  }
}

// Initialize default mobile pane
document.querySelector('.stage-panel')?.classList.add('mobile-active');

// Video Loading
async function loadMainVideoFile(fileOrBlob, filename = 'video.mp4', addDemoCaptions = false) {
  if (state.mainVideo.url) {
    URL.revokeObjectURL(state.mainVideo.url);
  }

  pausePlayback();
  const url = URL.createObjectURL(fileOrBlob);
  els.mainVideoEl.src = url;

  await new Promise((resolve, reject) => {
    els.mainVideoEl.onloadedmetadata = () => resolve();
    els.mainVideoEl.onerror = () => reject(new Error('Unsupported video format.'));
  });

  const duration = Number(els.mainVideoEl.duration) || 0;
  state.mainVideo = {
    file: fileOrBlob,
    name: filename,
    url,
    duration,
    width: els.mainVideoEl.videoWidth || 0,
    height: els.mainVideoEl.videoHeight || 0,
    hasAudio: false,
    audioBuffer: null,
    waveformPeaks: [],
    trimStart: 0,
    trimEnd: Number(duration.toFixed(2)),
  };

  els.emptyStage.classList.add('hidden');
  els.mainVideoMeta.classList.remove('hidden');
  els.metaFilename.textContent = filename;
  els.metaBadge.textContent = formatTime(duration, false);
  els.metaRes.textContent = `${state.mainVideo.width}×${state.mainVideo.height}`;
  els.metaAudio.textContent = 'Analyzing...';

  els.trimStart.max = duration;
  els.trimEnd.max = duration;
  els.trimStart.value = 0;
  els.trimEnd.value = Number(duration.toFixed(2));
  els.tcTotal.textContent = formatTime(duration);

  // Extract 16kHz PCM for Whisper + waveform
  const audioInfo = await extractAudioData(fileOrBlob);
  state.mainVideo.hasAudio = audioInfo.hasAudio;
  state.mainVideo.audioBuffer = audioInfo.audioBuffer;
  state.mainVideo.waveformPeaks = audioInfo.peaks;
  mainAudioPcm16k = audioInfo.pcm16k;
  els.metaAudio.textContent = audioInfo.hasAudio ? 'Ready (16kHz)' : 'No Audio Track';

  if (addDemoCaptions) {
    state.captions = [
      {
        id: uid('cap'),
        start: 0.2,
        end: 2.4,
        text: 'Welcome to Viral Video Studio',
        words: [
          { text: 'Welcome', start: 0.2, end: 0.7 },
          { text: 'to', start: 0.7, end: 1.0 },
          { text: 'Viral', start: 1.0, end: 1.5 },
          { text: 'Video', start: 1.5, end: 1.9 },
          { text: 'Studio', start: 1.9, end: 2.4 },
        ],
      },
      {
        id: uid('cap'),
        start: 2.5,
        end: 5.5,
        text: 'Edit 9:16 Reels with Whisper AI',
        words: [
          { text: 'Edit', start: 2.5, end: 3.0 },
          { text: '9:16', start: 3.0, end: 3.5 },
          { text: 'Reels', start: 3.5, end: 4.1 },
          { text: 'with', start: 4.1, end: 4.5 },
          { text: 'Whisper', start: 4.5, end: 5.0 },
          { text: 'AI', start: 5.0, end: 5.5 },
        ],
      },
    ];
    renderCaptionList();
  }

  await seekTo(0);
  timeline.render(state);
  toast(`Loaded ${filename}`, 'success');
}

// B-Roll Sync & Playback
function syncBrollAtTime(time, isPlaying) {
  const activeTrack = state.brollTracks.find(
    (tr) => time >= tr.start && time <= tr.start + tr.duration,
  );

  let activeVideoEl = null;

  for (const binItem of state.brollBin) {
    const v = binItem.videoEl;
    if (activeTrack && binItem.id === activeTrack.binId) {
      activeVideoEl = v;
      const offset = Math.max(0, time - activeTrack.start);
      const targetPos = binItem.duration > 0 ? offset % binItem.duration : offset;

      const vol = (activeTrack.volume || 0) / 100;
      v.muted = vol === 0;
      audioMixer.attachVideoElement(v, vol);
      audioMixer.setElementVolume(v, vol);

      if (Math.abs(v.currentTime - targetPos) > 0.28) {
        v.currentTime = targetPos;
      }
      if (isPlaying && v.paused) {
        v.play().catch(() => {});
      } else if (!isPlaying && !v.paused) {
        v.pause();
      }
    } else if (!v.paused) {
      v.pause();
    }
  }

  return { track: activeTrack || null, videoEl: activeVideoEl };
}

function drawCurrentFrame() {
  const active = syncBrollAtTime(state.playback.currentTime, state.playback.playing);
  renderCompositeFrame(els.previewCanvas, state, els.mainVideoEl, active.track, active.videoEl);
  els.tcCurrent.textContent = formatTime(state.playback.currentTime);
  timeline.updatePlayhead(state);
}

async function seekTo(time) {
  if (!state.mainVideo.url) return;
  const clamped = clamp(time, 0, state.mainVideo.duration || 0);
  state.playback.currentTime = clamped;

  await new Promise((resolve) => {
    const done = () => resolve();
    if (Math.abs(els.mainVideoEl.currentTime - clamped) < 0.03) {
      resolve();
      return;
    }
    els.mainVideoEl.addEventListener('seeked', done, { once: true });
    els.mainVideoEl.currentTime = clamped;
  });

  drawCurrentFrame();
  highlightActiveCaptionCard();
}

function startPlayback() {
  if (!state.mainVideo.url || state.playback.exporting) return;
  audioMixer.ensureContext();
  audioMixer.attachVideoElement(els.mainVideoEl, 1);
  audioMixer.setMuted(state.playback.muted);

  if (els.mainVideoEl.currentTime >= (state.mainVideo.trimEnd || state.mainVideo.duration) - 0.05) {
    els.mainVideoEl.currentTime = state.mainVideo.trimStart || 0;
  }

  state.playback.playing = true;
  els.btnPlay.textContent = '⏸';

  els.mainVideoEl.play().catch(() => {});

  const tick = () => {
    if (!state.playback.playing) return;
    const now = els.mainVideoEl.currentTime;
    state.playback.currentTime = now;

    if (now >= (state.mainVideo.trimEnd || state.mainVideo.duration) || els.mainVideoEl.ended) {
      pausePlayback();
      seekTo(state.mainVideo.trimStart || 0);
      return;
    }

    drawCurrentFrame();
    highlightActiveCaptionCard();
    rafPlayId = requestAnimationFrame(tick);
  };

  rafPlayId = requestAnimationFrame(tick);
}

function pausePlayback() {
  state.playback.playing = false;
  cancelAnimationFrame(rafPlayId);
  els.mainVideoEl.pause();
  for (const item of state.brollBin) {
    item.videoEl.pause();
  }
  els.btnPlay.textContent = '▶';
}

// Captions Rendering & Editing
function renderCaptionList() {
  els.capCount.textContent = String(state.captions.length);
  if (state.captions.length === 0) {
    els.captionList.innerHTML =
      '<div class="empty-hint">Upload a video and click <strong>Generate English Captions</strong>, or add lines manually.</div>';
    return;
  }

  els.captionList.innerHTML = '';
  state.captions.forEach((cap) => {
    const item = document.createElement('div');
    item.className = 'cap-item';
    item.dataset.capId = cap.id;

    item.innerHTML = `
      <div class="cap-item-head">
        <input class="cap-time-input cap-start" type="number" step="0.1" min="0" title="Start (s)" />
        <span>→</span>
        <input class="cap-time-input cap-end" type="number" step="0.1" min="0" title="End (s)" />
        <button class="btn btn-ghost btn-xs cap-jump" title="Jump to caption">Seek</button>
        <button class="btn btn-danger btn-xs cap-del" style="margin-left:auto;" title="Delete line">✕</button>
      </div>
      <textarea class="cap-text-input"></textarea>
    `;

    const startInput = item.querySelector('.cap-start');
    const endInput = item.querySelector('.cap-end');
    const textInput = item.querySelector('.cap-text-input');
    startInput.value = cap.start;
    endInput.value = cap.end;
    textInput.value = cap.text;

    const syncWordTimings = () => {
      const words = cap.text.trim().split(/\s+/).filter(Boolean);
      const dur = Math.max(0.3, cap.end - cap.start);
      const per = dur / Math.max(1, words.length);
      cap.words = words.map((w, idx) => ({
        text: w,
        start: Number((cap.start + idx * per).toFixed(2)),
        end: Number((cap.start + (idx + 1) * per).toFixed(2)),
      }));
    };

    startInput.addEventListener('change', () => {
      cap.start = Math.max(0, Number(startInput.value) || 0);
      syncWordTimings();
      timeline.render(state);
      drawCurrentFrame();
    });

    endInput.addEventListener('change', () => {
      cap.end = Math.max(cap.start + 0.2, Number(endInput.value) || cap.start + 1);
      syncWordTimings();
      timeline.render(state);
      drawCurrentFrame();
    });

    textInput.addEventListener('input', () => {
      cap.text = textInput.value;
      syncWordTimings();
      timeline.render(state);
      drawCurrentFrame();
    });

    item.querySelector('.cap-jump').addEventListener('click', () => seekTo(cap.start));
    item.querySelector('.cap-del').addEventListener('click', () => {
      state.captions = state.captions.filter((c) => c.id !== cap.id);
      renderCaptionList();
      timeline.render(state);
      drawCurrentFrame();
    });

    els.captionList.appendChild(item);
  });
}

function highlightActiveCaptionCard() {
  const t = state.playback.currentTime;
  const active = state.captions.find((c) => t >= c.start && t <= c.end);
  document.querySelectorAll('.cap-item').forEach((node) => {
    node.classList.toggle('active', Boolean(active && node.dataset.capId === active.id));
  });
}

// B-Roll Management
async function addBrollSourceToBin(url, name, sourceLabel, autoPlaceAtTime = null) {
  const videoEl = document.createElement('video');
  videoEl.crossOrigin = 'anonymous';
  videoEl.playsInline = true;
  videoEl.preload = 'auto';
  videoEl.src = url;

  await new Promise((resolve, reject) => {
    videoEl.onloadedmetadata = () => resolve();
    videoEl.onerror = () => reject(new Error(`Could not load B-roll clip: ${name}`));
  });

  const binItem = {
    id: uid('bin'),
    name,
    url,
    duration: Number(videoEl.duration) || 4,
    source: sourceLabel,
    videoEl,
  };
  state.brollBin.push(binItem);
  renderBrollBin();

  if (autoPlaceAtTime !== null) {
    placeBrollOnTimeline(binItem.id, autoPlaceAtTime);
  }
  return binItem;
}

function placeBrollOnTimeline(binId, startAt = state.playback.currentTime) {
  if (!state.mainVideo.url) {
    toast('Upload a main video first before placing B-roll overlays.', 'error');
    return;
  }
  const binItem = state.brollBin.find((b) => b.id === binId);
  if (!binItem) return;

  const maxDur = Math.max(0.5, state.mainVideo.duration - startAt);
  const clipDur = Math.min(maxDur, Math.min(4, Math.max(1.5, binItem.duration)));

  const track = {
    id: uid('ov'),
    binId: binItem.id,
    name: binItem.name,
    start: Number(clamp(startAt, 0, Math.max(0, state.mainVideo.duration - 0.5)).toFixed(2)),
    duration: Number(clipDur.toFixed(2)),
    layout: 'full',
    volume: 0,
  };

  state.brollTracks.push(track);
  selectBrollTrack(track.id);
  timeline.render(state);
  drawCurrentFrame();
  toast(`Added "${binItem.name}" overlay at ${formatTime(track.start)}`, 'success');
}

function renderBrollBin() {
  if (state.brollBin.length === 0) {
    els.brollBin.innerHTML =
      '<div class="empty-hint">Upload local B-roll clips or discover free open-license clips in the <strong>AI B-Roll</strong> tab.</div>';
    return;
  }

  els.brollBin.innerHTML = '';
  state.brollBin.forEach((item) => {
    const row = document.createElement('div');
    row.className = 'bin-item';
    row.innerHTML = `
      <div class="bin-item-top">
        <strong class="truncate bin-name"></strong>
        <span class="pill bin-source"></span>
      </div>
      <div class="meta-grid">
        <span class="bin-dur"></span>
        <button class="btn btn-secondary btn-xs">+ Place at Playhead</button>
      </div>
    `;
    row.querySelector('.bin-name').textContent = item.name;
    row.querySelector('.bin-source').textContent = item.source;
    row.querySelector('.bin-dur').textContent = `Duration: ${formatTime(item.duration, false)}`;
    row.querySelector('button').addEventListener('click', () => {
      placeBrollOnTimeline(item.id, state.playback.currentTime);
    });
    els.brollBin.appendChild(row);
  });
}

function selectBrollTrack(trackId) {
  state.selectedBrollTrackId = trackId;
  els.btnTlEdit.disabled = !trackId;
  els.btnTlSplit.disabled = !trackId;
  els.btnTlDel.disabled = !trackId;
  renderOverlayInspector();
  timeline.render(state);
}

function renderOverlayInspector() {
  const tr = state.brollTracks.find((t) => t.id === state.selectedBrollTrackId);
  if (!tr) {
    els.overlayEmpty.classList.remove('hidden');
    els.overlayEditor.classList.add('hidden');
    return;
  }
  els.overlayEmpty.classList.add('hidden');
  els.overlayEditor.classList.remove('hidden');
  els.ovTitle.textContent = tr.name;
  els.ovLayout.value = tr.layout;
  els.ovStart.value = tr.start;
  els.ovDuration.value = tr.duration;
  els.ovVolume.value = tr.volume;
  els.ovVolVal.textContent = String(tr.volume);
}

function deleteSelectedBroll() {
  if (!state.selectedBrollTrackId) return;
  state.brollTracks = state.brollTracks.filter((t) => t.id !== state.selectedBrollTrackId);
  selectBrollTrack(null);
  drawCurrentFrame();
}

// AI B-Roll Search UI
async function runBrollSearch(query, suggestedStart = null) {
  const q = query.trim();
  if (!q) return;
  els.brollQuery.value = q;
  els.brollResults.innerHTML = '<div class="empty-hint">Searching Wikimedia Commons &amp; Internet Archive...</div>';

  try {
    const results = await searchOpenBroll(q, els.brollSource.value);
    if (results.length === 0) {
      els.brollResults.innerHTML =
        '<div class="empty-hint">No open-license clips matched. Try broader keywords like "ocean", "city", or "computer".</div>';
      return;
    }

    els.brollResults.innerHTML = '';
    results.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'broll-card';

      const thumbRow = document.createElement('div');
      thumbRow.className = 'broll-thumb-row';

      if (item.thumbUrl) {
        const img = document.createElement('img');
        img.className = 'broll-thumb';
        img.src = item.thumbUrl;
        img.alt = '';
        img.loading = 'lazy';
        thumbRow.appendChild(img);
      } else {
        const placeholder = document.createElement('div');
        placeholder.className = 'broll-thumb';
        placeholder.style.cssText = 'display:grid;place-items:center;font-size:20px;';
        placeholder.textContent = '🎞️';
        thumbRow.appendChild(placeholder);
      }

      const info = document.createElement('div');
      info.className = 'broll-info';
      const titleEl = document.createElement('div');
      titleEl.className = 'broll-title';
      titleEl.textContent = item.title;
      const metaEl = document.createElement('div');
      metaEl.className = 'broll-meta';
      metaEl.textContent = `${item.source} • ${item.license} • ${item.sizeMB} MB`;
      info.append(titleEl, metaEl);
      thumbRow.appendChild(info);

      const btnRow = document.createElement('div');
      btnRow.className = 'btn-row';

      if (item.corsImportable) {
        const addBtn = document.createElement('button');
        addBtn.className = 'btn btn-primary btn-xs btn-add-broll';
        addBtn.textContent = '+ Download & Add Overlay';
        addBtn.addEventListener('click', async () => {
          if (!state.mainVideo.url) {
            toast('Upload your main video first so we can place the B-roll overlay.', 'error');
            return;
          }
          addBtn.disabled = true;
          addBtn.textContent = 'Downloading clip...';
          try {
            const blobUrl = await fetchVideoAsBlobUrl(item.videoUrl);
            const placeAt = suggestedStart !== null ? suggestedStart : state.playback.currentTime;
            await addBrollSourceToBin(blobUrl, item.title.slice(0, 28), item.source, placeAt);
            addBtn.textContent = 'Added ✓';
          } catch (err) {
            toast(`Download failed: ${err.message}`, 'error');
            addBtn.disabled = false;
            addBtn.textContent = 'Retry Add';
          }
        });
        btnRow.appendChild(addBtn);
      } else {
        const dlLink = document.createElement('a');
        dlLink.className = 'btn btn-secondary btn-xs';
        dlLink.href = item.videoUrl;
        dlLink.target = '_blank';
        dlLink.rel = 'noopener';
        dlLink.textContent = '⬇ Save Clip (Upload in Media)';
        dlLink.addEventListener('click', () => {
          toast('Save this public-domain video, then add it via Media → + Upload B-Roll.', 'info');
        });
        btnRow.appendChild(dlLink);
      }

      const previewLink = document.createElement('a');
      previewLink.className = 'btn btn-ghost btn-xs';
      previewLink.href = item.videoUrl;
      previewLink.target = '_blank';
      previewLink.rel = 'noopener';
      previewLink.textContent = 'Preview';
      btnRow.appendChild(previewLink);

      card.append(thumbRow, btnRow);
      els.brollResults.appendChild(card);
    });
  } catch (err) {
    const errDiv = document.createElement('div');
    errDiv.className = 'empty-hint';
    errDiv.textContent = `Search failed: ${err.message}`;
    els.brollResults.replaceChildren(errDiv);
  }
}

function renderBrollSuggestions() {
  const suggestions = extractBrollSuggestions(state.captions);
  els.brollSuggestions.innerHTML = '';
  if (suggestions.length === 0) {
    toast('Generate or add captions first so AI can suggest B-roll scenes.', 'info');
    return;
  }

  suggestions.forEach((s) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.textContent = `${formatTime(s.start, false)} • ${s.label}`;
    btn.title = `Search B-roll for "${s.query}" at ${formatTime(s.start)}`;
    btn.addEventListener('click', () => runBrollSearch(s.query, s.start));
    els.brollSuggestions.appendChild(btn);
  });
}

// Event Wiring
function wireEvents() {
  // Desktop Tabs
  document.querySelectorAll('[data-left-tab]').forEach((b) =>
    b.addEventListener('click', () => switchLeftTab(b.dataset.leftTab)),
  );
  document.querySelectorAll('[data-right-tab]').forEach((b) =>
    b.addEventListener('click', () => switchRightTab(b.dataset.rightTab)),
  );
  document.querySelectorAll('[data-mobile-nav]').forEach((b) =>
    b.addEventListener('click', () => switchMobilePane(b.dataset.mobileNav)),
  );

  // Main Video Upload & Drag/Drop
  els.mainDropzone.addEventListener('click', () => els.inputMainVideo.click());
  els.btnStageUpload.addEventListener('click', () => els.inputMainVideo.click());
  els.mainDropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') els.inputMainVideo.click();
  });

  ['dragenter', 'dragover'].forEach((evt) =>
    els.mainDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.mainDropzone.classList.add('dragover');
    }),
  );
  ['dragleave', 'drop'].forEach((evt) =>
    els.mainDropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.mainDropzone.classList.remove('dragover');
    }),
  );
  els.mainDropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith('video/')) {
      loadMainVideoFile(file, file.name);
    }
  });

  els.inputMainVideo.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) loadMainVideoFile(file, file.name);
  });

  // Local B-Roll Upload
  els.inputBrollVideo.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    for (const f of files) {
      const url = URL.createObjectURL(f);
      try {
        await addBrollSourceToBin(url, f.name, 'Local', state.mainVideo.url ? state.playback.currentTime : null);
      } catch (err) {
        toast(err.message, 'error');
      }
    }
    e.target.value = '';
  });

  // Demo Clip
  const handleDemo = async () => {
    toast('Generating 9:16 synthetic demo clip...', 'info');
    try {
      const blob = await createDemoClipBlob();
      await loadMainVideoFile(blob, 'demo-9x16-clip.webm', true);
    } catch (err) {
      toast(`Demo generation failed: ${err.message}`, 'error');
    }
  };
  els.btnDemoVideo.addEventListener('click', handleDemo);
  els.btnStageDemo.addEventListener('click', handleDemo);

  // Transport
  els.btnPlay.addEventListener('click', () => {
    if (state.playback.playing) pausePlayback();
    else startPlayback();
  });
  els.btnBack2.addEventListener('click', () => seekTo(state.playback.currentTime - 2));
  els.btnFwd2.addEventListener('click', () => seekTo(state.playback.currentTime + 2));
  els.btnSafeZone.addEventListener('click', () => {
    state.playback.safeZone = !state.playback.safeZone;
    els.safeZone.classList.toggle('hidden', !state.playback.safeZone);
  });
  els.btnMute.addEventListener('click', () => {
    state.playback.muted = !state.playback.muted;
    audioMixer.setMuted(state.playback.muted);
    els.btnMute.textContent = state.playback.muted ? '🔇' : '🔊';
  });

  // Spacebar shortcut
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    if (state.playback.playing) pausePlayback();
    else startPlayback();
  });

  // Whisper Captions
  els.btnRunWhisper.addEventListener('click', async () => {
    if (!state.mainVideo.url) {
      toast('Upload a video first.', 'error');
      return;
    }
    if (!mainAudioPcm16k || !state.mainVideo.hasAudio) {
      toast('This video has no audio track. You can add manual captions below.', 'error');
      return;
    }

    els.btnRunWhisper.disabled = true;
    els.whisperProgressWrap.classList.remove('hidden');

    try {
      const segments = await transcribeEnglishAudio(mainAudioPcm16k, {
        modelId: els.whisperModel.value,
        duration: state.mainVideo.duration,
        onProgress: ({ pct, text }) => {
          els.whisperStatus.textContent = text;
          els.whisperPct.textContent = `${pct}%`;
          els.whisperBar.style.width = `${pct}%`;
        },
      });
      state.captions = segments;
      renderCaptionList();
      timeline.render(state);
      drawCurrentFrame();
      renderBrollSuggestions();
      if (segments.length === 0) {
        toast('No spoken English words detected — try a clearer speech clip or add captions manually.', 'info');
      } else {
        toast(`Generated ${segments.length} English caption segments!`, 'success');
      }
    } catch (err) {
      toast(`Whisper error: ${err.message}`, 'error');
      els.whisperStatus.textContent = `Error: ${err.message}`;
    } finally {
      els.btnRunWhisper.disabled = false;
    }
  });

  els.btnAddCaption.addEventListener('click', () => {
    const start = Number(state.playback.currentTime.toFixed(2));
    const end = Number((start + 2.0).toFixed(2));
    state.captions.push({
      id: uid('cap'),
      start,
      end,
      text: 'New caption line',
      words: [
        { text: 'New', start, end: start + 0.6 },
        { text: 'caption', start: start + 0.6, end: start + 1.3 },
        { text: 'line', start: start + 1.3, end },
      ],
    });
    state.captions.sort((a, b) => a.start - b.start);
    renderCaptionList();
    timeline.render(state);
    drawCurrentFrame();
  });

  els.btnExportSrt.addEventListener('click', () => {
    if (!state.captions.length) {
      toast('No captions to export.', 'error');
      return;
    }
    const srt = captionsToSrt(state.captions);
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'captions.srt';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  // Caption Style Controls
  const refreshCapStyle = () => {
    state.captionStyle.preset = els.capStyle.value;
    state.captionStyle.position = els.capPosition.value;
    state.captionStyle.fontSize = Number(els.capSize.value);
    els.capSizeVal.textContent = els.capSize.value;
    state.captionStyle.accentColor = els.capAccent.value;
    state.captionStyle.enabled = els.capEnabled.checked;
    drawCurrentFrame();
  };
  [els.capStyle, els.capPosition, els.capSize, els.capAccent, els.capEnabled].forEach((el) =>
    el.addEventListener('input', refreshCapStyle),
  );

  // AI B-Roll Controls
  els.btnAnalyzeBroll.addEventListener('click', renderBrollSuggestions);
  els.brollSearchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    runBrollSearch(els.brollQuery.value);
  });
  document.querySelectorAll('.quick-search').forEach((btn) =>
    btn.addEventListener('click', () => runBrollSearch(btn.dataset.q)),
  );

  // Framing & Trim Controls
  const refreshFraming = () => {
    state.framing.mode = els.frameMode.value;
    state.framing.zoom = Number(els.frameZoom.value);
    els.frameZoomVal.textContent = state.framing.zoom.toFixed(2);
    state.framing.panX = Number(els.framePanx.value);
    els.framePanxVal.textContent = String(state.framing.panX);
    state.framing.panY = Number(els.framePany.value);
    els.framePanyVal.textContent = String(state.framing.panY);
    state.framing.colorGrade = els.colorGrade.value;
    state.framing.progressBar = els.progressBarEnabled.checked;
    drawCurrentFrame();
  };
  [els.frameMode, els.frameZoom, els.framePanx, els.framePany, els.colorGrade, els.progressBarEnabled].forEach(
    (el) => el.addEventListener('input', refreshFraming),
  );

  els.btnResetFrame.addEventListener('click', () => {
    els.frameMode.value = 'cover';
    els.frameZoom.value = '1';
    els.framePanx.value = '0';
    els.framePany.value = '0';
    els.colorGrade.value = 'none';
    refreshFraming();
  });

  const syncTrimInputs = () => {
    const dur = state.mainVideo.duration || 0;
    const s = clamp(Number(els.trimStart.value) || 0, 0, Math.max(0, dur - 0.5));
    const e = clamp(Number(els.trimEnd.value) || dur, s + 0.5, dur);
    state.mainVideo.trimStart = s;
    state.mainVideo.trimEnd = e;
    timeline.render(state);
  };
  els.trimStart.addEventListener('change', syncTrimInputs);
  els.trimEnd.addEventListener('change', syncTrimInputs);

  // B-Roll Overlay Inspector Controls
  const syncSelectedOverlay = () => {
    const tr = state.brollTracks.find((t) => t.id === state.selectedBrollTrackId);
    if (!tr) return;
    tr.layout = els.ovLayout.value;
    tr.start = Math.max(0, Number(els.ovStart.value) || 0);
    tr.duration = Math.max(0.5, Number(els.ovDuration.value) || 1);
    tr.volume = Number(els.ovVolume.value);
    els.ovVolVal.textContent = String(tr.volume);
    timeline.render(state);
    drawCurrentFrame();
  };
  [els.ovLayout, els.ovStart, els.ovDuration, els.ovVolume].forEach((el) =>
    el.addEventListener('input', syncSelectedOverlay),
  );
  els.btnDeleteOverlay.addEventListener('click', deleteSelectedBroll);

  // Timeline Toolbar
  els.tlZoom.addEventListener('input', () => {
    state.timelineZoom = Number(els.tlZoom.value);
    timeline.render(state);
  });
  els.btnTlEdit.addEventListener('click', () => {
    if (!state.selectedBrollTrackId) return;
    switchRightTab('overlay');
    if (window.innerWidth <= 960) switchMobilePane('overlay');
  });
  els.btnTlDel.addEventListener('click', deleteSelectedBroll);
  els.btnTlSplit.addEventListener('click', () => {
    const tr = state.brollTracks.find((t) => t.id === state.selectedBrollTrackId);
    if (!tr) return;
    const splitAt = state.playback.currentTime;
    if (splitAt <= tr.start + 0.25 || splitAt >= tr.start + tr.duration - 0.25) {
      toast('Move the playhead inside the selected B-roll clip to split it.', 'info');
      return;
    }
    const rightDur = Number((tr.start + tr.duration - splitAt).toFixed(2));
    tr.duration = Number((splitAt - tr.start).toFixed(2));
    const rightCopy = { ...tr, id: uid('ov'), start: Number(splitAt.toFixed(2)), duration: rightDur };
    state.brollTracks.push(rightCopy);
    timeline.render(state);
    toast('B-roll overlay split at playhead.', 'success');
  });

  // WebM Export
  const jumpToExport = () => {
    switchRightTab('export');
    if (window.innerWidth <= 960) switchMobilePane('export');
  };
  els.btnTopExport.addEventListener('click', jumpToExport);

  els.btnExportWebm.addEventListener('click', async () => {
    if (!state.mainVideo.url) {
      toast('Upload a video before exporting.', 'error');
      return;
    }
    pausePlayback();
    state.playback.exporting = true;
    els.btnExportWebm.disabled = true;
    els.exportProgressWrap.classList.remove('hidden');
    els.exportResult.classList.add('hidden');

    exportAbortController = new AbortController();
    const [wStr, hStr] = els.expRes.value.split('x');

    try {
      const { url } = await exportEditedWebM({
        state,
        mainVideoEl: els.mainVideoEl,
        audioMixer,
        syncBrollAtTime,
        width: Number(wStr),
        height: Number(hStr),
        fps: Number(els.expFps.value),
        bitrate: Number(els.expBitrate.value),
        signal: exportAbortController.signal,
        onProgress: ({ pct, text }) => {
          els.exportStatus.textContent = text;
          els.exportPct.textContent = `${pct}%`;
          els.exportBar.style.width = `${pct}%`;
        },
      });

      if (lastExportUrl) {
        URL.revokeObjectURL(lastExportUrl);
      }
      lastExportUrl = url;
      els.exportedVideoPreview.src = url;
      els.btnDownloadWebm.href = url;
      els.exportResult.classList.remove('hidden');
      toast('WebM export complete!', 'success');
    } catch (err) {
      toast(err.message, 'error');
      els.exportStatus.textContent = err.message;
    } finally {
      state.playback.exporting = false;
      els.btnExportWebm.disabled = false;
      exportAbortController = null;
      await seekTo(state.mainVideo.trimStart || 0);
    }
  });

  els.btnCancelExport.addEventListener('click', () => {
    exportAbortController?.abort();
  });

  // Embed Modal
  const openEmbedModal = () => {
    els.embedCodeBox.value = buildBloggerEmbedSnippet(window.location.href);
    els.embedModal.classList.remove('hidden');
  };
  const closeEmbedModal = () => els.embedModal.classList.add('hidden');
  els.btnEmbedModal.addEventListener('click', openEmbedModal);
  els.btnCloseEmbed.addEventListener('click', closeEmbedModal);
  els.embedModalCloseBg.addEventListener('click', closeEmbedModal);
  els.btnCopyEmbed.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(els.embedCodeBox.value);
      toast('Blogger embed snippet copied!', 'success');
    } catch {
      els.embedCodeBox.select();
      document.execCommand('copy');
      toast('Blogger embed snippet copied!', 'success');
    }
  });
}

// Boot
async function init() {
  wireEvents();
  timeline.render(state);
  const backend = await detectWhisperBackend();
  els.whisperBackendBadge.textContent = backend === 'webgpu' ? 'WebGPU Ready' : 'WASM Ready';
}

init();
