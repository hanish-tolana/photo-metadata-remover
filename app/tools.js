// Resize, reduce and rename: the pure rules (no DOM), so Node tests can check them.
// app.js does the drawing and encoding; this file decides sizes, formats, qualities and names.

export const TOOL_DEFAULTS = Object.freeze({
  resize: 'none', // none | percent | longest | box
  percent: 50,
  longest: 1920,
  boxWidth: 1920,
  boxHeight: 1080,
  enlarge: false,
  format: 'keep', // keep | jpeg | webp | png
  reduce: 'off', // off | quality | limit
  quality: 80, // 1..100, JPEG and WebP only, used when reduce is "quality"
  maxKB: 500, // used when reduce is "limit"
  rename: '', // '' keeps the original name; tokens: {name} {n} {n:4} {date} {w} {h}
  start: 1,
});

/** One-tap settings for common jobs. Each one starts from the defaults, but keeps the rename pattern. */
export const PRESETS = Object.freeze([
  { id: 'clean', label: 'Only clean', hint: 'Remove hidden data, keep every pixel', set: {} },
  { id: 'email', label: 'Email', hint: '1920 px, under 1 MB each', set: { resize: 'longest', longest: 1920, reduce: 'limit', maxKB: 1000, format: 'jpeg' } },
  { id: '100kb', label: 'Under 100 KB', hint: 'For forms and applications', set: { reduce: 'limit', maxKB: 100, format: 'jpeg' } },
  { id: 'web', label: 'Website', hint: '1600 px WebP', set: { resize: 'longest', longest: 1600, reduce: 'quality', quality: 80, format: 'webp' } },
  { id: 'social', label: 'Social post', hint: '1080 px JPEG', set: { resize: 'longest', longest: 1080, reduce: 'quality', quality: 90, format: 'jpeg' } },
].map(Object.freeze));

/** The complete settings of a preset. */
export function presetTools(id, current = TOOL_DEFAULTS) {
  const p = PRESETS.find((x) => x.id === id);
  return p ? normalizeTools({ ...TOOL_DEFAULTS, rename: current.rename, start: current.start, ...p.set }) : null;
}

/** The preset that matches the settings, or null. Settings that have no effect are ignored. */
export function activePreset(tools) {
  const key = (t) => [t.resize, t.resize === 'percent' && t.percent, t.resize === 'longest' && t.longest, t.resize === 'box' && `${t.boxWidth}x${t.boxHeight}`, (t.resize === 'longest' || t.resize === 'box') && t.enlarge, t.format, t.reduce, t.reduce === 'quality' && t.quality, t.reduce === 'limit' && t.maxKB].join('|');
  const now = key(normalizeTools(tools));
  return PRESETS.find((p) => key(presetTools(p.id)) === now)?.id ?? null;
}

const MAX_SIDE = 16384; // browsers refuse larger canvases
const clampInt = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

/** Returns a copy with every value valid, whatever was stored or typed. */
export function normalizeTools(raw = {}) {
  const d = TOOL_DEFAULTS;
  const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);
  return {
    resize: pick(raw.resize, ['none', 'percent', 'longest', 'box'], d.resize),
    percent: clampInt(raw.percent, 1, 400, d.percent),
    longest: clampInt(raw.longest, 16, MAX_SIDE, d.longest),
    boxWidth: clampInt(raw.boxWidth, 16, MAX_SIDE, d.boxWidth),
    boxHeight: clampInt(raw.boxHeight, 16, MAX_SIDE, d.boxHeight),
    enlarge: raw.enlarge === true,
    format: pick(raw.format, ['keep', 'jpeg', 'webp', 'png'], d.format),
    reduce: pick(raw.reduce, ['off', 'quality', 'limit'], d.reduce),
    quality: clampInt(raw.quality, 1, 100, d.quality),
    maxKB: clampInt(raw.maxKB, 5, 100000, d.maxKB),
    rename: typeof raw.rename === 'string' ? raw.rename.slice(0, 120) : d.rename,
    start: clampInt(raw.start, 0, 999999, d.start),
  };
}

/** The pixel size a picture gets. Keeps the shape; never below 1 px or above the canvas limit. */
export function targetSize(width, height, tools) {
  let scale = 1;
  if (tools.resize === 'percent') scale = tools.percent / 100;
  else if (tools.resize === 'longest') scale = tools.longest / Math.max(width, height);
  else if (tools.resize === 'box') scale = Math.min(tools.boxWidth / width, tools.boxHeight / height);
  // "Percent" says exactly what it does, so it may enlarge. The other two only enlarge when asked.
  if (scale > 1 && tools.resize !== 'percent' && !tools.enlarge) scale = 1;
  scale = Math.min(scale, MAX_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** True when the picture has to be drawn and saved again (so "zero quality loss" no longer holds). */
export function needsRedraw(tools) {
  return tools.resize !== 'none' || tools.format !== 'keep' || tools.reduce !== 'off';
}

/** The format a redrawn picture is saved in. `source` is what scrub.js detected. */
export function outputFormat(source, tools, { hasAlpha = false } = {}) {
  if (tools.format !== 'keep') return tools.format;
  if (source === 'jpeg' || source === 'webp') return source;
  if (source === 'png' || source === 'gif') return 'png';
  if (source === 'heic' || source === 'avif') return 'jpeg';
  return hasAlpha ? 'png' : 'jpeg';
}

/** Quality (0..1) for JPEG and WebP: the chosen one, or a high default when only resizing or converting. */
export const encodeQuality = (tools) => (tools.reduce === 'quality' ? tools.quality / 100 : 0.9);

export const isLossy = (format) => format === 'jpeg' || format === 'webp';

/**
 * Finds the best-looking version that fits under `maxBytes`.
 * `encode(quality, scale)` returns the encoded bytes (quality 0..1, scale 0..1 of the wanted size).
 * Lossy formats first lower the quality; if the lowest quality is still too big (or the format has
 * no quality setting), the picture is made smaller in steps.
 * Returns { bytes, quality, scale, fits }.
 */
export async function fitToBytes(encode, maxBytes, { lossy = true, quality = 0.82, minQuality = 0.3, minScale = 0.1 } = {}) {
  let scale = 1;
  let best = null;
  for (let round = 0; round < 6; round++) {
    let bytes = await encode(quality, scale);
    if (bytes.length <= maxBytes) return { bytes, quality, scale, fits: true };
    best = { bytes, quality, scale, fits: false };
    if (lossy) {
      const low = await encode(minQuality, scale);
      if (low.length <= maxBytes) {
        // Somewhere between minQuality and quality there is a best fit.
        let lo = minQuality;
        let hi = quality;
        let fit = { bytes: low, quality: minQuality, scale, fits: true };
        for (let i = 0; i < 6 && hi - lo > 0.02; i++) {
          const mid = (lo + hi) / 2;
          bytes = await encode(mid, scale);
          if (bytes.length <= maxBytes) {
            fit = { bytes, quality: mid, scale, fits: true };
            lo = mid;
          } else hi = mid;
        }
        return fit;
      }
      best = { bytes: low, quality: minQuality, scale, fits: false };
      bytes = low;
    }
    if (scale <= minScale) break;
    // File size grows roughly with the pixel count; aim a little under the limit.
    const next = scale * Math.sqrt(maxBytes / bytes.length) * 0.95;
    scale = Math.max(minScale, Math.min(scale * 0.9, next));
  }
  return best;
}

// ---------------------------------------------------------------- names

const pad = (n, width) => String(n).padStart(width, '0');

export function todayStamp(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}

export function splitName(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { base: name.slice(0, dot), ext: name.slice(dot) } : { base: name, ext: '' };
}

/**
 * The new base name (no extension) for one file.
 * ctx: { name (original base), index (0-based position), count, start, date, width, height }
 */
export function renderName(pattern, ctx) {
  const text = (pattern || '').trim();
  if (!text) return ctx.name;
  const auto = Math.max(2, String(ctx.start + Math.max(0, ctx.count - 1)).length);
  const out = text.replace(/\{(name|n|date|w|h)(?::(\d{1,2}))?\}/gi, (_, key, digits) => {
    switch (key.toLowerCase()) {
      case 'name':
        return ctx.name;
      case 'n':
        return pad(ctx.start + ctx.index, digits ? Math.min(12, Number(digits)) : auto);
      case 'date':
        return ctx.date;
      case 'w':
        return ctx.width ? String(ctx.width) : '';
      default:
        return ctx.height ? String(ctx.height) : '';
    }
  });
  return out.trim() || ctx.name;
}

/** True when the pattern gives every file its own name without help. */
export const patternIsUnique = (pattern) => /\{(name|n)(:\d{1,2})?\}/i.test(pattern || '');

/**
 * Names for a whole batch, in order. files: [{ name, ext, width, height }] where `ext` is the
 * extension of the saved file (with the dot). Returns the final file names; clashes are left to
 * zip.js `uniqueNames`, which numbers them.
 */
export function planNames(files, { rename = '', start = 1, suffix = false, date = todayStamp() } = {}) {
  return files.map((f, index) => {
    const { base, ext } = splitName(f.name);
    const newBase = renderName(rename, { name: base, index, count: files.length, start, date, width: f.width, height: f.height });
    // Keep ".JPG" or ".jpeg" as the owner wrote it when the format did not change.
    const same = ext && f.ext && ext.toLowerCase().replace('jpeg', 'jpg') === f.ext;
    return `${newBase}${suffix ? '-clean' : ''}${same ? ext : f.ext || ext}`;
  });
}

/** One line for the options summary, e.g. "50% · WebP · under 500 KB · renamed". */
export function describeTools(tools) {
  const parts = [];
  if (tools.resize === 'percent') parts.push(`${tools.percent}%`);
  else if (tools.resize === 'longest') parts.push(`max ${tools.longest} px`);
  else if (tools.resize === 'box') parts.push(`fit ${tools.boxWidth}×${tools.boxHeight}`);
  if (tools.format !== 'keep') parts.push({ jpeg: 'JPEG', webp: 'WebP', png: 'PNG' }[tools.format]);
  if (tools.reduce === 'quality') parts.push(`quality ${tools.quality}`);
  if (tools.reduce === 'limit') parts.push(`under ${tools.maxKB >= 1024 ? `${+(tools.maxKB / 1024).toFixed(1)} MB` : `${tools.maxKB} KB`}`);
  if (tools.rename.trim()) parts.push('renamed');
  return parts.join(' · ');
}
