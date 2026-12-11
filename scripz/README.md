# Scripz

Paste an Instagram, YouTube, X or Facebook link — or drop any video/audio file — and get the transcript, timestamps, SRT subtitles, a PDF and the original video.

Transcription runs **in the visitor's browser** (Whisper via [transformers.js](https://huggingface.co/docs/transformers.js), WebGPU when available, WebAssembly otherwise). There is no API key, no per-minute charge and no usage cap — the only cost is the visitor's own CPU/GPU time and a one-time model download that the browser caches.

## Downloads on macOS

Paste a public video link, choose a quality and click **Download video**. You can also download from the transcript view. The website opens a tab on the same Mac. The Mac handles extraction, merges video and audio when needed and checks the file before sending it to your browser. **Save again** works for 30 minutes. A standalone local link only fills in the form. It cannot start a download on its own.

The Mac helper uses [yt-dlp](https://github.com/yt-dlp/yt-dlp), Deno, FFmpeg and FFprobe. Use it for public videos you have permission to save. It handles individual videos, including supported embeds and direct media files. Private, protected, region-restricted or live content may be unavailable. A quality limit selects an available source and does not upscale the video.

### Run on another Mac

With [Homebrew](https://brew.sh) and Git installed, run these commands in Terminal. The two shallow checkouts keep the application code and its published web files separate.

```sh
brew install python yt-dlp ffmpeg deno
git clone --depth 1 --single-branch -b claude/scripz-domain-migration-nkjgg5 https://github.com/s-dot3/Sari.git Scripz-Mac
cd Scripz-Mac/scripz
git clone --depth 1 --single-branch -b gh-pages https://github.com/s-dot3/Sari.git web
SCRIPZ_BIN="$(brew --prefix)/bin" python3 mac_server.py
```

Keep Terminal running while downloading. Open [Scripz on this Mac](http://127.0.0.1:47831/Sari/) or use the public site. Control-C stops this foreground instance. The helper binds only to the loopback interface, checks request origins and does not import browser cookies. Temporary media goes in `~/Library/Caches/Scripz`. If a site changes its video format, update the tools with `brew upgrade yt-dlp deno ffmpeg`.

## Live site

The site is published from the `gh-pages` branch of this repository (GitHub Pages, "Deploy from a branch"):

- URL: `https://s-dot3.github.io/Sari/`
- Workflow: `.github/workflows/deploy-scripz.yml` runs on every push to `claude/scripz-domain-migration-nkjgg5` that touches `scripz/`. It typechecks, tests, builds, and force-pushes `dist/` to `gh-pages`; GitHub then redeploys the site within a minute or two.
- The `gh-pages` branch holds only build output. Never commit to it by hand.
- The build uses relative asset URLs, so renaming the repository (Settings → General → Repository name, e.g. `scripz`) moves the site to `https://s-dot3.github.io/scripz/` immediately, with no rebuild. Renaming and creating repositories are the two GitHub actions that cannot be done from a Claude session.

### Custom domain (e.g. scripz.io)

1. Buy the domain (as of Sept 2026 `scripz.io` and `scripz.co` were unregistered).
2. At the registrar, add DNS records for GitHub Pages: `A` records for the apex to `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`, and a `CNAME` for `www` to `s-dot3.github.io`.
3. In this repo, Settings → Secrets and variables → Actions → Variables: add `PAGES_CUSTOM_DOMAIN` = the domain. The next deploy writes a `CNAME` file and GitHub Pages picks it up automatically (enable "Enforce HTTPS" in Settings → Pages once the certificate is issued).

No code changes are needed: the build uses relative asset URLs.

## How it works

| Step | Where it runs | Notes |
| --- | --- | --- |
| Link → video URL | Supabase edge functions (`supabase/functions/fetch-*`) | Instagram / X / Facebook use RapidAPI + public mirrors; YouTube uses platform captions first. |
| Video → audio | Browser | The file is fetched directly from the platform CDN (they allow it) and decoded with the Web Audio API. |
| Audio → text | Browser (Web Worker) | `src/lib/whisper/` — Whisper base (default) or small, chunked with real timestamps. |
| Fallback | Supabase `transcribe-audio` | Only if the browser can't download/decode a video (e.g. YouTube without captions). Metered; can be switched off in the engine menu. |

The engine menu in the top-right lets a visitor pick the engine (on-device, or the metered cloud transcriber for slow phones), the on-device quality (Fastest = `whisper-tiny`, Balanced = `whisper-base`, Accurate = `whisper-small`), the spoken language, and whether the cloud fallback is allowed. Phones and Safari default to the tiny model on the CPU engine; desktop Chromium uses WebGPU. Settings live in `localStorage`.

YouTube order of routes: platform captions (with retries when the service is rate-limited) → public Piped mirrors (captions, including auto-generated) → mirror audio transcribed on-device → our own download + cloud transcriber → a clear message pointing at the file drop, which always works.

## Local development

```sh
cd scripz
npm install --ignore-scripts   # onnxruntime-node's postinstall is not needed for the web build
npm run dev                    # http://localhost:8080
npm run typecheck && npm test && npm run build
```

`npm run build` copies the ONNX Runtime WebAssembly files into `public/ort/` (git-ignored) and writes `dist/404.html` for SPA routing on GitHub Pages.

## Backend (link extraction)

The edge functions and their config live in `supabase/`. They currently run on the Supabase project that Lovable Cloud provisioned (`lqxaxkeknjxmkbhxktyh`, credentials in `.env` — the anon key is public by design). To move them to your own free Supabase project:

```sh
npm i -g supabase
supabase login
supabase link --project-ref <your-project-ref>
supabase secrets set RAPIDAPI_KEY=... YOUTUBE_RAPIDAPI_KEY=...
supabase functions deploy fetch-instagram fetch-twitter-video fetch-facebook fetch-youtube-transcript download-youtube-video transcribe-audio
```

Then update `VITE_SUPABASE_URL`, `VITE_SUPABASE_PROJECT_ID` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env` and push — the workflow rebuilds the site. (`transcribe-audio` and `telegram-webhook` still call Lovable's AI gateway and need `LOVABLE_API_KEY`; they are optional now.)
