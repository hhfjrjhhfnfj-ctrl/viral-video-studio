/**
 * Audio extraction (16kHz mono PCM for Whisper), waveform peak analysis,
 * and WebAudio routing for preview + WebM MediaRecorder capture.
 */

const TARGET_SAMPLE_RATE = 16000;

/**
 * Decode a video/audio File or Blob and resample to 16kHz mono Float32Array.
 * Returns { hasAudio, pcm16k, audioBuffer, peaks }.
 */
export async function extractAudioData(fileOrBlob) {
  const arrayBuffer = await fileOrBlob.arrayBuffer();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    return { hasAudio: false, pcm16k: null, audioBuffer: null, peaks: [] };
  }

  const tempCtx = new AudioCtx();
  try {
    const decoded = await tempCtx.decodeAudioData(arrayBuffer.slice(0));
    const duration = decoded.duration;
    if (!duration || decoded.numberOfChannels === 0) {
      return { hasAudio: false, pcm16k: null, audioBuffer: null, peaks: [] };
    }

    const targetLength = Math.max(1, Math.ceil(duration * TARGET_SAMPLE_RATE));
    const offline = new OfflineAudioContext(1, targetLength, TARGET_SAMPLE_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);

    const rendered = await offline.startRendering();
    const pcm16k = rendered.getChannelData(0);
    const peaks = computeWaveformPeaks(pcm16k, 220);

    return {
      hasAudio: true,
      pcm16k,
      audioBuffer: decoded,
      peaks,
    };
  } catch {
    // Video has no audio track or unsupported audio codec
    return { hasAudio: false, pcm16k: null, audioBuffer: null, peaks: [] };
  } finally {
    await tempCtx.close().catch(() => {});
  }
}

/**
 * Downsample Float32Array PCM samples into normalized [0..1] amplitude peaks.
 */
export function computeWaveformPeaks(samples, bucketCount = 200) {
  if (!samples || samples.length === 0) return [];
  const step = Math.max(1, Math.floor(samples.length / bucketCount));
  const peaks = [];
  let globalMax = 0.001;

  for (let i = 0; i < samples.length; i += step) {
    let peak = 0;
    const end = Math.min(samples.length, i + step);
    for (let j = i; j < end; j++) {
      const abs = Math.abs(samples[j]);
      if (abs > peak) peak = abs;
    }
    if (peak > globalMax) globalMax = peak;
    peaks.push(peak);
  }

  return peaks.map((p) => p / globalMax);
}

/**
 * Routes <video> elements through WebAudio so both preview playback
 * and MediaRecorder WebM capture receive synchronized mixed audio.
 */
export class AudioMixer {
  constructor() {
    this.ctx = null;
    this.monitorGain = null;
    this.streamDest = null;
    this.sources = new WeakMap();
    this.muted = false;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.monitorGain = this.ctx.createGain();
      this.monitorGain.gain.value = this.muted ? 0 : 1;
      this.monitorGain.connect(this.ctx.destination);
      this.streamDest = this.ctx.createMediaStreamDestination();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  attachVideoElement(videoEl, initialVolume = 1) {
    this.ensureContext();
    let entry = this.sources.get(videoEl);
    if (!entry) {
      const source = this.ctx.createMediaElementSource(videoEl);
      const gain = this.ctx.createGain();
      gain.gain.value = initialVolume;
      source.connect(gain);
      gain.connect(this.monitorGain);
      gain.connect(this.streamDest);
      entry = { source, gain };
      this.sources.set(videoEl, entry);
    }
    return entry;
  }

  setElementVolume(videoEl, volume) {
    const entry = this.sources.get(videoEl);
    if (entry && this.ctx) {
      entry.gain.gain.setTargetAtTime(Math.max(0, Math.min(1, volume)), this.ctx.currentTime, 0.02);
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.monitorGain && this.ctx) {
      this.monitorGain.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.02);
    }
  }

  getCaptureAudioTracks() {
    this.ensureContext();
    return this.streamDest ? this.streamDest.stream.getAudioTracks() : [];
  }
}
