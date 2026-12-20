// Pure helpers for the floating metadata tags shown over each photo.
// No DOM access here, so everything is unit tested (test/tags.test.js).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2024:06:01 14:22:10 (UTC+02:00)" → "Jun 1, 14:22". Returns the input (shortened) if it is not a date. */
export function shortTime(value) {
  const m = /(\d{4})[:-](\d{2})[:-](\d{2})[ T](\d{2}):(\d{2})/.exec(value || '');
  if (!m) return clip(value, 22);
  const month = MONTHS[Number(m[2]) - 1];
  if (!month) return clip(value, 22);
  return `${month} ${Number(m[3])}, ${m[4]}:${m[5]}`;
}

export function clip(text, max) {
  const s = String(text ?? '').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

const byText = (a, b) => `${a.label}|${a.value}`.localeCompare(`${b.label}|${b.value}`);
const ORDER = ['location', 'people', 'device', 'time', 'text', 'hidden', 'software'];

/** Short label shown on the tag for one finding. */
export function tagText(f) {
  if (f.coords) return `${f.coords.lat.toFixed(5)}, ${f.coords.lon.toFixed(5)}`;
  switch (f.category) {
    case 'time':
      return shortTime(f.value);
    case 'text':
      return `“${clip(f.value, 22)}”`;
    case 'hidden':
      return /after the image/i.test(f.label) ? `Hidden extra ${clip(f.value.split(' ').slice(0, 2).join(' '), 10)}` : clip(f.label, 22);
    default:
      return clip(f.value, 24);
  }
}

/**
 * Chooses which findings become tags over the photo: one of each kind first (location, people,
 * device, time, text, hidden, software), then the rest by severity, up to `max`. Anything left
 * over is summed into a final "+N more" tag. Same findings in, same tags out.
 */
export function pickTags(findings, max = 7) {
  const list = Array.isArray(findings) ? findings : [];
  const sevRank = { high: 0, medium: 1, low: 2 };
  // Within a kind, the most recognisable finding leads: GPS coordinates, the camera model.
  const lead = (f) => (f.coords || /model/i.test(f.label) ? 0 : 1);
  const firsts = [];
  const rest = [];
  const seen = new Set();
  const sorted = [...list].sort(
    (a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category) || lead(a) - lead(b) || (sevRank[a.severity] ?? 3) - (sevRank[b.severity] ?? 3) || byText(a, b),
  );
  for (const f of sorted) {
    if (!seen.has(f.category)) {
      seen.add(f.category);
      firsts.push(f);
    } else rest.push(f);
  }
  rest.sort((a, b) => (sevRank[a.severity] ?? 3) - (sevRank[b.severity] ?? 3) || byText(a, b));
  const ordered = [...firsts, ...rest];
  const room = ordered.length > max ? max - 1 : max;
  const chosen = ordered.slice(0, room);
  const tags = [];
  const used = new Set();
  for (const f of chosen) {
    const text = tagText(f);
    if (used.has(f.category + text)) continue; // e.g. the same name as author and creator
    used.add(f.category + text);
    tags.push({ key: `${f.category}|${f.label}|${f.value}`, category: f.category, severity: f.severity, icon: f.category, text });
  }
  const more = list.length - tags.length;
  if (more > 0) tags.push({ key: `more|${more}`, category: 'more', severity: 'low', icon: 'more', text: `+${more} more` });
  return tags;
}

/** FNV-1a hash → 32-bit seed. */
export function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Small seeded random generator (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Places tags of the given sizes inside a W×H box. Positions are deterministic per key, never
 * overlap (keeping `gap` between tags), stay `margin` inside the edges and leave `reserveBottom`
 * free (for the seal and hint). Tags that do not fit get null.
 * Returns [{x, y} | null] in the same order, in whole pixels.
 */
export function placeTags(keys, sizes, W, H, { margin = 12, gap = 8, reserveBottom = 0, tries = 60 } = {}) {
  const placed = [];
  const out = [];
  const maxY = H - margin - reserveBottom;
  const fits = (r) =>
    r.x >= margin &&
    r.y >= margin &&
    r.x + r.w <= W - margin &&
    r.y + r.h <= maxY &&
    placed.every((p) => r.x + r.w + gap <= p.x || p.x + p.w + gap <= r.x || r.y + r.h + gap <= p.y || p.y + p.h + gap <= r.y);
  keys.forEach((key, i) => {
    const { w, h } = sizes[i];
    const spanX = W - 2 * margin - w;
    const spanY = maxY - margin - h;
    if (spanX < 0 || spanY < 0) {
      out.push(null);
      return;
    }
    const rand = rng(hash(`${key}#${i}`));
    let spot = null;
    for (let t = 0; t < tries && !spot; t++) {
      const r = { x: Math.round(margin + rand() * spanX), y: Math.round(margin + rand() * spanY), w, h };
      if (fits(r)) spot = r;
    }
    // Fallback: scan a grid from a seeded starting row so it still never overlaps.
    if (!spot) {
      const step = 6;
      const rows = Math.floor(spanY / step) + 1;
      const cols = Math.floor(spanX / step) + 1;
      const start = Math.floor(rand() * rows);
      outer: for (let k = 0; k < rows; k++) {
        const y = Math.round(margin + ((start + k) % rows) * step);
        for (let c = 0; c < cols; c++) {
          const r = { x: Math.round(margin + c * step), y, w, h };
          if (fits(r)) {
            spot = r;
            break outer;
          }
        }
      }
    }
    if (spot) placed.push(spot);
    out.push(spot ? { x: spot.x, y: spot.y } : null);
  });
  return out;
}
