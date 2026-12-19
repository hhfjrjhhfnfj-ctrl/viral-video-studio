/**
 * Central state store and utility helpers for Viral Video Studio.
 */

export function uid(prefix = 'id') {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function formatTime(seconds, showTenths = true) {
  const s = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const tenths = Math.floor((s % 1) * 10);
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return showTenths ? `${mm}:${ss}.${tenths}` : `${mm}:${ss}`;
}

export function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

export function createInitialState() {
  return {
    mainVideo: {
      file: null,
      name: '',
      url: '',
      duration: 0,
      width: 0,
      height: 0,
      hasAudio: false,
      audioBuffer: null,
      waveformPeaks: [],
      trimStart: 0,
      trimEnd: 0,
    },
    playback: {
      currentTime: 0,
      playing: false,
      muted: false,
      safeZone: false,
      exporting: false,
    },
    framing: {
      mode: 'cover', // 'cover' | 'blur' | 'solid'
      zoom: 1,
      panX: 0,
      panY: 0,
      colorGrade: 'none', // 'none' | 'vibrant' | 'cinema' | 'bw'
      progressBar: true,
    },
    captionStyle: {
      enabled: true,
      preset: 'hormozi', // 'hormozi' | 'pill' | 'neon' | 'clean'
      position: 'bottom', // 'bottom' | 'middle' | 'top'
      fontSize: 54,
      accentColor: '#facc15',
    },
    /** @type {Array<{id:string, start:number, end:number, text:string, words?:Array<{text:string, start:number, end:number}>}>} */
    captions: [],
    /** @type {Array<{id:string, name:string, url:string, duration:number, source:string, videoEl:HTMLVideoElement}>} */
    brollBin: [],
    /** @type {Array<{id:string, binId:string, name:string, start:number, duration:number, layout:'full'|'split'|'pip', volume:number}>} */
    brollTracks: [],
    selectedBrollTrackId: null,
    timelineZoom: 55, // pixels per second
  };
}
