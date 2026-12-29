# neon-sign-pure

Animated neon sign generator — plain HTML/CSS/JS (no React). Exports static PNG, animated APNG and animated WebP stickers (128px, emoji-ready) via ffmpeg.wasm.

## Run locally

```sh
npm install
npm run dev
```

Then open http://localhost:5173/

Other commands: `npm run build` (outputs `dist/`), `npm run preview`, `npm run lint`.

## Deploy (Cloudflare Pages)

- Manual: `npm run build`, then drag the `dist/` folder into a Pages project (Assets upload).
- From git: set root directory to `NPX/neon-sign-pure`, build command `npm run build`, output directory `dist`.

No custom response headers needed — the WebP exporter uses the single-threaded `@ffmpeg/core` (loaded at runtime from jsDelivr CDN), not `core-mt`, so SharedArrayBuffer/cross-origin isolation is not required.

Notes:

- The FFmpeg core (~28 MB wasm) is fetched from `https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm` on first WebP export.
- Settings persist in the browser via localStorage (`neonSignConfig`) — copy the JSON config box to share presets.
