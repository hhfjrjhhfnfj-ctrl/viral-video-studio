/**
 * AI B-Roll Finder:
 * 1. In-browser transcript scene/keyword extraction (zero server / zero API key)
 * 2. Keyless open-source / public-domain video search via Wikimedia Commons & Internet Archive
 * 3. CORS-safe Blob fetching so remote B-roll renders onto Canvas without tainting WebM export
 */

const STOPWORDS = new Set([
  'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i', 'it', 'for',
  'not', 'on', 'with', 'he', 'as', 'you', 'do', 'at', 'this', 'but', 'his', 'by',
  'from', 'they', 'we', 'say', 'her', 'she', 'or', 'an', 'will', 'my', 'one', 'all',
  'would', 'there', 'their', 'what', 'so', 'up', 'out', 'if', 'about', 'who', 'get',
  'which', 'go', 'me', 'when', 'make', 'can', 'like', 'time', 'no', 'just', 'him',
  'know', 'take', 'into', 'year', 'your', 'good', 'some', 'could', 'them', 'see',
  'other', 'than', 'then', 'now', 'look', 'only', 'come', 'its', 'over', 'think',
  'also', 'back', 'after', 'use', 'two', 'how', 'our', 'work', 'first', 'well',
  'way', 'even', 'new', 'want', 'because', 'any', 'these', 'give', 'day', 'most',
  'us', 'is', 'are', 'was', 'were', 'been', 'being', 'has', 'had', 'did', 'does',
  'very', 'really', 'actually', 'going', 'things', 'thing', 'right', 'here', 'more',
]);

// Maps abstract spoken concepts to concrete visual B-roll search terms
const VISUAL_CONCEPT_MAP = {
  ai: 'computer technology',
  artificial: 'robot technology',
  code: 'computer programming',
  coding: 'computer programming',
  software: 'computer screen',
  app: 'smartphone technology',
  phone: 'smartphone',
  internet: 'network digital',
  money: 'business finance',
  profit: 'business chart',
  business: 'office meeting',
  startup: 'office workspace',
  success: 'mountain summit',
  travel: 'airplane clouds',
  flight: 'airplane sky',
  city: 'city skyline',
  traffic: 'city traffic',
  nature: 'forest mountains',
  ocean: 'ocean waves',
  sea: 'ocean waves',
  water: 'water river',
  space: 'space galaxy',
  planet: 'earth space',
  stars: 'night sky stars',
  fitness: 'running workout',
  workout: 'exercise fitness',
  health: 'healthy nature',
  food: 'cooking kitchen',
  music: 'concert studio',
  video: 'camera filming',
  viral: 'social media phone',
  fire: 'fire flames',
  storm: 'lightning storm',
  car: 'driving highway',
  speed: 'highway timelapse',
};

/**
 * Analyze Whisper caption segments and suggest timestamped visual B-roll queries.
 * @param {Array<{start:number, end:number, text:string}>} captions
 * @returns {Array<{query:string, label:string, start:number}>}
 */
export function extractBrollSuggestions(captions) {
  if (!Array.isArray(captions) || captions.length === 0) return [];

  const suggestions = [];
  const seenQueries = new Set();

  for (const seg of captions) {
    const tokens = (seg.text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !STOPWORDS.has(w));

    if (tokens.length === 0) continue;

    let chosenQuery = '';
    for (const tok of tokens) {
      if (VISUAL_CONCEPT_MAP[tok]) {
        chosenQuery = VISUAL_CONCEPT_MAP[tok];
        break;
      }
    }

    if (!chosenQuery) {
      // Fall back to top 1-2 meaningful content words
      chosenQuery = tokens.slice(0, 2).join(' ');
    }

    if (chosenQuery && !seenQueries.has(chosenQuery)) {
      seenQueries.add(chosenQuery);
      suggestions.push({
        query: chosenQuery,
        label: chosenQuery,
        start: Math.max(0, Number(seg.start) || 0),
      });
    }

    if (suggestions.length >= 8) break;
  }

  return suggestions;
}

const searchCache = new Map();

function stripHtml(raw) {
  return String(raw || '').replace(/<[^>]*>/g, '').trim();
}

async function fetchJsonSafe(url) {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (!ct.includes('json')) {
    throw new Error('Unexpected non-JSON response');
  }
  return res.json();
}

/**
 * Search Wikimedia Commons for open-license WebM/MP4 video clips.
 */
async function searchWikimedia(query) {
  const cleanQ = query.trim();
  if (!cleanQ) return [];

  const url =
    `https://commons.wikimedia.org/w/api.php?action=query&generator=search` +
    `&gsrnamespace=6&gsrsearch=${encodeURIComponent(`${cleanQ} webm`)}` +
    `&gsrlimit=8&prop=videoinfo|imageinfo&viprop=url|size|mime|extmetadata&iiprop=url&iiurlwidth=320&origin=*&format=json`;

  const data = await fetchJsonSafe(url);
  if (data?.error) return [];

  const pages = Object.values(data?.query?.pages || {});
  const items = [];

  for (const page of pages) {
    const info = page?.videoinfo?.[0];
    if (!info?.url) continue;
    const mime = (info.mime || '').toLowerCase();
    if (!mime.startsWith('video/')) continue;
    // Skip huge files (>65MB) so browser downloads stay fast
    if (info.size && info.size > 65 * 1024 * 1024) continue;

    const cleanUrl = info.url.split('?')[0];
    const thumbUrl = page?.imageinfo?.[0]?.thumburl || '';
    const title = (page.title || 'Wikimedia Clip').replace(/^File:/i, '').replace(/\.[^.]+$/, '').replace(/_/g, ' ');
    const license = stripHtml(info.extmetadata?.LicenseShortName?.value) || 'CC / Open';

    items.push({
      id: `wm_${page.pageid}`,
      title,
      videoUrl: cleanUrl,
      thumbUrl,
      duration: Number(info.duration) || 0,
      sizeMB: info.size ? (info.size / (1024 * 1024)).toFixed(1) : '?',
      source: 'Wikimedia',
      license,
      corsImportable: true,
    });
  }

  return items;
}

/**
 * Search Internet Archive public-domain movies/stock clips.
 */
async function searchInternetArchive(query) {
  const cleanQ = query.trim();
  if (!cleanQ) return [];

  const qExpr = `(${cleanQ}) AND mediatype:movies`;
  const searchUrl =
    `https://archive.org/advancedsearch.php?q=${encodeURIComponent(qExpr)}` +
    `&fl[]=identifier,title,downloads&sort[]=downloads+desc&rows=6&output=json`;

  const data = await fetchJsonSafe(searchUrl);
  const docs = data?.response?.docs || [];

  const results = await Promise.all(
    docs.slice(0, 5).map(async (doc) => {
      try {
        const meta = await fetchJsonSafe(`https://archive.org/metadata/${encodeURIComponent(doc.identifier)}/files`);
        const files = Array.isArray(meta?.result) ? meta.result : [];

        // Find a reasonably sized MP4 or WebM derivative
        const videoFile = files
          .filter((f) => {
            const name = (f.name || '').toLowerCase();
            const size = Number(f.size) || 0;
            return (name.endsWith('.mp4') || name.endsWith('.webm')) && size > 10000 && size < 55 * 1024 * 1024;
          })
          .sort((a, b) => (Number(a.size) || 0) - (Number(b.size) || 0))[0];

        if (!videoFile) return null;

        const sizeNum = Number(videoFile.size) || 0;
        const durNum = Number(videoFile.length) || 0;

        return {
          id: `ia_${doc.identifier}`,
          title: stripHtml(doc.title || doc.identifier),
          videoUrl: `https://archive.org/download/${encodeURIComponent(doc.identifier)}/${encodeURIComponent(videoFile.name)}`,
          thumbUrl: `https://archive.org/services/img/${encodeURIComponent(doc.identifier)}`,
          duration: durNum,
          sizeMB: sizeNum ? (sizeNum / (1024 * 1024)).toFixed(1) : '?',
          source: 'Internet Archive',
          license: 'Public Domain / Open',
          corsImportable: false,
        };
      } catch {
        return null;
      }
    }),
  );

  return results.filter(Boolean);
}

/**
 * Unified keyless B-roll search across selected open-source providers.
 */
export async function searchOpenBroll(query, source = 'all') {
  const key = `${source}::${query.trim().toLowerCase()}`;
  if (searchCache.has(key)) {
    return searchCache.get(key);
  }

  const tasks = [];
  if (source === 'all' || source === 'wikimedia') {
    tasks.push(searchWikimedia(query).catch(() => []));
  }
  if (source === 'all' || source === 'archive') {
    tasks.push(searchInternetArchive(query).catch(() => []));
  }

  const batches = await Promise.all(tasks);
  const combined = batches.flat();
  if (combined.length > 0) {
    searchCache.set(key, combined);
  }
  return combined;
}

/**
 * Fetch remote video with CORS into a local Blob URL so Canvas rendering
 * and WebM captureStream never hit SecurityError (tainted canvas).
 */
export async function fetchVideoAsBlobUrl(url) {
  const res = await fetch(url, { mode: 'cors' });
  if (!res.ok) {
    throw new Error(`Could not download clip (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  if (!blob.type.startsWith('video/') && blob.size < 1024) {
    throw new Error('Remote server did not return a valid video file.');
  }
  return URL.createObjectURL(blob);
}
