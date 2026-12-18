// Local motion engine: free, offline image-to-video using ffmpeg camera moves.
// Great for previews and for running the app without any API key.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile, unlink } from 'node:fs/promises';
import { getPreset } from '../presets.js';

const FPS = 25;
const SIZES = {
  '16:9': [1280, 720],
  '9:16': [720, 1280],
  '1:1': [960, 960],
  '4:3': [960, 720],
  '3:4': [720, 960],
  '21:9': [1680, 720],
};
export const LOCAL_ASPECTS = Object.keys(SIZES);
export const LOCAL_DURATIONS = [3, 5, 8, 10];

const FONT = [
  '/usr/share/fonts/opentype/inter/Inter-SemiBold.otf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/System/Library/Fonts/Helvetica.ttc',
  'C:/Windows/Fonts/arialbd.ttf',
].find((f) => existsSync(f));

const PALETTES = [
  ['0x1a0b2e', '0x6a2c70', '0xf08a5d', '0x3b1e54'],
  ['0x0b132b', '0x1c2541', '0x3a506b', '0x5bc0be'],
  ['0x10002b', '0x5a189a', '0xe0aaff', '0x240046'],
  ['0x03045e', '0x0077b6', '0x90e0ef', '0x023e8a'],
  ['0x2b0f0e', '0x9d0208', '0xffba08', '0x370617'],
];

export function hasFfmpeg() {
  return new Promise((resolve) => {
    const p = spawn('ffmpeg', ['-version']);
    p.on('error', () => resolve(false));
    p.on('close', (code) => resolve(code === 0));
  });
}

function run(args) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', (e) => reject(new Error(`ffmpeg not available: ${e.message}`)));
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split('\n').slice(-3).join(' ') || `ffmpeg exited ${code}`))));
  });
}

function wrap(text, width = 26, maxLines = 6) {
  const words = text.replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > width) {
      if (line) lines.push(line);
      line = w;
    } else line = (line + ' ' + w).trim();
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] += '…';
  }
  return lines.join('\n');
}

/**
 * Render a clip.
 * @param {object} o
 * @param {string|null} o.imagePath  start image (null => animated title card from prompt)
 * @param {string} o.prompt
 * @param {string} o.presetId
 * @param {number} o.duration seconds
 * @param {string} o.aspect
 * @param {string} o.outPath
 */
export async function renderLocal({ imagePath, prompt, presetId, duration, aspect, outPath }) {
  const [W, H] = SIZES[aspect] || SIZES['16:9'];
  const D = Math.round(Math.max(1, Math.min(20, duration)) * FPS);
  const enc = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'];

  if (imagePath) {
    const m = getPreset(presetId).motion;
    const sub = (e) => e.replaceAll('D', String(D));
    // Upscale first so sub-pixel zoom steps stay smooth.
    const vf = [
      `scale=${W * 3}:${H * 3}:force_original_aspect_ratio=increase`,
      `crop=${W * 3}:${H * 3}`,
      `zoompan=z='${sub(m.z)}':x='${sub(m.x)}':y='${sub(m.y)}':d=${D}:s=${W}x${H}:fps=${FPS}`,
      `fade=t=in:st=0:d=0.4`,
      `fade=t=out:st=${(D / FPS - 0.4).toFixed(2)}:d=0.4`,
    ].join(',');
    await run(['-i', imagePath, '-vf', vf, '-frames:v', String(D), ...enc, outPath]);
    return;
  }

  // No image: animated gradient title card with the idea text.
  const pal = PALETTES[Math.floor(Math.random() * PALETTES.length)];
  const textFile = `${outPath}.txt`;
  await writeFile(textFile, wrap(prompt || 'Untitled idea', W > H ? 30 : 20));
  const fontSize = Math.round(Math.min(W, H) / 13);
  const font = FONT ? `fontfile='${FONT}':` : '';
  const vf = [
    `drawtext=${font}textfile='${textFile}':fontcolor=white:fontsize=${fontSize}:line_spacing=${Math.round(fontSize * 0.35)}` +
      `:x=(w-text_w)/2:y=(h-text_h)/2+20*(1-min(t\\,1)):alpha='min(1\\,t/0.8)':shadowcolor=black@0.4:shadowx=0:shadowy=4`,
    `fade=t=out:st=${(D / FPS - 0.5).toFixed(2)}:d=0.5`,
    'format=yuv420p',
  ].join(',');
  try {
    await run([
      '-f', 'lavfi',
      '-i', `gradients=s=${W}x${H}:c0=${pal[0]}:c1=${pal[1]}:c2=${pal[2]}:c3=${pal[3]}:n=4:speed=0.015:r=${FPS}`,
      '-vf', vf,
      '-frames:v', String(D),
      ...enc,
      outPath,
    ]);
  } finally {
    unlink(textFile).catch(() => {});
  }
}
