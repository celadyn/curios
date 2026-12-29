import UPNG from 'upng-js';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import { computeTimeline, drawFrame } from './render.js';

const ffmpeg = new FFmpeg();
let ffmpegLoaded = false;

const triggerDownload = (blob, filename) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

export const downloadPng = (canvas) => {
  const link = document.createElement('a');
  link.download = 'neon-sign.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
};

// Renders every animation frame. size = 'native' keeps the canvas dimensions;
// a number renders a square output that contain-fits the canvas aspect ratio.
const renderFrames = async (project, size, onFrame) => {
  const tl = computeTimeline(project);
  const { width, height } = project.canvas;
  const outW = size === 'native' ? width : size;
  const outH = size === 'native' ? height : size;
  const scale = size === 'native' ? 1 : Math.min(size / width, size / height);
  const dw = Math.round(width * scale);
  const dh = Math.round(height * scale);

  const mainCanvas = document.createElement('canvas');
  mainCanvas.width = width;
  mainCanvas.height = height;
  const mainCtx = mainCanvas.getContext('2d', { willReadFrequently: true });
  if (!mainCtx) throw new Error('Canvas 2D context unavailable');

  const exportCanvas = document.createElement('canvas');
  exportCanvas.width = outW;
  exportCanvas.height = outH;
  const exportCtx = exportCanvas.getContext('2d', { willReadFrequently: true });
  if (!exportCtx) throw new Error('Canvas 2D context unavailable');

  for (let i = 0; i < tl.totalFrames; i++) {
    drawFrame(mainCtx, project, i, tl);
    exportCtx.clearRect(0, 0, outW, outH);
    exportCtx.drawImage(mainCanvas, (outW - dw) / 2, (outH - dh) / 2, dw, dh);
    if (onFrame) await onFrame(exportCtx, i, tl.totalFrames);
  }
  return tl.totalFrames;
};

export const exportAnimatedApng = async (project, size) => {
  const frames = [];
  const delays = [];
  let outW = 0;
  let outH = 0;

  await renderFrames(project, size, (exportCtx) => {
    outW = exportCtx.canvas.width;
    outH = exportCtx.canvas.height;
    const imageData = exportCtx.getImageData(0, 0, outW, outH);
    frames.push(imageData.data.buffer);
    delays.push(project.global.animationSpeed);
  });

  const pngBuffer = UPNG.encode(frames, outW, outH, 256, delays);
  triggerDownload(new Blob([pngBuffer], { type: 'image/png' }), 'neon-sign-animated.png');
};

// ---- ZIP (store method; PNG data is already compressed) ---------------------

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

const crc32 = (buf) => {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
};

const makeZip = (files) => {
  const enc = new TextEncoder();
  const chunks = [];
  const centrals = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(10, dosTime, true);
    head.setUint16(12, dosDate, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, f.data.length, true);
    head.setUint32(22, f.data.length, true);
    head.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(head.buffer), name, f.data);

    const cdir = new DataView(new ArrayBuffer(46));
    cdir.setUint32(0, 0x02014b50, true);
    cdir.setUint16(4, 20, true);
    cdir.setUint16(6, 20, true);
    cdir.setUint16(12, dosTime, true);
    cdir.setUint16(14, dosDate, true);
    cdir.setUint32(16, crc, true);
    cdir.setUint32(20, f.data.length, true);
    cdir.setUint32(24, f.data.length, true);
    cdir.setUint16(28, name.length, true);
    cdir.setUint32(42, offset, true);
    centrals.push(new Uint8Array(cdir.buffer), name);
    offset += 30 + name.length + f.data.length;
  }

  const cdStart = offset;
  const cdBytes = centrals.reduce((a, c) => a + c.length, 0);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, files.length, true);
  eocd.setUint16(10, files.length, true);
  eocd.setUint32(12, cdBytes, true);
  eocd.setUint32(16, cdStart, true);
  return new Blob([...chunks, ...centrals, new Uint8Array(eocd.buffer)], { type: 'application/zip' });
};

export const exportFramesZip = async (project, size, onStatus) => {
  const files = [];
  await renderFrames(project, size, async (exportCtx, i, total) => {
    if (onStatus) onStatus(`Rendering frame ${i + 1}/${total}...`);
    const blob = await new Promise((res) => exportCtx.canvas.toBlob(res, 'image/png'));
    const pad = Math.max(3, String(total).length);
    files.push({ name: `frame${String(i).padStart(pad, '0')}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
  });
  if (onStatus) onStatus('Zipping...');
  triggerDownload(makeZip(files), 'neon-sign-frames.zip');
};

// ---- WebP -------------------------------------------------------------------

const loadFfmpeg = async (onStatus) => {
  if (ffmpegLoaded) return true;

  onStatus('Loading FFmpeg (CDN)...');

  const baseURL = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm';

  try {
    await ffmpeg.load({
      coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
      wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
    });
    ffmpegLoaded = true;
    return true;
  } catch (error) {
    console.error('Failed to load FFmpeg:', error);
    onStatus('Error loading FFmpeg');
    return false;
  }
};

export const exportAnimatedWebP = async (project, size, onStatus) => {
  onStatus('Initializing encoder...');

  const isLoaded = await loadFfmpeg(onStatus);
  if (!isLoaded) return;

  const writtenFiles = [];

  try {
    onStatus('Rendering frames...');

    await renderFrames(project, size, async (exportCtx, i, total) => {
      const blob = await new Promise((resolve) => exportCtx.canvas.toBlob(resolve, 'image/png'));
      const buffer = await blob.arrayBuffer();
      const pad = Math.max(3, String(total).length);
      const filename = `frame${String(i).padStart(pad, '0')}.png`;
      await ffmpeg.writeFile(filename, new Uint8Array(buffer));
      writtenFiles.push(filename);
    });

    onStatus('Encoding WebP...');

    // -y: overwrite output.webp if a previous run left it behind
    // -loop 0: Infinite loop, -lossless 0: lossy (file size), -q:v 75: quality
    const fps = Math.round(1000 / project.global.animationSpeed);
    const pad = Math.max(3, String(writtenFiles.length).length);
    const exitCode = await ffmpeg.exec([
      '-y',
      '-framerate', `${fps}`,
      '-i', `frame%0${pad}d.png`,
      '-loop', '0',
      '-c:v', 'libwebp',
      '-lossless', '0',
      '-q:v', '75',
      '-preset', 'default',
      'output.webp',
    ]);
    if (exitCode !== 0) throw new Error(`FFmpeg exited with code ${exitCode}`);
    writtenFiles.push('output.webp');

    const data = await ffmpeg.readFile('output.webp');
    triggerDownload(new Blob([data.buffer], { type: 'image/webp' }), 'neon-sign-sticker.webp');

    onStatus('');
  } catch (error) {
    console.error('Error exporting WebP:', error);
    alert('Export failed. Check console.');
    onStatus('');
  } finally {
    for (const filename of writtenFiles) {
      await ffmpeg.deleteFile(filename).catch(() => {});
    }
  }
};
