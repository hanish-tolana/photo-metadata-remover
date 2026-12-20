import { initFx, capsule, countUp, haptic, reducedMotion } from './fx.js';
import { analyze, scrub, LOSSLESS_FORMATS, formatBytes } from './scrub.js';
import { makeZip } from './zip.js';
import { pickTags, placeTags } from './tags.js';

initFx();

if (location.protocol === 'app:') document.documentElement.classList.add('is-desktop');
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

const $ = (sel) => document.querySelector(sel);
const els = {
  lens: $('#lens'),
  file: $('#file'),
  choose: $('#choose'),
  navChoose: $('#nav-choose'),
  section: $('#results-section'),
  results: $('#results'),
  summary: $('#summary'),
  statPhotos: $('#stat-photos'),
  statPhotosWord: $('#stat-photos-word'),
  statRemoved: $('#stat-removed'),
  breakdown: $('#breakdown'),
  bar: $('#action-bar'),
  barCount: $('#action-count'),
  downloadAll: $('#download-all'),
  downloadAllLabel: $('#download-all-label'),
  shareAll: $('#share-all'),
  clear: $('#clear'),
  template: $('#photo-template'),
  optIcc: $('#opt-icc'),
  optOrientation: $('#opt-orientation'),
  optSuffix: $('#opt-suffix'),
  optionsSummary: $('#options-summary'),
};

const MIME = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
const EXT = { jpeg: '.jpg', png: '.png', webp: '.webp', gif: '.gif' };
const CATEGORY_WORDS = {
  location: 'location',
  people: 'names',
  device: 'device details',
  time: 'dates',
  text: 'hidden text',
  software: 'app info',
  hidden: 'hidden extras',
};
const CATEGORY_TITLES = {
  location: 'Location',
  people: 'Names',
  device: 'Device',
  time: 'Dates',
  text: 'Text',
  software: 'Apps',
  hidden: 'Extras',
};
const ICONS = {
  location: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  people: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5"/>',
  device: '<rect x="3" y="7" width="18" height="13" rx="3"/><path d="M8.5 7l1.2-2.2h4.6L15.5 7"/><circle cx="12" cy="13.5" r="3.5"/>',
  time: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  text: '<path d="M5 6.5h14M12 6.5V19M9 19h6"/>',
  software: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M10 9.5L7.5 12l2.5 2.5M14 9.5l2.5 2.5-2.5 2.5"/>',
  hidden: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 16l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
  more: '<circle cx="6" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18" cy="12" r="1.3"/>',
};
const svg = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ICONS.hidden}</svg>`;
const wide = matchMedia('(min-width: 761px)');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Browsers refuse vibration before the person has interacted with the page (and log an error).
const tick = (ms) => {
  if (navigator.userActivation?.hasBeenActive ?? true) haptic(ms);
};
const SPRING = getComputedStyle(document.documentElement).getPropertyValue('--spring').trim() || 'cubic-bezier(0.34, 1.4, 0.5, 1)';

// ---------------------------------------------------------------- settings

const SETTINGS_KEY = 'pixelhush:settings';
const settings = { keepColorProfile: true, keepOrientation: true, suffix: true };
try {
  Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'));
} catch {
  /* ignore broken settings */
}
els.optIcc.checked = settings.keepColorProfile;
els.optOrientation.checked = settings.keepOrientation;
els.optSuffix.checked = settings.suffix;
updateOptionsSummary();

for (const [el, key] of [
  [els.optIcc, 'keepColorProfile'],
  [els.optOrientation, 'keepOrientation'],
  [els.optSuffix, 'suffix'],
]) {
  el.addEventListener('change', async () => {
    settings[key] = el.checked;
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* storage may be unavailable */
    }
    updateOptionsSummary();
    const live = items.filter((i) => i.original);
    for (const item of live) {
      // One damaged file must not stop the others from getting the new setting.
      try {
        await processItem(item);
      } catch (err) {
        item.error = err?.message || String(err);
      }
      if (items.includes(item)) renderItem(item);
      else item.needsRender = true; // removed meanwhile: drawn again if the removal is undone
    }
    updateSummary();
    // Keeps a pending Undo on screen.
    if (live.length && !pendingUndo) capsule.show(`Updated ${live.length} ${live.length === 1 ? 'photo' : 'photos'}`, { tone: 'ok' });
  });
}

function updateOptionsSummary() {
  const kept = [settings.keepColorProfile && 'colors', settings.keepOrientation && 'rotation'].filter(Boolean);
  els.optionsSummary.textContent = kept.length ? `Keeping ${kept.join(' & ')}` : 'Removing everything';
}

// ---------------------------------------------------------------- state

/** @type {Array<any>} */
const items = [];
let nextId = 1;
const canShareFiles = (() => {
  try {
    return !!navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array(1)], 'x.jpg', { type: 'image/jpeg' })] });
  } catch {
    return false;
  }
})();

// ---------------------------------------------------------------- input

const openPicker = () => els.file.click();
els.choose.addEventListener('click', (e) => {
  e.stopPropagation();
  openPicker();
});
els.navChoose.addEventListener('click', openPicker);
els.lens.addEventListener('click', (e) => {
  if (!(e.target instanceof Element) || !e.target.closest('button, a, input')) openPicker();
});
els.file.addEventListener('change', () => {
  addFiles(els.file.files);
  els.file.value = '';
});

let dragDepth = 0;
const setDragging = (on) => {
  els.lens.classList.toggle('dragging', on);
  document.body.classList.toggle('dragging', on);
};
document.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  setDragging(true);
});
document.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
document.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) setDragging(false);
});
document.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  setDragging(false);
  addFiles(e.dataTransfer.files);
});
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    e.preventDefault();
    addFiles(files);
  }
});

function hasFiles(e) {
  return [...(e.dataTransfer?.types || [])].includes('Files');
}

function looksLikeImage(file) {
  return file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|heic|heif|avif|tiff?|bmp)$/i.test(file.name);
}

async function addFiles(fileList) {
  const files = [...fileList];
  const images = files.filter(looksLikeImage);
  if (files.length && !images.length) {
    capsule.show('Those files are not photos or images', { tone: 'warn' });
    return;
  }
  const skipped = files.length - images.length;
  els.section.hidden = false;
  document.body.classList.add('has-photos');

  const added = images.map((file) => {
    const item = {
      id: nextId++,
      name: file.name || `pasted-image${EXT[file.type.split('/')[1]] || '.png'}`,
      type: file.type,
      file,
      original: null,
      li: null,
      played: false,
    };
    items.push(item);
    item.li = createCard(item);
    els.results.append(item.li);
    return item;
  });
  showBar();
  updateSummary();
  if (added.length) requestAnimationFrame(() => els.section.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' }));

  for (const [n, item] of added.entries()) {
    // Photos removed meanwhile are still processed (Undo can bring them back). Progress must not
    // replace the Undo capsule, also when only some of the photos were removed.
    if (added.length > 1 && items.includes(item) && !pendingUndo) capsule.show(`Scanning ${n + 1} of ${added.length}`, { progress: n / added.length, sticky: true });
    try {
      item.original = new Uint8Array(await item.file.arrayBuffer());
      await processItem(item);
    } catch (err) {
      item.error = err?.message || String(err);
    }
    delete item.file;
    if (!items.includes(item)) {
      item.needsRender = true; // drawn if the removal is undone
      continue;
    }
    renderItem(item);
    updateSummary();
  }
  const stillThere = added.filter((i) => items.includes(i));
  if ((added.length > 1 || skipped) && stillThere.length && !pendingUndo) {
    const ok = stillThere.filter((i) => !i.error).length;
    let text = `${ok} ${ok === 1 ? 'photo' : 'photos'} cleaned`;
    if (skipped) text += ` · skipped ${skipped} non-image ${skipped === 1 ? 'file' : 'files'}`;
    capsule.show(text, { tone: skipped || ok < stillThere.length ? 'warn' : 'ok' });
  }
}

// ---------------------------------------------------------------- processing

async function processItem(item) {
  item.error = null;
  if (!item.original.length) throw new Error('This file is empty.');
  const report = analyze(item.original);
  item.report = report;
  const opts = { keepColorProfile: settings.keepColorProfile, keepOrientation: settings.keepOrientation };

  if (LOSSLESS_FORMATS.has(report.format)) {
    item.output = scrub(item.original, opts);
    item.mode = 'lossless';
    item.outType = MIME[report.format];
    item.outName = outputName(item.name, EXT[report.format]);
  } else {
    const toJpeg = report.format === 'heic' || report.format === 'avif' || /hei[cf]|avif/i.test(item.type);
    const blob = new Blob([item.original], { type: item.type || 'application/octet-stream' });
    item.output = await reencode(blob, toJpeg ? 'image/jpeg' : 'image/png', report.format);
    item.mode = 'converted';
    item.outType = toJpeg ? 'image/jpeg' : 'image/png';
    item.outName = outputName(item.name, toJpeg ? '.jpg' : '.png');
  }
  item.after = analyze(item.output);
  item.verified = item.after.findings.length === 0;
  item.removed = item.verified ? report.findings.length : Math.max(0, report.findings.length - item.after.findings.length);
}

async function reencode(blob, type, format) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    if (format === 'heic') {
      throw new Error('This browser cannot open HEIC photos. Try Safari, or share the photo as JPEG from your phone first.');
    }
    throw new Error('This browser cannot open this image type.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (type === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const out = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.92));
  if (!out) throw new Error('This image is too large for your browser to convert.');
  return new Uint8Array(await out.arrayBuffer());
}

function outputName(name, ext) {
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const keepExt = dot > 0 && ext && name.slice(dot).toLowerCase().replace('jpeg', 'jpg') === ext;
  const finalExt = keepExt ? name.slice(dot) : ext;
  return `${base}${settings.suffix ? '-clean' : ''}${finalExt}`;
}

// ---------------------------------------------------------------- cards

function createCard(item) {
  const li = els.template.content.firstElementChild.cloneNode(true);
  const q = (s) => li.querySelector(s);
  q('.photo-name').textContent = item.name;
  setStatus(li, 'Scanning…', 'accent');
  q('.dl').disabled = true;
  q('.findings-wrap').open = wide.matches || reducedMotion();
  q('.dl').addEventListener('click', () => downloadItem(item));
  q('.share').addEventListener('click', () => shareItems([item]));
  q('.remove').addEventListener('click', () => removeItems([item]));
  const stage = q('.stage');
  stage.setAttribute('aria-label', `${item.name}. Press and hold, or hold the Space key, to see what was removed.`);
  stage.setAttribute('aria-pressed', 'false');
  stage.classList.add('waiting');
  bindHold(item, stage);
  q('.stage-img').addEventListener('load', (e) => fitStage(stage, e.currentTarget));
  return li;
}

function setStatus(li, text, kind) {
  const s = li.querySelector('.status');
  s.textContent = text;
  s.className = `status chip ${kind}`;
}

/** The stage follows the photo's shape, within limits, so little gets cropped. */
function fitStage(stage, img) {
  if (!img.naturalWidth || !img.naturalHeight) return;
  // Wide cards stay at least square so the whole photo, seal included, fits on screen.
  const min = stage.clientWidth > 480 ? 1.1 : 0.8;
  const r = Math.min(1.9, Math.max(min, img.naturalWidth / img.naturalHeight));
  stage.style.aspectRatio = r.toFixed(4);
}

function renderItem(item) {
  const li = item.li;
  const q = (s) => li.querySelector(s);
  const stage = q('.stage');
  const img = q('.stage-img');
  const findingsEl = q('.findings');
  const blocksEl = q('.blocks');
  const meta = q('.photo-meta');
  findingsEl.replaceChildren();
  blocksEl.replaceChildren();
  stage.classList.remove('waiting');
  item.needsRender = false;

  if (item.error) {
    setStatus(li, 'Could not clean', 'danger');
    meta.textContent = '';
    q('.stage-error').hidden = false;
    q('.stage-error-text').textContent = item.error;
    stage.classList.add('failed');
    stage.removeAttribute('role');
    stage.removeAttribute('aria-pressed');
    stage.setAttribute('aria-label', `${item.name}: could not be cleaned`);
    stage.tabIndex = -1;
    q('.dl').disabled = true;
    q('.share').hidden = true;
    q('.tech').hidden = true;
    q('.findings-wrap').hidden = true;
    return;
  }
  // A photo that failed before (e.g. too large to convert) can succeed after an option change.
  if (stage.classList.contains('failed')) {
    q('.stage-error').hidden = true;
    stage.classList.remove('failed');
    stage.setAttribute('role', 'button');
    stage.setAttribute('aria-pressed', 'false');
    stage.setAttribute('aria-label', `${item.name}. Press and hold, or hold the Space key, to see what was removed.`);
    stage.tabIndex = 0;
    q('.findings-wrap').hidden = false;
  }

  if (item.url) URL.revokeObjectURL(item.url);
  item.url = URL.createObjectURL(new Blob([item.output], { type: item.outType }));
  img.src = item.url;
  img.alt = `Preview of ${item.name}`;

  const findings = item.report.findings;
  const format = (item.report.format || 'image').toUpperCase();
  const sizes = `${formatBytes(item.original.length)} → ${formatBytes(item.output.length)}`;
  if (item.mode === 'converted') {
    setStatus(li, 'Converted', item.verified ? 'ok' : 'warn');
    meta.textContent = `${format} · ${sizes} · saved as a new ${item.outType === 'image/jpeg' ? 'JPEG' : 'PNG'} without hidden data`;
  } else if (!item.verified) {
    setStatus(li, 'Check result', 'warn');
    meta.textContent = `${format} · ${sizes}`;
  } else if (findings.length) {
    setStatus(li, `Cleaned · ${findings.length} removed`, 'ok');
    meta.textContent = `${format} · ${sizes} · picture unchanged`;
  } else {
    setStatus(li, 'Nothing hidden found', 'accent');
    meta.textContent = `${format} · ${sizes}`;
  }

  const count = q('.findings-count');
  count.textContent = String(findings.length);
  count.className = `findings-count chip ${findings.some((f) => f.severity === 'high') ? 'danger' : findings.length ? 'warn' : 'ok'}`;
  q('.findings-title').textContent = findings.length ? 'Hidden data found' : 'No hidden data';
  for (const f of findings) findingsEl.append(findingRow(f, item.verified));
  if (!findings.length) {
    const none = document.createElement('li');
    none.className = 'finding none';
    none.textContent =
      item.mode === 'converted' ? 'No readable hidden data found, but the file was re-saved to be safe.' : 'This file had no location, device or personal data in it.';
    findingsEl.append(none);
  }

  const kept = [];
  if (item.report.hasIcc && settings.keepColorProfile) kept.push('color profile');
  if (item.report.orientation !== 1 && settings.keepOrientation) kept.push('rotation flag');
  for (const b of item.report.blocks) {
    const row = document.createElement('li');
    row.textContent = `Removed: ${b.name} (${formatBytes(b.size)})`;
    blocksEl.append(row);
  }
  if (kept.length) {
    const row = document.createElement('li');
    row.textContent = `Kept: ${kept.join(', ')} (no personal data)`;
    blocksEl.append(row);
  }
  if (item.verified && findings.length) {
    const row = document.createElement('li');
    row.textContent = 'Checked the cleaned file again: no hidden data left.';
    blocksEl.append(row);
  }
  if (!blocksEl.children.length) {
    const row = document.createElement('li');
    row.textContent = item.mode === 'converted' ? 'The picture was decoded and saved again, which drops all metadata.' : 'No metadata blocks were found.';
    blocksEl.append(row);
  }
  q('.tech').hidden = false;
  q('.dl').disabled = false;
  q('.share').hidden = !canShareFiles;

  // Glass tags over the photo, one per finding (the full list stays beside it).
  const wasRevealed = item.revealed;
  item.tags = pickTags(findings).map((t) => ({ ...t, el: makeTag(t) }));
  q('.tags').replaceChildren(...item.tags.map((t) => t.el));
  item.laidOut = false;
  stage.classList.toggle('has-findings', findings.length > 0);
  q('.seal').classList.toggle('neutral', findings.length === 0);
  q('.seal-text').textContent = findings.length ? 'Clean' : 'Nothing hidden';
  if (!findings.length) {
    // Nothing to reveal, so not a button (and not a tab stop that does nothing).
    stage.removeAttribute('aria-pressed');
    stage.setAttribute('role', 'img');
    stage.tabIndex = -1;
    stage.setAttribute('aria-label', `${item.name}: nothing hidden was found`);
  }

  if (item.played) {
    stage.classList.add('clean');
    if (wasRevealed) {
      item.revealed = false;
      reveal(item, true);
    }
  } else {
    queuePlay(item);
  }
}

function findingRow(f, removed) {
  const li = document.createElement('li');
  li.className = `finding sev-${f.severity}`;
  const ico = document.createElement('span');
  ico.className = 'f-ico';
  ico.innerHTML = svg(f.category);
  const text = document.createElement('span');
  const label = document.createElement('span');
  label.className = 'f-label';
  label.textContent = f.label;
  const value = document.createElement('span');
  value.className = 'f-value';
  value.textContent = f.value;
  text.append(label, value);
  const side = document.createElement('span');
  side.className = 'f-side';
  if (removed) {
    const tag = document.createElement('span');
    tag.className = 'f-removed';
    tag.textContent = 'Removed';
    side.append(tag);
  }
  if (f.coords) {
    const a = document.createElement('a');
    const { lat, lon } = f.coords;
    a.href = `https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lon.toFixed(5)}#map=16/${lat.toFixed(5)}/${lon.toFixed(5)}`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'map-link';
    a.textContent = 'View on map';
    a.title = 'Opens openstreetmap.org to show where this photo says it was taken';
    side.append(a);
  }
  li.append(ico, text, side);
  return li;
}

function makeTag(t) {
  const el = document.createElement('span');
  el.className = `tag liquid tinted pill sev-${t.severity} cat-${t.category}`;
  el.dataset.bezel = '10';
  const ico = document.createElement('span');
  ico.className = 'tag-ico';
  ico.innerHTML = svg(t.icon);
  const text = document.createElement('span');
  text.className = 'tag-text';
  text.textContent = t.text;
  const stamp = document.createElement('span');
  stamp.className = 'tag-stamp';
  stamp.textContent = 'Removed';
  el.append(ico, text, stamp);
  return el;
}

// ---------------------------------------------------------------- scan → tags → hush

const playQueue = new Map();
const io =
  'IntersectionObserver' in window
    ? new IntersectionObserver(
        (entries) => {
          for (const en of entries) {
            const item = playQueue.get(en.target);
            if (!en.isIntersecting || !item) continue;
            playQueue.delete(en.target);
            io.unobserve(en.target);
            play(item);
          }
        },
        { threshold: 0.45 },
      )
    : null;

function queuePlay(item) {
  const stage = item.li.querySelector('.stage');
  if (!io || reducedMotion()) return play(item);
  playQueue.set(stage, item);
  io.observe(stage);
}

/** Measures the tags and places them on the photo (deterministic, no overlaps, inside the image). */
function layout(item) {
  const stage = item.li.querySelector('.stage');
  const W = stage.clientWidth;
  const H = stage.clientHeight;
  for (const t of item.tags) t.el.hidden = false;
  const sizes = item.tags.map((t) => ({ w: Math.ceil(t.el.offsetWidth), h: Math.ceil(t.el.offsetHeight) }));
  const reserve = H > 260 ? 54 : 44;
  const spots = placeTags(
    item.tags.map((t) => t.key),
    sizes,
    W,
    H,
    { margin: 12, gap: 8, reserveBottom: reserve },
  );
  item.tags.forEach((t, i) => {
    const s = spots[i];
    t.placed = !!s;
    t.el.hidden = !s;
    if (!s) return;
    Object.assign(t, { x: s.x, y: s.y, w: sizes[i].w, h: sizes[i].h });
    t.el.style.left = `${s.x}px`;
    t.el.style.top = `${s.y}px`;
  });
  item.laidOut = true;
  item.layoutSize = `${W}x${H}`;
  return { W, H };
}

async function play(item) {
  if (item.played || item.error || !item.tags) return;
  item.played = true;
  const stage = item.li.querySelector('.stage');
  if (!item.tags.length || reducedMotion()) {
    popSeal(stage, !reducedMotion());
    return;
  }
  item.busy = true;
  const { W, H } = layout(item);
  const scan = stage.querySelector('.scan');
  const grid = stage.querySelector('.stage-grid');
  const loupe = stage.querySelector('.loupe');
  const SCAN = 1500;
  const L = loupe.offsetWidth / 2;

  stage.classList.add('scanning');
  scan.animate(
    [
      { transform: 'translateX(-120%)', opacity: 0 },
      { opacity: 1, offset: 0.12 },
      { opacity: 1, offset: 0.85 },
      { transform: 'translateX(320%)', opacity: 0 },
    ],
    { duration: SCAN, easing: 'cubic-bezier(.45,.05,.4,1)' },
  );
  grid.animate([{ opacity: 0 }, { opacity: 0.9, offset: 0.3 }, { opacity: 0 }], { duration: SCAN + 200 });
  // A liquid-glass lens glides along with the beam (refracts the photo in Chromium).
  const at = (x, y, s, o, offset) => ({ transform: `translate(${Math.round(x - L)}px, ${Math.round(y - L)}px) scale(${s})`, opacity: o, offset });
  loupe.animate(
    [at(-L, H * 0.5, 0.6, 0, 0), at(W * 0.24, H * 0.32, 1, 1, 0.25), at(W * 0.5, H * 0.62, 1, 1, 0.55), at(W * 0.76, H * 0.36, 1, 1, 0.85), at(W + L, H * 0.5, 0.6, 0, 1)],
    { duration: SCAN + 150, easing: 'cubic-bezier(.45,.05,.4,1)' },
  );

  // Each tag floats up with a spring as the beam passes over it.
  stage.classList.add('tags-on');
  const placed = item.tags.filter((t) => t.placed);
  for (const t of placed) {
    const delay = 120 + Math.min(1, (t.x + t.w / 2) / W) * (SCAN - 260);
    t.el.animate(
      [
        { opacity: 0, transform: 'translateY(16px) scale(.6)' },
        { opacity: 1, transform: 'translateY(0) scale(1)' },
      ],
      { duration: 640, delay, easing: SPRING, fill: 'backwards' },
    );
  }
  await wait(SCAN + 350);
  stage.classList.remove('scanning');
  if (!item.li.isConnected) return finishPlay(item, stage);

  // The location pulses red before it goes: the most sensitive find.
  for (const t of placed) if (t.category === 'location') t.el.classList.add('pulse');
  await wait(1900);
  for (const t of placed) t.el.classList.remove('pulse');

  await hush(item, { duration: 900 });
  finishPlay(item, stage);
  popSeal(stage, true);
}

function finishPlay(item, stage) {
  item.busy = false;
  stage.classList.remove('scanning');
  if (!item.revealed) stage.classList.remove('tags-on');
}

/** Pulls every visible tag into a soft vortex at the centre, then a ripple. */
function hush(item, { duration = 700, ripple = true } = {}) {
  const stage = item.li.querySelector('.stage');
  const cx = stage.clientWidth / 2;
  const cy = stage.clientHeight / 2;
  const placed = item.tags.filter((t) => t.placed);
  const stagger = 55;
  const anims = placed.map((t, i) => {
    t.el.getAnimations().forEach((a) => a.cancel());
    const ox = t.x + t.w / 2;
    const oy = t.y + t.h / 2;
    const r0 = Math.hypot(ox - cx, oy - cy);
    const a0 = Math.atan2(oy - cy, ox - cx);
    const frames = [0, 0.3, 0.62, 1].map((k) => {
      const a = a0 + k * Math.PI * 0.95;
      const r = r0 * (1 - k) ** 1.4;
      const dx = Math.round(cx + Math.cos(a) * r - ox);
      const dy = Math.round(cy + Math.sin(a) * r - oy);
      return { transform: `translate(${dx}px, ${dy}px) scale(${(1 - k * 0.85).toFixed(3)})`, opacity: k < 0.62 ? 1 : k === 1 ? 0 : 0.75, offset: k };
    });
    return t.el.animate(frames, { duration, delay: i * stagger, easing: 'cubic-bezier(.55,0,.35,1)', fill: 'forwards' });
  });
  const total = duration + Math.max(0, placed.length - 1) * stagger;
  if (ripple) {
    stage.querySelector('.ripple').animate(
      [
        { opacity: 0, transform: 'scale(.15)' },
        { opacity: 0.95, transform: 'scale(.3)', offset: 0.15 },
        { opacity: 0, transform: 'scale(1.9)' },
      ],
      { duration: 800, delay: Math.max(0, total - 260), easing: 'cubic-bezier(.2,.8,.2,1)' },
    );
  }
  return Promise.all(anims.map((a) => a.finished.catch(() => {}))).then(() => {
    if (item.revealed) return;
    stage.classList.remove('tags-on');
    for (const a of anims) a.cancel();
  });
}

function popSeal(stage, animate) {
  stage.classList.add('clean');
  if (!animate || reducedMotion()) return;
  stage.querySelector('.seal').animate(
    [
      { transform: 'scale(.4) rotate(-8deg)', opacity: 0 },
      { transform: 'scale(1) rotate(0)', opacity: 1 },
    ],
    { duration: 700, easing: SPRING },
  );
  tick(10);
}

// ---------------------------------------------------------------- press and hold to reveal

function bindHold(item, stage) {
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !canReveal(item)) return;
    try {
      stage.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    reveal(item, true);
  });
  const up = () => reveal(item, false);
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  stage.addEventListener('lostpointercapture', up);
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('keydown', (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.key === 'Enter') reveal(item, !item.revealed);
    else reveal(item, true);
  });
  stage.addEventListener('keyup', (e) => {
    if (e.key === ' ') reveal(item, false);
  });
  stage.addEventListener('blur', up);
}

function canReveal(item) {
  return item.played && !item.busy && !item.error && item.li.querySelector('.stage').classList.contains('has-findings');
}

function reveal(item, on) {
  if (!item.tags || !!item.revealed === on) return;
  if (on && !canReveal(item)) return;
  const stage = item.li.querySelector('.stage');
  item.revealed = on;
  stage.setAttribute('aria-pressed', String(on));
  if (on) {
    // Ghost tags carry a "Removed" stamp, so they are wider: measure and place them in that state.
    for (const t of item.tags) t.el.classList.add('ghost');
    layout(item);
    stage.classList.add('revealing', 'tags-on');
    const cx = stage.clientWidth / 2;
    const cy = stage.clientHeight / 2;
    item.tags.forEach((t, i) => {
      t.el.getAnimations().forEach((a) => a.cancel());
      if (!t.placed || reducedMotion()) return;
      const dx = Math.round(cx - (t.x + t.w / 2));
      const dy = Math.round(cy - (t.y + t.h / 2));
      t.el.animate(
        [
          { opacity: 0, transform: `translate(${dx}px, ${dy}px) scale(.3)` },
          { opacity: 1, transform: 'translate(0, 0) scale(1)' },
        ],
        { duration: 520, delay: i * 30, easing: SPRING, fill: 'backwards' },
      );
    });
    tick(8);
  } else {
    stage.classList.remove('revealing');
    const done = () => {
      if (!item.revealed) item.tags.forEach((t) => t.el.classList.remove('ghost'));
    };
    if (reducedMotion()) {
      stage.classList.remove('tags-on');
      done();
    } else {
      hush(item, { duration: 480, ripple: false }).then(done);
    }
  }
}

addEventListener('resize', () => {
  for (const item of items) if (item.revealed) layout(item);
});

// ---------------------------------------------------------------- summary and action bar

function updateSummary() {
  const done = items.filter((i) => i.output && !i.error);
  const failed = items.filter((i) => i.error).length;
  const pending = items.length - done.length - failed;
  const removed = done.reduce((n, i) => n + (i.removed || 0), 0);

  els.downloadAll.disabled = done.length === 0;
  els.downloadAllLabel.textContent = done.length > 1 ? `Download all (${done.length})` : 'Download';
  els.shareAll.hidden = !canShareFiles || done.length === 0;
  els.barCount.textContent = `${items.length} ${items.length === 1 ? 'photo' : 'photos'}`;

  if (!items.length) {
    els.section.hidden = true;
    document.body.classList.remove('has-photos');
    hideBar();
    els.summary.textContent = '';
    els.statPhotos.textContent = '0';
    els.statPhotos.dataset.value = '0';
    els.statRemoved.textContent = '0';
    els.statRemoved.dataset.value = '0';
    els.breakdown.replaceChildren();
    return;
  }
  countUp(els.statPhotos, done.length);
  els.statPhotosWord.textContent = done.length === 1 ? 'photo' : 'photos';
  countUp(els.statRemoved, removed);

  const byCat = {};
  const sev = {};
  const rank = { high: 0, medium: 1, low: 2 };
  for (const i of done) {
    for (const f of i.report.findings) {
      byCat[f.category] = (byCat[f.category] || 0) + 1;
      if (!sev[f.category] || rank[f.severity] < rank[sev[f.category]]) sev[f.category] = f.severity;
    }
  }
  els.breakdown.replaceChildren(
    ...Object.entries(byCat)
      .sort((a, b) => b[1] - a[1])
      .map(([c, n]) => {
        const li = document.createElement('li');
        li.className = `chip sev-${sev[c]}`;
        li.innerHTML = svg(c);
        li.append(`${CATEGORY_TITLES[c] || c} ${n}`);
        return li;
      }),
  );

  const photoCounts = {};
  for (const i of done) for (const c of new Set(i.report.findings.map((f) => f.category))) photoCounts[c] = (photoCounts[c] || 0) + 1;
  const many = done.length > 1;
  const parts = Object.entries(photoCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([c, n]) => (many ? `${CATEGORY_WORDS[c] || c} (${n})` : CATEGORY_WORDS[c] || c));
  let text = done.length ? `${done.length} ${many ? 'photos' : 'photo'} ready.` : '';
  if (parts.length) text += ` Removed ${parts.join(', ')}.`;
  else if (done.length) text += ' No hidden personal data was found.';
  if (failed) text += ` ${failed} could not be cleaned.`;
  if (pending) text = `Scanning ${pending} more… ${text}`;
  els.summary.textContent = text.trim();
}

function showBar() {
  els.bar.hidden = false;
  requestAnimationFrame(() => requestAnimationFrame(() => els.bar.classList.add('show')));
}

function hideBar() {
  els.bar.classList.remove('show');
  setTimeout(() => {
    if (!items.length) els.bar.hidden = true;
  }, 500);
}

// ---------------------------------------------------------------- actions

function saveBytes(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function downloadItem(item) {
  if (!item.output) return;
  saveBytes(item.outName, item.output, item.outType);
  capsule.show(`Saved ${item.outName}`, { tone: 'ok' });
}

els.downloadAll.addEventListener('click', () => {
  const done = items.filter((i) => i.output && !i.error);
  if (!done.length) return;
  if (done.length === 1) return downloadItem(done[0]);
  const zip = makeZip(done.map((i) => ({ name: i.outName, data: i.output })));
  saveBytes('pixel-hush-photos.zip', zip, 'application/zip');
  capsule.show(`Saved ${done.length} clean photos as a ZIP`, { tone: 'ok' });
});

async function shareItems(list) {
  const files = list.filter((i) => i.output && !i.error).map((i) => new File([i.output], i.outName, { type: i.outType }));
  if (!files.length) return;
  try {
    await navigator.share({ files });
  } catch (err) {
    if (err?.name !== 'AbortError') capsule.show('Sharing is not available here. Use Download instead.', { tone: 'warn' });
  }
}
els.shareAll.addEventListener('click', () => shareItems(items));

// A removal can be undone while its capsule shows: with the Undo button, or Ctrl+Z (Cmd+Z), which
// fx.js wires up so keyboard users can reach it in time. The capsule stays while it is pointed at or focused.
const UNDO_MS = 9000;
let pendingUndo = null;

function removeItems(list) {
  const removed = list.map((item) => ({ item, index: items.indexOf(item) })).filter((r) => r.index >= 0);
  if (!removed.length) return;
  const hadFocus = removed.some(({ item }) => item.li.contains(document.activeElement));
  for (const { item } of removed) {
    items.splice(items.indexOf(item), 1);
    const stage = item.li.querySelector('.stage');
    playQueue.delete(stage);
    io?.unobserve(stage);
    item.li.remove();
  }
  updateSummary();
  // Keyboard users stay in place: focus moves to the next photo (or the one before it).
  if (hadFocus) {
    const next = els.results.children[removed[0].index] || els.results.lastElementChild;
    (next ? next.querySelector('.stage') : els.choose).focus();
  }
  let undone = false;
  const undo = () => {
    // Runs once, and only for the latest removal: the hidden capsule button keeps focus after a
    // first press, and a second Enter used to put every photo in the list twice.
    if (pendingUndo !== undo) return;
    pendingUndo = null;
    undone = true;
    capsule.hide();
    for (const { item, index } of removed.sort((a, b) => a.index - b.index)) {
      items.splice(Math.min(index, items.length), 0, item);
      els.results.insertBefore(item.li, els.results.children[index] || null);
      // Photos that finished processing while removed were never drawn.
      if (item.needsRender) renderItem(item);
      else if (!item.played && !item.error && item.tags) queuePlay(item);
    }
    els.section.hidden = false;
    document.body.classList.add('has-photos');
    showBar();
    updateSummary();
    const a = document.activeElement;
    if (!a || a === document.body || a.closest('.capsule')) removed[0].item.li.querySelector('.stage').focus();
  };
  pendingUndo = undo;
  const label = removed.length === 1 ? `Removed ${removed[0].item.name}` : `Cleared ${removed.length} photos`;
  // The photos' memory is let go only once the Undo can no longer be used (the capsule hid or was replaced).
  const expire = () => {
    if (pendingUndo === undo) pendingUndo = null;
    if (undone) return;
    for (const { item } of removed) if (!items.includes(item) && item.url) URL.revokeObjectURL(item.url);
  };
  capsule.show(label, { duration: UNDO_MS, action: { label: 'Undo', onClick: undo, onExpire: expire } });
}

els.clear.addEventListener('click', () => {
  removeItems([...items]);
  els.choose.focus({ preventScroll: true });
  scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
});
