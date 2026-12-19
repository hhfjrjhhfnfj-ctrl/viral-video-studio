/**
 * Open-source in-browser Whisper English captioning via Transformers.js.
 * Runs 100% client-side on WebGPU or WebAssembly — no backend or paid APIs.
 */

import { uid } from './state.js';

const TRANSFORMERS_CDNS = [
  'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.4.0/dist/transformers.min.js',
  'https://esm.sh/@huggingface/transformers@3.4.0',
];

let transformersMod = null;
const pipelineCache = new Map();

async function loadTransformers() {
  if (transformersMod) return transformersMod;
  let lastErr = null;
  for (const url of TRANSFORMERS_CDNS) {
    try {
      const mod = await import(url);
      if (mod?.pipeline) {
        mod.env.allowLocalModels = false;
        if (!globalThis.crossOriginIsolated && mod.env?.backends?.onnx?.wasm) {
          mod.env.backends.onnx.wasm.numThreads = 1;
        }
        transformersMod = mod;
        return mod;
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(`Failed to load Transformers.js: ${lastErr?.message || 'network error'}`);
}

export async function detectWhisperBackend() {
  try {
    if (typeof navigator !== 'undefined' && navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) return 'webgpu';
    }
  } catch {
    // Fallback to WASM
  }
  return 'wasm';
}

async function getWhisperPipeline(modelId, onProgress, forceDevice = null) {
  const cacheKey = `${modelId}::${forceDevice || 'auto'}`;
  if (pipelineCache.has(cacheKey)) {
    return pipelineCache.get(cacheKey);
  }

  const { pipeline } = await loadTransformers();
  const preferredDevice = forceDevice || (await detectWhisperBackend());

  const progress_callback = (info) => {
    if (!onProgress || !info) return;
    if (info.status === 'progress' && typeof info.progress === 'number') {
      onProgress({
        phase: 'download',
        pct: Math.round(info.progress),
        text: `Downloading ${info.file || 'Whisper model'} (${Math.round(info.progress)}%)`,
      });
    } else if (info.status === 'ready') {
      onProgress({ phase: 'ready', pct: 100, text: 'Model ready, transcribing...' });
    }
  };

  let asr;
  let actualDevice = preferredDevice;
  try {
    asr = await pipeline('automatic-speech-recognition', modelId, {
      device: preferredDevice,
      progress_callback,
    });
  } catch {
    actualDevice = 'wasm';
    asr = await pipeline('automatic-speech-recognition', modelId, {
      device: 'wasm',
      progress_callback,
    });
  }

  const entry = { asr, device: actualDevice };
  pipelineCache.set(cacheKey, entry);
  return entry;
}

/**
 * Group Whisper chunks (word-level or sentence-level) into short punchy
 * viral vertical-video caption segments (max 4 words or 2.8s).
 */
export function buildCaptionSegments(whisperOutput, fallbackDuration = 5) {
  const rawChunks = Array.isArray(whisperOutput?.chunks) ? whisperOutput.chunks : [];
  const chunks = rawChunks.filter((c) => (c?.text || '').trim().length > 0);
  if (chunks.length === 0) {
    const rawText = (whisperOutput?.text || '').trim();
    if (!rawText) return [];
    return splitTextEvenlyIntoSegments(rawText, 0, Math.max(1, fallbackDuration));
  }

  // Detect whether chunks are word-level (1-2 tokens each) or phrase-level
  const avgWords = chunks.reduce((sum, c) => sum + c.text.trim().split(/\s+/).length, 0) / chunks.length;

  if (avgWords <= 1.6) {
    return groupWordChunks(chunks, fallbackDuration);
  }

  // Phrase-level chunks: break long phrases into 4-word caption cards with interpolated word timings
  const segments = [];
  for (const chunk of chunks) {
    const text = (chunk.text || '').trim();
    if (!text) continue;
    const start = Math.max(0, Number(chunk.timestamp?.[0]) || 0);
    const end = Math.max(start + 0.4, Number(chunk.timestamp?.[1]) || start + 2.2);
    segments.push(...splitTextEvenlyIntoSegments(text, start, end));
  }
  return segments;
}

function groupWordChunks(wordChunks, fallbackDuration) {
  const segments = [];
  let bucket = [];

  const flush = () => {
    if (bucket.length === 0) return;
    const first = bucket[0];
    const last = bucket[bucket.length - 1];
    const words = bucket.map((w) => ({
      text: w.text,
      start: w.start,
      end: w.end,
    }));
    segments.push({
      id: uid('cap'),
      start: Number(first.start.toFixed(2)),
      end: Number(Math.max(first.start + 0.35, last.end).toFixed(2)),
      text: bucket.map((w) => w.text).join(' '),
      words,
    });
    bucket = [];
  };

  for (let i = 0; i < wordChunks.length; i++) {
    const c = wordChunks[i];
    const wordText = (c.text || '').trim();
    if (!wordText) continue;

    const prevEnd = bucket.length ? bucket[bucket.length - 1].end : 0;
    const start = Math.max(0, Number(c.timestamp?.[0] ?? prevEnd));
    let end = Number(c.timestamp?.[1] ?? start + 0.35);
    if (!Number.isFinite(end) || end <= start) {
      end = Math.min(fallbackDuration, start + 0.35);
    }

    bucket.push({ text: wordText, start, end });

    const elapsed = end - bucket[0].start;
    const endsSentence = /[.!?]$/.test(wordText);
    const endsPause = /[,;:]$/.test(wordText) && bucket.length >= 2;

    if (bucket.length >= 4 || elapsed >= 2.6 || endsSentence || endsPause) {
      flush();
    }
  }
  flush();
  return segments;
}

function splitTextEvenlyIntoSegments(text, start, end) {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const totalDur = Math.max(0.5, end - start);
  const perWord = totalDur / words.length;
  const segments = [];

  for (let i = 0; i < words.length; i += 4) {
    const slice = words.slice(i, i + 4);
    const segStart = start + i * perWord;
    const segEnd = start + (i + slice.length) * perWord;
    const timedWords = slice.map((w, idx) => ({
      text: w,
      start: Number((segStart + idx * perWord).toFixed(2)),
      end: Number((segStart + (idx + 1) * perWord).toFixed(2)),
    }));
    segments.push({
      id: uid('cap'),
      start: Number(segStart.toFixed(2)),
      end: Number(Math.max(segStart + 0.4, segEnd).toFixed(2)),
      text: slice.join(' '),
      words: timedWords,
    });
  }
  return segments;
}

/**
 * Run Whisper English ASR on 16kHz mono PCM Float32Array.
 */
export async function transcribeEnglishAudio(pcm16k, { modelId = 'Xenova/whisper-tiny.en', duration = 10, onProgress } = {}) {
  if (!pcm16k || pcm16k.length === 0) {
    throw new Error('No audio track found in video.');
  }

  onProgress?.({ phase: 'init', pct: 5, text: `Loading ${modelId}...` });
  let { asr, device } = await getWhisperPipeline(modelId, onProgress);

  onProgress?.({ phase: 'transcribe', pct: 75, text: `Transcribing English audio (${device.toUpperCase()})...` });

  const runInfer = async (pipelineFn) => {
    try {
      return await pipelineFn(pcm16k, {
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: 'word',
      });
    } catch {
      return await pipelineFn(pcm16k, {
        chunk_length_s: 30,
        stride_length_s: 5,
        return_timestamps: true,
      });
    }
  };

  let result;
  try {
    result = await runInfer(asr);
  } catch (err) {
    if (device !== 'wasm') {
      onProgress?.({ phase: 'init', pct: 45, text: 'Retrying Whisper on WASM backend...' });
      ({ asr } = await getWhisperPipeline(modelId, onProgress, 'wasm'));
      result = await runInfer(asr);
    } else {
      throw err;
    }
  }

  onProgress?.({ phase: 'done', pct: 100, text: 'Captions generated!' });
  return buildCaptionSegments(result, duration);
}
