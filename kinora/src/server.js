import express from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRESETS, STYLES, buildPrompt, getPreset, getStyle } from './presets.js';
import * as openrouter from './providers/openrouter.js';
import { renderLocal, hasFfmpeg, LOCAL_ASPECTS, LOCAL_DURATIONS } from './providers/local.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const OUTPUTS = path.join(DATA, 'outputs');
const UPLOADS = path.join(DATA, 'uploads');
const JOBS_FILE = path.join(DATA, 'jobs.json');

// Minimal .env loader (no extra dependency).
const envPath = path.join(ROOT, '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]] && m[2]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

await mkdir(OUTPUTS, { recursive: true });
await mkdir(UPLOADS, { recursive: true });
const FFMPEG = await hasFfmpeg();

// ---------- Job store ----------

/** @type {Map<string, any>} */
const jobs = new Map();
if (existsSync(JOBS_FILE)) {
  for (const j of JSON.parse(await readFile(JOBS_FILE, 'utf8'))) jobs.set(j.id, j);
}
let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => writeFile(JOBS_FILE, JSON.stringify([...jobs.values()], null, 2)).catch(console.error), 200);
}
function update(job, patch) {
  Object.assign(job, patch, { updatedAt: new Date().toISOString() });
  save();
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'expired']);

// ---------- Helpers ----------

const IMAGE_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;

async function saveImage(dataUrl, id) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/s.exec(dataUrl || '');
  if (!m) throw httpError(400, 'Image must be a PNG, JPEG or WebP.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_IMAGE_BYTES) throw httpError(413, 'Image is larger than 12 MB.');
  const file = `${id}.${IMAGE_TYPES[m[1]]}`;
  await writeFile(path.join(UPLOADS, file), buf);
  return file;
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function publicJob(j) {
  return {
    id: j.id,
    status: j.status,
    mode: j.mode,
    model: j.model,
    modelName: j.modelName,
    prompt: j.prompt,
    finalPrompt: j.finalPrompt,
    presetId: j.presetId,
    styleId: j.styleId,
    duration: j.duration,
    aspect: j.aspect,
    applied: j.applied,
    imageUrl: j.imageFile ? `/media/uploads/${j.imageFile}` : null,
    videoUrl: j.videoFile ? `/media/outputs/${j.videoFile}` : null,
    cost: j.cost,
    error: j.error,
    createdAt: j.createdAt,
    updatedAt: j.updatedAt,
  };
}

// ---------- Workers ----------

async function runLocalJob(job) {
  update(job, { status: 'in_progress' });
  const videoFile = `${job.id}.mp4`;
  try {
    await renderLocal({
      imagePath: job.imageFile ? path.join(UPLOADS, job.imageFile) : null,
      prompt: job.prompt,
      presetId: job.presetId,
      duration: job.duration,
      aspect: job.aspect,
      outPath: path.join(OUTPUTS, videoFile),
    });
    update(job, { status: 'completed', videoFile, cost: 0 });
  } catch (e) {
    update(job, { status: 'failed', error: e.message });
  }
}

async function pollRemoteJob(job) {
  if (TERMINAL.has(job.status)) return;
  try {
    const r = await openrouter.pollVideo(job.pollingUrl);
    if (r.status === 'completed') {
      const buf = await openrouter.downloadVideo(r.contentUrls[0]);
      const videoFile = `${job.id}.mp4`;
      await writeFile(path.join(OUTPUTS, videoFile), buf);
      update(job, { status: 'completed', videoFile, cost: r.cost });
      return;
    }
    if (TERMINAL.has(r.status)) {
      update(job, { status: r.status, error: r.error || `Job ${r.status}`, cost: r.cost });
      return;
    }
    if (r.status !== job.status) update(job, { status: r.status });
    job.pollErrors = 0;
  } catch (e) {
    job.pollErrors = (job.pollErrors || 0) + 1;
    console.warn(`[poll ${job.id}] ${e.message}`);
    if (job.pollErrors >= 8) return update(job, { status: 'failed', error: e.message });
  }
  setTimeout(() => pollRemoteJob(job), 8000);
}

// Resume polling for jobs that were running when the server stopped.
for (const job of jobs.values()) {
  if (TERMINAL.has(job.status)) continue;
  if (job.mode === 'openrouter' && job.pollingUrl && openrouter.hasKey()) pollRemoteJob(job);
  else update(job, { status: 'failed', error: 'Interrupted by a server restart.' });
}

// ---------- HTTP ----------

const app = express();
app.use(express.json({ limit: '20mb' }));
app.use(express.static(path.join(ROOT, 'public')));
app.use('/media/outputs', express.static(OUTPUTS));
app.use('/media/uploads', express.static(UPLOADS));

const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

app.get('/api/config', (req, res) => {
  res.json({
    openrouter: openrouter.hasKey(),
    ffmpeg: FFMPEG,
    presets: PRESETS.map(({ motion, ...p }) => p),
    styles: STYLES,
  });
});

app.get(
  '/api/models',
  wrap(async (req, res) => {
    const models = [];
    if (FFMPEG) {
      models.push({
        id: 'local',
        name: 'Kinora Motion (local)',
        local: true,
        featured: true,
        durations: LOCAL_DURATIONS,
        aspectRatios: LOCAL_ASPECTS,
        resolutions: [],
        supportsImage: true,
        requiresImage: false,
        audio: false,
        perSecond: { default: 0 },
      });
    }
    let error;
    if (openrouter.hasKey()) {
      try {
        models.push(...(await openrouter.listVideoModels()).map(openrouter.publicModel));
      } catch (e) {
        error = e.message;
      }
    }
    res.json({ models, error });
  }),
);

app.post(
  '/api/enhance',
  wrap(async (req, res) => {
    if (!openrouter.hasKey()) throw httpError(400, 'Add OPENROUTER_API_KEY to .env to use prompt enhancement.');
    const { idea, image, presetId, styleId } = req.body || {};
    if (!idea?.trim() && !image) throw httpError(400, 'Write an idea or add an image first.');
    const prompt = await openrouter.enhancePrompt({
      idea: idea?.trim(),
      imageDataUrl: image || null,
      cameraHint: presetId && presetId !== 'auto' ? getPreset(presetId).prompt : '',
      styleHint: styleId && styleId !== 'none' ? getStyle(styleId).prompt : '',
    });
    res.json({ prompt });
  }),
);

app.post(
  '/api/generate',
  wrap(async (req, res) => {
    const { prompt = '', image, presetId = 'auto', styleId = 'none', model = 'local', aspect = '16:9', resolution, audio = false } =
      req.body || {};
    const duration = Number(req.body?.duration) || 5;
    if (!prompt.trim() && !image) throw httpError(400, 'Describe your idea or upload an image.');
    if (prompt.length > 2000) throw httpError(400, 'Prompt is too long (2000 characters max).');

    const id = randomUUID().slice(0, 8) + Date.now().toString(36);
    const job = {
      id,
      status: 'pending',
      mode: model === 'local' ? 'local' : 'openrouter',
      model,
      modelName: model === 'local' ? 'Kinora Motion' : model,
      prompt: prompt.trim(),
      presetId,
      styleId,
      duration,
      aspect,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    job.finalPrompt = buildPrompt({ prompt: job.prompt, presetId, styleId });
    if (image) job.imageFile = await saveImage(image, id);

    if (job.mode === 'local') {
      if (!FFMPEG) throw httpError(400, 'ffmpeg is not installed, so the local engine is unavailable.');
      jobs.set(id, job);
      save();
      runLocalJob(job);
    } else {
      if (!openrouter.hasKey()) throw httpError(400, 'Add OPENROUTER_API_KEY to .env to use AI video models.');
      if (!job.finalPrompt) job.finalPrompt = 'Bring this image to life with natural, cinematic motion.';
      const models = await openrouter.listVideoModels();
      job.modelName = models.find((m) => m.id === model)?.name || model;
      const r = await openrouter.submitVideo({ ...job, imageDataUrl: image || null, resolution, audio });
      Object.assign(job, { remoteId: r.remoteId, pollingUrl: r.pollingUrl, applied: r.applied });
      jobs.set(id, job);
      save();
      setTimeout(() => pollRemoteJob(job), 5000);
    }
    res.status(202).json(publicJob(job));
  }),
);

app.get('/api/jobs', (req, res) => {
  res.json([...jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(publicJob));
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Not found' });
  res.json(publicJob(job));
});

app.delete(
  '/api/jobs/:id',
  wrap(async (req, res) => {
    const job = jobs.get(req.params.id);
    if (!job) return res.status(404).json({ error: 'Not found' });
    jobs.delete(job.id);
    save();
    for (const f of [job.videoFile && path.join(OUTPUTS, job.videoFile), job.imageFile && path.join(UPLOADS, job.imageFile)]) {
      if (f) await unlink(f).catch(() => {});
    }
    res.json({ ok: true });
  }),
);

app.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || 'Something went wrong' });
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`\n  🎬 Kinora is running at http://localhost:${PORT}`);
  console.log(`     OpenRouter AI video: ${openrouter.hasKey() ? 'enabled' : 'disabled (set OPENROUTER_API_KEY in .env)'}`);
  console.log(`     Local motion engine: ${FFMPEG ? 'enabled' : 'disabled (install ffmpeg)'}\n`);
});
