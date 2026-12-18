const $ = (sel) => document.querySelector(sel);
const state = {
  image: null, // data URL
  presetId: 'auto',
  styleId: 'none',
  models: [],
  polling: new Map(),
};

const RES_LABEL = { default: 'Standard' };

// ---------- API ----------

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function showError(msg) {
  const el = $('#error');
  el.textContent = msg || '';
  el.hidden = !msg;
}

// ---------- Image input ----------

/** Downscale large images in the browser to keep uploads fast. */
function loadImage(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return reject(new Error('Please use a PNG, JPEG or WebP image.'));
    const img = new Image();
    img.onload = () => {
      const max = 1920;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', 0.92));
    };
    img.onerror = () => reject(new Error('Could not read that image.'));
    img.src = URL.createObjectURL(file);
  });
}

async function setImage(file) {
  try {
    showError('');
    state.image = file ? await loadImage(file) : null;
  } catch (e) {
    showError(e.message);
    state.image = null;
  }
  $('#preview').src = state.image || '';
  $('#preview').hidden = !state.image;
  $('#clearImage').hidden = !state.image;
  $('#dzEmpty').hidden = Boolean(state.image);
  renderModelOptions();
}

function setupDropzone() {
  const dz = $('#dropzone');
  const input = $('#file');
  dz.addEventListener('click', (e) => {
    if (e.target.closest('#clearImage')) return;
    input.click();
  });
  dz.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && input.click());
  input.addEventListener('change', () => input.files[0] && setImage(input.files[0]));
  dz.addEventListener('dragover', (e) => (e.preventDefault(), dz.classList.add('drag')));
  dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('drag');
    const f = e.dataTransfer.files[0];
    if (f) setImage(f);
  });
  document.addEventListener('paste', (e) => {
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (item) setImage(item.getAsFile());
  });
  $('#clearImage').addEventListener('click', (e) => {
    e.stopPropagation();
    input.value = '';
    setImage(null);
  });
}

// ---------- Presets & styles ----------

function renderPresets(presets) {
  const grid = $('#presets');
  grid.innerHTML = '';
  for (const p of presets) {
    const b = document.createElement('button');
    b.className = 'preset' + (p.id === state.presetId ? ' active' : '');
    b.title = p.description;
    b.innerHTML = `<span class="emoji">${p.emoji}</span><span></span>`;
    b.lastChild.textContent = p.name;
    b.onclick = () => {
      state.presetId = p.id;
      grid.querySelectorAll('.preset').forEach((el) => el.classList.toggle('active', el === b));
    };
    b.dataset.id = p.id;
    grid.append(b);
  }
}

function renderStyles(styles) {
  const box = $('#styles');
  box.innerHTML = '';
  for (const s of styles) {
    const b = document.createElement('button');
    b.className = 'chip' + (s.id === state.styleId ? ' active' : '');
    b.textContent = s.name;
    b.dataset.id = s.id;
    b.onclick = () => {
      state.styleId = s.id;
      box.querySelectorAll('.chip').forEach((el) => el.classList.toggle('active', el === b));
    };
    box.append(b);
  }
}

// ---------- Model & options ----------

function currentModel() {
  return state.models.find((m) => m.id === $('#model').value);
}

function fillSelect(sel, values, label = (v) => v, preferred) {
  const prev = sel.value;
  sel.innerHTML = '';
  for (const v of values) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = label(v);
    sel.append(o);
  }
  const want = [prev, preferred].find((v) => v != null && values.map(String).includes(String(v)));
  if (want != null) sel.value = want;
  sel.disabled = values.length <= 1;
}

function renderModelOptions() {
  const sel = $('#model');
  const prev = sel.value;
  sel.innerHTML = '';
  const groups = [
    ['Free', state.models.filter((m) => m.local)],
    ['Recommended AI models', state.models.filter((m) => !m.local && m.featured)],
    ['More AI models', state.models.filter((m) => !m.local && !m.featured)],
  ];
  for (const [label, list] of groups) {
    if (!list.length) continue;
    const g = document.createElement('optgroup');
    g.label = label;
    for (const m of list) {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.name + (m.requiresImage && !state.image ? ' (needs image)' : '');
      g.append(o);
    }
    sel.append(g);
  }
  if (state.models.some((m) => m.id === prev)) sel.value = prev;
  renderModelSettings();
}

function renderModelSettings() {
  const m = currentModel();
  if (!m) return;
  fillSelect($('#duration'), m.durations, (d) => `${d}s`, 5);
  fillSelect($('#aspect'), state.image && !m.local ? ['from image'] : m.aspectRatios, (a) => a, '16:9');
  const res = m.resolutions.length ? m.resolutions : ['default'];
  fillSelect($('#resolution'), res, (r) => RES_LABEL[r] || r, '720p');
  $('#audioRow').hidden = !m.audio;

  const hints = [];
  if (m.local) hints.push(state.image ? 'Animates your image with the chosen camera move. Runs on your machine.' : 'Without an image, makes an animated title card. Add an image, or pick an AI model for real scenes.');
  else {
    if (state.image && !m.supportsImage) hints.push('⚠ This model ignores start images.');
    if (m.requiresImage && !state.image) hints.push('⚠ This model needs a start image.');
    if (!hints.length) hints.push(state.image ? 'Your image becomes the first frame.' : 'Generates a scene from your idea.');
  }
  $('#modelHint').textContent = hints.join(' ');
  renderEstimate();
}

function renderEstimate() {
  const m = currentModel();
  if (!m) return;
  if (m.local) return ($('#estimate').textContent = 'Free · usually renders in a few seconds');
  const perSec = m.perSecond?.[$('#resolution').value] ?? m.perSecond?.default;
  const secs = Number($('#duration').value);
  $('#estimate').textContent =
    perSec != null
      ? `≈ $${(perSec * secs).toFixed(2)} on OpenRouter · takes 1–5 min`
      : 'Billed by OpenRouter (token-priced model) · takes 1–5 min';
}

// ---------- Enhance & generate ----------

async function enhance() {
  const btn = $('#enhance');
  showError('');
  btn.disabled = true;
  btn.textContent = '✨ Thinking…';
  try {
    const { prompt } = await api('/api/enhance', {
      method: 'POST',
      body: { idea: $('#prompt').value, image: state.image, presetId: state.presetId, styleId: state.styleId },
    });
    $('#prompt').value = prompt;
  } catch (e) {
    showError(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Enhance';
  }
}

async function generate() {
  const m = currentModel();
  showError('');
  if (!m) return showError('No video engine available. See the README to set one up.');
  if (!$('#prompt').value.trim() && !state.image) return showError('Describe your idea or add an image.');
  if (m.requiresImage && !state.image) return showError(`${m.name} needs a start image.`);
  if (!m.local) {
    const est = $('#estimate').textContent.match(/\$[\d.]+/)?.[0];
    if (!confirm(`Generate with ${m.name}${est ? ` for about ${est}` : ''}? This is billed to your OpenRouter account.`)) return;
  }

  const btn = $('#generate');
  btn.disabled = true;
  btn.textContent = 'Submitting…';
  try {
    const aspect = $('#aspect').value;
    const job = await api('/api/generate', {
      method: 'POST',
      body: {
        prompt: $('#prompt').value,
        image: state.image,
        presetId: state.presetId,
        styleId: state.styleId,
        model: m.id,
        duration: Number($('#duration').value),
        aspect: aspect === 'from image' ? '16:9' : aspect,
        resolution: $('#resolution').value === 'default' ? undefined : $('#resolution').value,
        audio: $('#audio').checked,
      },
    });
    upsertCard(job, true);
    watch(job.id);
  } catch (e) {
    showError(e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Generate video';
  }
}

// ---------- Gallery ----------

const STATUS_TEXT = {
  pending: 'Queued…',
  in_progress: 'Generating…',
  failed: 'Failed',
  cancelled: 'Cancelled',
  expired: 'Timed out',
};

function upsertCard(job, prepend = false) {
  const gallery = $('#gallery');
  let card = gallery.querySelector(`[data-id="${job.id}"]`);
  if (!card) {
    card = $('#cardTpl').content.firstElementChild.cloneNode(true);
    card.dataset.id = job.id;
    card.querySelector('.delete').onclick = () => removeJob(job.id);
    prepend ? gallery.prepend(card) : gallery.append(card);
  }
  card.querySelector('.reuse').onclick = () => reuse(job);
  card.querySelector('.card-prompt').textContent = job.prompt || '(image only)';

  const tags = card.querySelector('.tags');
  tags.innerHTML = '';
  const preset = state.presets?.find((p) => p.id === job.presetId);
  for (const t of [job.modelName, `${job.applied?.duration ?? job.duration}s`, preset && preset.id !== 'auto' && preset.name, job.cost ? `$${job.cost.toFixed(2)}` : null]) {
    if (!t) continue;
    const s = document.createElement('span');
    s.className = 'tag';
    s.textContent = t;
    tags.append(s);
  }

  const media = card.querySelector('.media');
  const dl = card.querySelector('.download');
  if (job.status === 'completed' && job.videoUrl) {
    if (!media.querySelector('video')) {
      media.innerHTML = '';
      const v = document.createElement('video');
      Object.assign(v, { src: job.videoUrl, controls: true, loop: true, muted: true, playsInline: true, autoplay: true });
      media.append(v);
    }
    dl.href = job.videoUrl;
    dl.hidden = false;
  } else {
    dl.hidden = true;
    let progress = media.querySelector('.progress');
    if (!progress) {
      media.innerHTML = '<div class="progress"><div class="spinner"></div><span class="progress-text"></span></div>';
      progress = media.querySelector('.progress');
    }
    if (job.imageUrl && !media.querySelector('img.thumb')) {
      const img = document.createElement('img');
      img.className = 'thumb';
      img.src = job.imageUrl;
      media.prepend(img);
    }
    const failed = ['failed', 'cancelled', 'expired'].includes(job.status);
    progress.classList.toggle('failed', failed);
    progress.querySelector('.spinner').hidden = failed;
    progress.querySelector('.progress-text').textContent = failed
      ? `${STATUS_TEXT[job.status]}: ${job.error || ''}`
      : STATUS_TEXT[job.status] || job.status;
  }
  updateEmpty();
}

function updateEmpty() {
  const n = $('#gallery').children.length;
  $('#emptyGallery').hidden = n > 0;
  $('#count').textContent = n ? `${n} video${n === 1 ? '' : 's'}` : '';
}

function watch(id) {
  if (state.polling.has(id)) return;
  const tick = async () => {
    try {
      const job = await api(`/api/jobs/${id}`);
      upsertCard(job);
      if (['completed', 'failed', 'cancelled', 'expired'].includes(job.status)) return state.polling.delete(id);
    } catch {
      /* transient — retry */
    }
    state.polling.set(id, setTimeout(tick, 3000));
  };
  state.polling.set(id, setTimeout(tick, 1500));
}

async function removeJob(id) {
  if (!confirm('Delete this video?')) return;
  await api(`/api/jobs/${id}`, { method: 'DELETE' }).catch((e) => showError(e.message));
  clearTimeout(state.polling.get(id));
  state.polling.delete(id);
  $(`#gallery [data-id="${id}"]`)?.remove();
  updateEmpty();
}

async function reuse(job) {
  $('#prompt').value = job.prompt || '';
  state.presetId = job.presetId;
  state.styleId = job.styleId;
  document.querySelectorAll('.preset').forEach((b) => b.classList.toggle('active', b.dataset.id === job.presetId));
  document.querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', b.dataset.id === job.styleId));
  if (job.imageUrl) {
    const blob = await fetch(job.imageUrl).then((r) => r.blob());
    await setImage(new File([blob], 'image', { type: blob.type }));
  }
  if (state.models.some((m) => m.id === job.model)) {
    $('#model').value = job.model;
    renderModelSettings();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------- Boot ----------

async function init() {
  setupDropzone();
  $('#enhance').onclick = enhance;
  $('#generate').onclick = generate;
  $('#model').onchange = renderModelSettings;
  $('#duration').onchange = renderEstimate;
  $('#resolution').onchange = renderEstimate;

  const cfg = await api('/api/config');
  state.presets = cfg.presets;
  renderPresets(cfg.presets);
  renderStyles(cfg.styles);
  $('#status').innerHTML = `
    <span class="pill ${cfg.openrouter ? 'on' : ''}">${cfg.openrouter ? '● AI models' : '○ AI models off'}</span>
    <span class="pill ${cfg.ffmpeg ? 'on' : ''}">${cfg.ffmpeg ? '● Local engine' : '○ Local engine off'}</span>`;
  $('#enhance').hidden = !cfg.openrouter;

  const { models, error } = await api('/api/models');
  state.models = models;
  if (error) showError(error);
  renderModelOptions();

  const jobs = await api('/api/jobs');
  for (const j of jobs) {
    upsertCard(j);
    if (!['completed', 'failed', 'cancelled', 'expired'].includes(j.status)) watch(j.id);
  }
  updateEmpty();
}

init().catch((e) => showError(e.message));
