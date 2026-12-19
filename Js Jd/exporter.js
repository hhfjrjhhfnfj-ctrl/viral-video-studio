/**
 * WebM video renderer/exporter, SRT subtitle exporter,
 * synthetic 9:16 demo clip generator, and Blogger embed snippet builder.
 */

import { renderCompositeFrame } from './compositor.js';

function pad2(n) {
  return String(Math.floor(n)).padStart(2, '0');
}

function formatSrtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = Math.floor(s % 60);
  const ms = Math.floor((s % 1) * 1000);
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)},${String(ms).padStart(3, '0')}`;
}

export function captionsToSrt(captions) {
  return captions
    .map((cap, i) => `${i + 1}\n${formatSrtTime(cap.start)} --> ${formatSrtTime(cap.end)}\n${cap.text.trim()}\n`)
    .join('\n');
}

export function pickSupportedWebmMime() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

function waitForSeek(videoEl, time) {
  return new Promise((resolve) => {
    if (Math.abs(videoEl.currentTime - time) < 0.05) {
      resolve();
      return;
    }
    const onSeeked = () => {
      videoEl.removeEventListener('seeked', onSeeked);
      resolve();
    };
    videoEl.addEventListener('seeked', onSeeked, { once: true });
    videoEl.currentTime = time;
  });
}

/**
 * Render and record the edited 9:16 timeline into a downloadable WebM Blob.
 */
export async function exportEditedWebM({
  state,
  mainVideoEl,
  audioMixer,
  syncBrollAtTime,
  width = 720,
  height = 1280,
  fps = 30,
  bitrate = 4000000,
  onProgress,
  signal,
}) {
  if (!state.mainVideo.url || !state.mainVideo.duration) {
    throw new Error('Upload a main video before exporting.');
  }

  const mimeType = pickSupportedWebmMime();
  if (!mimeType) {
    throw new Error('WebM MediaRecorder is not supported in this browser.');
  }

  const trimStart = Math.max(0, state.mainVideo.trimStart || 0);
  const trimEnd = Math.min(state.mainVideo.duration, state.mainVideo.trimEnd || state.mainVideo.duration);
  const totalSpan = Math.max(0.5, trimEnd - trimStart);

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = width;
  exportCanvas.height = height;

  // Prepare audio routing
  audioMixer.ensureContext();
  audioMixer.attachVideoElement(mainVideoEl, 1);
  audioMixer.setMuted(true); // Keep speakers quiet during render

  const canvasStream = exportCanvas.captureStream(fps);
  const tracks = [...canvasStream.getVideoTracks()];
  const hasAnyAudio = state.mainVideo.hasAudio || state.brollTracks.some((t) => (t.volume || 0) > 0);
  if (hasAnyAudio) {
    tracks.push(...audioMixer.getCaptureAudioTracks());
  }
  const combinedStream = new MediaStream(tracks);

  const chunks = [];
  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: bitrate,
  });

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  await waitForSeek(mainVideoEl, trimStart);

  return new Promise((resolve, reject) => {
    let rafId = 0;
    let finished = false;

    const onMainEnded = () => {
      if (!finished && recorder.state !== 'inactive') {
        recorder.stop();
      }
    };

    const cleanup = () => {
      cancelAnimationFrame(rafId);
      mainVideoEl.removeEventListener('ended', onMainEnded);
      mainVideoEl.pause();
      for (const item of state.brollBin) {
        item.videoEl.pause();
      }
      audioMixer.setMuted(state.playback.muted);
      combinedStream.getTracks().forEach((t) => {
        if (t.kind === 'video') t.stop();
      });
    };

    mainVideoEl.addEventListener('ended', onMainEnded, { once: true });

    const abortHandler = () => {
      if (finished) return;
      finished = true;
      if (recorder.state !== 'inactive') recorder.stop();
      cleanup();
      reject(new Error('Export cancelled by user.'));
    };

    signal?.addEventListener('abort', abortHandler, { once: true });

    recorder.onerror = (err) => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(err?.error || new Error('MediaRecorder failed during export.'));
    };

    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      cleanup();
      const blob = new Blob(chunks, { type: mimeType });
      const url = URL.createObjectURL(blob);
      onProgress?.({ pct: 100, text: 'WebM ready!' });
      resolve({ blob, url, mimeType });
    };

    const stepFrame = () => {
      if (finished) return;
      const now = mainVideoEl.currentTime;
      state.playback.currentTime = now;

      const active = syncBrollAtTime(now, true);
      renderCompositeFrame(exportCanvas, state, mainVideoEl, active.track, active.videoEl);

      const pct = Math.min(99, Math.max(0, Math.round(((now - trimStart) / totalSpan) * 100)));
      onProgress?.({ pct, text: `Rendering WebM (${pct}%)...` });

      if (now >= trimEnd - 0.04 || mainVideoEl.ended) {
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }

      rafId = requestAnimationFrame(stepFrame);
    };

    recorder.start(250);
    mainVideoEl
      .play()
      .then(() => {
        rafId = requestAnimationFrame(stepFrame);
      })
      .catch((err) => {
        finished = true;
        if (recorder.state !== 'inactive') recorder.stop();
        cleanup();
        reject(err);
      });
  });
}

/**
 * Generate a lightweight 7-second 9:16 synthetic WebM clip in-browser
 * so users can test timeline, framing, B-roll, and WebM export immediately.
 */
export async function createDemoClipBlob() {
  const canvas = document.createElement('canvas');
  canvas.width = 540;
  canvas.height = 960;
  const ctx = canvas.getContext('2d');

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const audioCtx = new AudioCtx();
  const dest = audioCtx.createMediaStreamDestination();

  // Gentle ambient chord notes
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  osc.frequency.value = 220;
  gain.gain.value = 0.08;
  osc.connect(gain);
  gain.connect(dest);
  osc.start();

  const stream = new MediaStream([
    ...canvas.captureStream(30).getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const mimeType = pickSupportedWebmMime() || 'video/webm';
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 1800000 });
  const chunks = [];
  recorder.ondataavailable = (e) => {
    if (e.data?.size) chunks.push(e.data);
  };

  const durationMs = 6000;
  const startTs = performance.now();

  return new Promise((resolve) => {
    recorder.onstop = () => {
      osc.stop();
      audioCtx.close().catch(() => {});
      resolve(new Blob(chunks, { type: mimeType }));
    };

    recorder.start(200);

    const draw = (now) => {
      const elapsed = now - startTs;
      const t = elapsed / 1000;

      // Subtle chord shift
      osc.frequency.setValueAtTime(t < 2 ? 220 : t < 4 ? 261.63 : 293.66, audioCtx.currentTime);

      const grad = ctx.createLinearGradient(0, 0, 540, 960);
      grad.addColorStop(0, `hsl(${(245 + t * 18) % 360}, 62%, 18%)`);
      grad.addColorStop(1, `hsl(${(195 + t * 22) % 360}, 70%, 14%)`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 540, 960);

      // Animated motion orb
      const cx = 270 + Math.sin(t * 1.8) * 110;
      const cy = 380 + Math.cos(t * 1.4) * 90;
      ctx.beginPath();
      ctx.arc(cx, cy, 95, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(139, 92, 246, 0.35)';
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 34px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('VIRAL VIDEO STUDIO', 270, 460);
      ctx.font = '600 20px system-ui, sans-serif';
      ctx.fillStyle = '#a5f3fc';
      ctx.fillText(`Demo 9:16 Sample • ${t.toFixed(1)}s`, 270, 505);

      if (elapsed < durationMs) {
        requestAnimationFrame(draw);
      } else {
        recorder.stop();
      }
    };

    requestAnimationFrame(draw);
  });
}

export function buildBloggerEmbedSnippet(currentHref) {
  const safeUrl =
    currentHref && currentHref.startsWith('http')
      ? currentHref.split('#')[0].split('?')[0]
      : 'https://YOUR_USERNAME.github.io/viral-video-studio/';

  return `<!-- Viral Video Studio Responsive Blogger Embed -->
<div style="position:relative;width:100%;max-width:1200px;margin:0 auto;border-radius:12px;overflow:hidden;border:1px solid #222633;background:#090b10;">
  <iframe
    src="${safeUrl}"
    title="Viral Video Studio — AI 9:16 Video Editor"
    style="width:100%;height:82vh;min-height:640px;border:0;display:block;"
    loading="lazy"
    allow="autoplay; clipboard-write"
    allowfullscreen>
  </iframe>
</div>`;
}
