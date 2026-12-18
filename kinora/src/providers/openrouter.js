// OpenRouter provider: AI video generation + LLM prompt enhancement.
// Docs: https://openrouter.ai/docs/guides/overview/multimodal/video-generation

const ORIGIN = 'https://openrouter.ai';
const API = `${ORIGIN}/api/v1`;

// Models shown first in the picker (only those that exist in the live catalog are used).
const FEATURED = [
  'bytedance/seedance-2.0-fast',
  'alibaba/wan-3.0',
  'google/veo-3.1-lite',
  'minimax/hailuo-3',
  'x-ai/grok-imagine-video',
  'google/veo-3.1-fast',
  'bytedance/seedance-2.5',
  'runway/gen-4.5',
  'google/veo-3.1',
];

export function hasKey() {
  return Boolean(process.env.OPENROUTER_API_KEY);
}

function headers() {
  return {
    Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
    'Content-Type': 'application/json',
    'X-Title': 'Kinora',
  };
}

async function orFetch(url, init = {}) {
  // Only ever send the API key to OpenRouter itself.
  if (!url.startsWith(`${ORIGIN}/`) && !/^https:\/\/(eu|us)\.openrouter\.ai\//.test(url)) {
    throw new Error(`Refusing to send credentials to ${new URL(url).host}`);
  }
  const res = await fetch(url, { ...init, headers: { ...headers(), ...(init.headers || {}) }, redirect: 'manual' });
  return res;
}

async function errorText(res) {
  const body = await res.text();
  try {
    const j = JSON.parse(body);
    return j.error?.message || j.message || body;
  } catch {
    return body.slice(0, 300);
  }
}

// ---------- Model catalog ----------

let catalogCache = { at: 0, models: [] };

/** Rough $/second estimate for a model at a resolution, when pricing is per-second. */
function pricePerSecond(skus = {}, resolution, withAudio) {
  const res = (resolution || '').toLowerCase();
  const candidates = [];
  for (const [k, v] of Object.entries(skus)) {
    const n = Number(v);
    if (!Number.isFinite(n)) continue;
    let usd;
    if (k.startsWith('duration_seconds')) usd = n;
    else if (k.startsWith('cents_per_second_output') || k.startsWith('cents_per_video_output_second')) usd = n / 100;
    else continue;
    if (k.includes('input') || k.includes('reference') || k.includes('continuation') || k.includes('long_')) continue;
    candidates.push({ k, usd });
  }
  if (!candidates.length) return null;
  const audioOk = (k) => (withAudio ? !k.includes('without_audio') : !k.includes('with_audio') || k.includes('without_audio'));
  const pick =
    candidates.find((c) => res && c.k.endsWith(`_${res}`) && audioOk(c.k)) ||
    candidates.find((c) => !/_(\d+p|\dk)$/.test(c.k) && audioOk(c.k)) ||
    candidates.find((c) => audioOk(c.k)) ||
    candidates[0];
  return pick.usd;
}

function normalizeModel(m) {
  const required = m.required_input_modalities || [];
  return {
    id: m.id,
    name: (m.name || m.id).replace(/^[^:]+:\s*/, ''),
    durations: (m.supported_durations || []).filter((d) => d > 0),
    aspectRatios: m.supported_aspect_ratios || ['16:9'],
    resolutions: m.supported_resolutions || [],
    supportsImage: (m.supported_frame_images || []).includes('first_frame'),
    requiresImage: required.includes('image'),
    audio: m.generate_audio === true,
    pricing: m.pricing_skus || {},
    featured: FEATURED.indexOf(m.id),
  };
}

/** Video generation models (excludes upscalers, editors and avatar models). */
export async function listVideoModels() {
  if (Date.now() - catalogCache.at < 10 * 60_000 && catalogCache.models.length) return catalogCache.models;
  const res = await fetch(`${API}/videos/models`);
  if (!res.ok) throw new Error(`Could not load OpenRouter video models: ${res.status}`);
  const { data } = await res.json();
  const models = data
    .filter((m) => {
      const req = m.required_input_modalities || [];
      if (req.includes('video') || req.includes('audio')) return false;
      if (m.supported_tasks && !m.supported_tasks.includes('generate')) return false;
      return (m.supported_durations || []).some((d) => d > 0);
    })
    .map(normalizeModel)
    .sort((a, b) => {
      const fa = a.featured === -1 ? 999 : a.featured;
      const fb = b.featured === -1 ? 999 : b.featured;
      return fa - fb || a.name.localeCompare(b.name);
    })
    .map((m) => ({ ...m, featured: m.featured !== -1, estimate: (res, audio) => pricePerSecond(m.pricing, res, audio) }));
  catalogCache = { at: Date.now(), models };
  return models;
}

export function publicModel(m) {
  const { estimate, pricing, ...rest } = m;
  const perSecond = {};
  for (const r of m.resolutions.length ? m.resolutions : ['default']) perSecond[r] = estimate(r, false);
  return { ...rest, perSecond };
}

// ---------- Video jobs ----------

/** Pick the supported value closest to what the user asked for. */
function nearest(values, wanted) {
  if (!values?.length) return undefined;
  if (values.includes(wanted)) return wanted;
  if (typeof wanted === 'number') return values.reduce((a, b) => (Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a));
  return values[0];
}

export async function submitVideo(job) {
  const models = await listVideoModels();
  const model = models.find((m) => m.id === job.model);
  if (!model) throw new Error(`Unknown video model: ${job.model}`);
  if (model.requiresImage && !job.imageDataUrl) throw new Error(`${model.name} needs a start image.`);

  const resolution = model.resolutions.includes(job.resolution)
    ? job.resolution
    : nearest(model.resolutions, model.resolutions.includes('720p') ? '720p' : model.resolutions[0]);

  const body = {
    model: model.id,
    prompt: job.finalPrompt,
    duration: nearest(model.durations, job.duration),
    aspect_ratio: nearest(model.aspectRatios, job.aspect),
    ...(resolution ? { resolution } : {}),
    ...(model.audio ? { generate_audio: Boolean(job.audio) } : {}),
  };
  if (job.imageDataUrl && model.supportsImage) {
    body.frame_images = [{ type: 'image_url', image_url: { url: job.imageDataUrl }, frame_type: 'first_frame' }];
    delete body.aspect_ratio; // follow the image's framing
  }

  const res = await orFetch(`${API}/videos`, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`OpenRouter rejected the job (${res.status}): ${await errorText(res)}`);
  const data = await res.json();
  return {
    remoteId: data.id,
    pollingUrl: data.polling_url,
    applied: { duration: body.duration, aspect: body.aspect_ratio || 'from image', resolution },
  };
}

/** Returns { status, videoUrls?, cost?, error? } */
export async function pollVideo(pollingUrl) {
  const res = await orFetch(pollingUrl);
  if (!res.ok) throw new Error(`Polling failed (${res.status}): ${await errorText(res)}`);
  const d = await res.json();
  return {
    status: d.status,
    contentUrls: d.unsigned_urls || [],
    cost: d.usage?.cost,
    error: d.error ? d.error.message || JSON.stringify(d.error) : undefined,
  };
}

export async function downloadVideo(contentUrl) {
  const res = await orFetch(contentUrl);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${await errorText(res)}`);
  return Buffer.from(await res.arrayBuffer());
}

// ---------- Prompt enhancement ----------

const ENHANCE_SYSTEM = `You are a film director writing prompts for an AI video generator.
Turn the user's rough idea into ONE vivid, concrete shot description (60-110 words).
Describe: subject and action, setting, lighting, mood, lens/framing, and how things move over time.
If an image is provided, it is the FIRST FRAME: describe how that exact scene comes to life — do not invent a different scene.
If a camera move is requested, weave it in naturally.
Write only the prompt itself: no preamble, no quotes, no lists, no markdown.`;

export async function enhancePrompt({ idea, imageDataUrl, cameraHint, styleHint }) {
  const text = [
    `Idea: ${idea || '(none — base it on the image)'}`,
    cameraHint && `Camera move: ${cameraHint}`,
    styleHint && `Visual style: ${styleHint}`,
  ]
    .filter(Boolean)
    .join('\n');
  const content = imageDataUrl
    ? [{ type: 'image_url', image_url: { url: imageDataUrl } }, { type: 'text', text }]
    : text;

  const res = await orFetch(`${API}/chat/completions`, {
    method: 'POST',
    body: JSON.stringify({
      model: process.env.PROMPT_MODEL || 'anthropic/claude-haiku-5.5',
      max_tokens: 400,
      messages: [
        { role: 'system', content: ENHANCE_SYSTEM },
        { role: 'user', content },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Prompt enhancement failed (${res.status}): ${await errorText(res)}`);
  const data = await res.json();
  return (data.choices?.[0]?.message?.content || '').trim();
}
