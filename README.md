# Viral Video Studio

A free, open-source, 100% browser-based **AI 9:16 Vertical Video Editor** designed for YouTube Shorts, Instagram Reels, and TikTok. Built with pure static ES modules—zero build step, zero paid APIs, and zero API keys required.

## Features

1. **Upload Local Videos** — Drag-and-drop or browse MP4, WebM, and MOV videos locally (nothing is uploaded to external servers), plus a built-in synthetic **Demo Clip** generator for instant testing.
2. **Automatic English Captions (Open-Source Whisper)** — Runs `Xenova/whisper-tiny.en` or `Xenova/whisper-base.en` directly in your browser via `@huggingface/transformers` (WebGPU with automatic WebAssembly fallback). Includes word-level timing, editable transcript cards, 4 viral caption presets (`Hormozi Pop`, `Dark Pill`, `Neon Glow`, `Minimal Clean`), and `.SRT` export.
3. **AI B-Roll Finder (Zero API Keys)** — Extracts visual scene keywords from your transcript in-browser and searches open-license footage on **Wikimedia Commons** and **Internet Archive** via CORS, then downloads clips into local Blob URLs for taint-free rendering.
4. **B-Roll Upload & Overlay** — Upload your own local B-roll videos or place AI-found clips on the `V2 B-Roll` timeline track with **Full 9:16 Cutaway**, **Split Screen (Top/Bottom)**, and **Picture-in-Picture** layouts plus audio mix control.
5. **Vertical 9:16 Editing** — `Cover (Fill 9:16)`, `Fit + Blurred Background`, and `Fit + Dark Studio BG` framing modes with Zoom, Pan X/Y, color grade presets, Reels/Shorts safe-zone guides, and a top retention progress bar.
6. **Real-Time Canvas Preview & Multi-Track Timeline** — Interactive scrubbing ruler, V1 trim handles, audio waveform visualization, draggable/resizable V2 B-roll clips, and clickable T1 caption blocks.
7. **WebM Export** — Renders composited 9:16 video + mixed WebAudio tracks in `720×1280` or `1080×1920` via `canvas.captureStream()` + `MediaRecorder` (`VP9`/`VP8` + `Opus`) with progress tracking and instant download.
8. **Mobile-Friendly Dark Studio UI** — Responsive layout with dedicated bottom tab navigation on mobile viewports (`<= 960px`).

---

## Project Structure

```text
viral-video-studio/
├── index.html          # Main studio interface
├── styles.css          # Dark responsive studio stylesheet
├── BLOGGER_EMBED.html  # Ready-to-paste Blogger embed snippet
├── LICENSE             # MIT License
├── README.md           # Documentation & deployment guide
└── js/
    ├── app.js          # Application controller & UI bindings
    ├── audio.js        # 16kHz PCM extraction, waveform peaks, WebAudio mixer
    ├── broll.js        # Transcript keyword extractor & Wikimedia/Archive search
    ├── compositor.js   # 9:16 Canvas compositor & animated caption renderer
    ├── exporter.js     # WebM MediaRecorder exporter, SRT exporter, demo clip
    ├── state.js        # Central project state & formatting helpers
    ├── timeline.js     # Interactive multi-track timeline & pointer gestures
    └── whisper.js      # In-browser Transformers.js Whisper ASR runner
```

---

## Installation & Running Locally

Because the app uses native ES modules (`<script type="module">`), serve it over HTTP/HTTPS (opening `file://` directly is blocked by browser CORS module rules).

### Option 1: Python (Built-in)
```bash
cd viral-video-studio
python3 -m http.server 8080
```
Open `http://localhost:8080` in Chrome, Edge, Firefox, or mobile Chrome.

### Option 2: Node.js (`pnpm dlx`)
```bash
cd viral-video-studio
pnpm dlx serve . -l 8080
```

---

## Deploying to GitHub Pages (Free HTTPS Hosting)

1. Create a new GitHub repository (e.g., `viral-video-studio`).
2. Push the contents of `viral-video-studio/` to the `main` branch:
   ```bash
   cd viral-video-studio
   git init
   git add .
   git commit -m "Initial commit: Viral Video Studio"
   git branch -M main
   git remote add origin https://github.com/YOUR_USERNAME/viral-video-studio.git
   git push -u origin main
   ```
3. In your GitHub repository, go to **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**, select `main` and `/ (root)`, then click **Save**.
5. After ~1 minute, your live editor will be available at `https://YOUR_USERNAME.github.io/viral-video-studio/`.

---

## Embedding in Blogger

Blogger posts support responsive HTML embeds pointing to your HTTPS GitHub Pages deployment:

1. Deploy `viral-video-studio/` to GitHub Pages (steps above).
2. Open your Blogger dashboard → **Pages** (or **Posts**) → **New Page**.
3. Switch the editor from **Compose view** to **HTML view**.
4. Paste the contents of [`BLOGGER_EMBED.html`](./BLOGGER_EMBED.html) (or click **`</> Embed`** inside the live app to copy a pre-filled snippet):
   ```html
   <div style="position:relative;width:100%;max-width:1280px;margin:0 auto;border-radius:14px;overflow:hidden;border:1px solid #222633;background:#090b10;">
     <iframe
       src="https://YOUR_USERNAME.github.io/viral-video-studio/"
       title="Viral Video Studio — AI 9:16 Video Editor"
       style="width:100%;height:84vh;min-height:660px;border:0;display:block;"
       loading="lazy"
       allow="autoplay; clipboard-write"
       allowfullscreen>
     </iframe>
   </div>
   ```
5. Click **Publish**.

---

## Security & Privacy Notes

- **Zero API Keys Required**: Open-source Whisper models are downloaded from Hugging Face CDN directly into your browser cache; AI B-roll search uses keyless public APIs (Wikimedia Commons and Internet Archive).
- **Local Media Processing**: Uploaded user videos never leave your device.
- **Browser Compatibility**: Best experienced in Chromium-based browsers (Chrome, Edge, Brave, Android Chrome) or Firefox for full WebM (`VP9/VP8` + `Opus`) `MediaRecorder` and WebGPU/WASM support.
