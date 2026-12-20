// Pixel Hush core: finds and removes hidden metadata in image files.
// Pure functions over Uint8Array with no DOM access, so the same code runs in
// browsers, in the desktop app and in Node tests.
//
// JPEG, PNG, WebP and GIF are cleaned losslessly: metadata blocks are cut out and the
// picture data is copied byte for byte, so image quality never changes.

import { crc32 } from './zip.js';

const utf8 = new TextDecoder('utf-8');

// ---------------------------------------------------------------- helpers

function ascii(bytes, start, length) {
  let s = '';
  const end = Math.min(bytes.length, start + length);
  for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function startsWithAscii(bytes, text, offset = 0) {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

function indexOfAscii(bytes, text, from = 0, limit = bytes.length) {
  const first = text.charCodeAt(0);
  const end = Math.min(limit, bytes.length) - text.length;
  for (let i = from; i <= end; i++) {
    if (bytes[i] === first && startsWithAscii(bytes, text, i)) return i;
  }
  return -1;
}

function concat(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function cleanText(s) {
  // One pass over control characters (NULs included). A separate /\0+$/ pass took quadratic
  // time on long NUL runs, so a crafted 1 MB text block could freeze the page.
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// ---------------------------------------------------------------- format detection

export function detectFormat(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (startsWithAscii(bytes, '\x89PNG\r\n\x1a\n')) return 'png';
  if (startsWithAscii(bytes, 'RIFF') && startsWithAscii(bytes, 'WEBP', 8)) return 'webp';
  if (startsWithAscii(bytes, 'GIF87a') || startsWithAscii(bytes, 'GIF89a')) return 'gif';
  if (startsWithAscii(bytes, 'ftyp', 4)) {
    const brand = ascii(bytes, 8, 4);
    if (/^(avif|avis)$/.test(brand)) return 'avif';
    if (/^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand)) return 'heic';
  }
  if (startsWithAscii(bytes, 'II*\0') || startsWithAscii(bytes, 'MM\0*')) return 'tiff';
  if (startsWithAscii(bytes, 'BM')) return 'bmp';
  return null;
}

export const LOSSLESS_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif']);

// ---------------------------------------------------------------- EXIF (TIFF structure)

// Type 13 (IFD) is a 32-bit offset; some writers use it for the EXIF and GPS sub-IFD pointers.
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };

/**
 * Parses a TIFF/EXIF block. Returns maps of tag -> value for IFD0, the EXIF sub-IFD,
 * the GPS IFD and IFD1 (thumbnail). Tolerates damaged data: bad entries are skipped.
 */
export function parseTiff(bytes) {
  if (bytes.length < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = view.getUint16(0);
  let le;
  if (order === 0x4949) le = true;
  else if (order === 0x4d4d) le = false;
  else return null;
  if (view.getUint16(2, le) !== 42) return null;
  const len = bytes.length;
  const u16 = (o) => view.getUint16(o, le);
  const u32 = (o) => view.getUint32(o, le);
  const seen = new Set();
  const out = { ifd0: new Map(), exif: new Map(), gps: new Map(), ifd1: new Map() };
  // Real EXIF holds well under 64 KB of values. Crafted files can point thousands of entries at
  // the same large area; past this many decoded bytes values are only measured, so a small file
  // can't freeze the page or use gigabytes of memory.
  let budget = 256 * 1024;

  function readValue(type, count, off) {
    switch (type) {
      case 2:
        return cleanText(utf8.decode(bytes.subarray(off, off + count)));
      case 1:
      case 6:
      case 7:
        return bytes.slice(off, off + Math.min(count, 4096));
      case 3:
      case 8: {
        const a = [];
        for (let i = 0; i < count; i++) a.push(type === 3 ? u16(off + i * 2) : view.getInt16(off + i * 2, le));
        return count === 1 ? a[0] : a;
      }
      case 4:
      case 9:
      case 13: {
        const a = [];
        for (let i = 0; i < count; i++) a.push(type === 9 ? view.getInt32(off + i * 4, le) : u32(off + i * 4));
        return count === 1 ? a[0] : a;
      }
      case 5:
      case 10: {
        const a = [];
        for (let i = 0; i < count; i++) {
          const num = type === 5 ? u32(off + i * 8) : view.getInt32(off + i * 8, le);
          const den = type === 5 ? u32(off + i * 8 + 4) : view.getInt32(off + i * 8 + 4, le);
          a.push(den === 0 ? 0 : num / den);
        }
        return count === 1 ? a[0] : a;
      }
      default:
        return null;
    }
  }

  function readIfd(off, target) {
    if (!Number.isInteger(off) || off < 8 || off + 2 > len || seen.has(off)) return 0;
    seen.add(off);
    const count = u16(off);
    for (let i = 0; i < count; i++) {
      const e = off + 2 + i * 12;
      if (e + 12 > len) break;
      const tag = u16(e);
      const type = u16(e + 2);
      const n = u32(e + 4);
      const size = TYPE_SIZE[type];
      if (!size || n > len) continue;
      const total = size * n;
      const valueOff = total <= 4 ? e + 8 : u32(e + 8);
      if (valueOff + total > len) {
        target.set(tag, { truncated: true, length: total });
        continue;
      }
      // Large opaque blobs (e.g. MakerNote) are only measured, not copied.
      if ((type === 7 || type === 1) && n > 4096) {
        target.set(tag, { length: total });
        continue;
      }
      if (total > 4) {
        if (total > budget) {
          target.set(tag, { length: total });
          continue;
        }
        budget -= total;
      }
      target.set(tag, readValue(type, n, valueOff));
    }
    const nextPos = off + 2 + count * 12;
    return nextPos + 4 <= len ? u32(nextPos) : 0;
  }

  const first = (v) => (Array.isArray(v) ? v[0] : v);
  const next = readIfd(u32(4), out.ifd0);
  if (out.ifd0.has(0x8769)) readIfd(first(out.ifd0.get(0x8769)), out.exif);
  if (out.ifd0.has(0x8825)) readIfd(first(out.ifd0.get(0x8825)), out.gps);
  if (next) readIfd(next, out.ifd1);
  return out;
}

/** Locates the TIFF header inside an EXIF payload ("Exif\0\0" prefix is optional). */
function tiffFromExifPayload(payload) {
  if (startsWithAscii(payload, 'Exif\0\0')) return payload.subarray(6);
  if (startsWithAscii(payload, 'II*\0') || startsWithAscii(payload, 'MM\0*')) return payload;
  const i = indexOfAscii(payload, 'Exif\0\0', 0, Math.min(payload.length, 64));
  return i >= 0 ? payload.subarray(i + 6) : null;
}

function gpsToDecimal(parts, ref) {
  if (!Array.isArray(parts) || parts.length < 1) return null;
  const [d = 0, m = 0, s = 0] = parts;
  let v = d + m / 60 + s / 3600;
  if (!Number.isFinite(v)) return null;
  if (ref === 'S' || ref === 'W') v = -v;
  return v;
}

function decodeUserComment(v) {
  if (!(v instanceof Uint8Array) || v.length <= 8) return '';
  const head = ascii(v, 0, 8);
  const body = v.subarray(8);
  if (head.startsWith('UNICODE')) {
    // UCS-2, byte order not declared; guess from zero bytes.
    const be = body[0] === 0 && body[1] !== 0;
    let s = '';
    for (let i = 0; i + 1 < body.length; i += 2) s += String.fromCharCode(be ? (body[i] << 8) | body[i + 1] : body[i] | (body[i + 1] << 8));
    return cleanText(s);
  }
  return cleanText(utf8.decode(body));
}

function decodeXpString(v) {
  // Windows "XP" tags are UCS-2 little-endian stored as BYTE arrays.
  const bytes = v instanceof Uint8Array ? v : Array.isArray(v) ? Uint8Array.from(v) : null;
  if (!bytes) return '';
  let s = '';
  for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8));
  return cleanText(s);
}

function fmtCoord(n) {
  return n.toFixed(5);
}

/** Turns parsed EXIF into human findings. */
export function exifFindings(tiff, source = 'EXIF') {
  const f = [];
  if (!tiff) return f;
  const { ifd0, exif, gps, ifd1 } = tiff;
  const str = (map, tag) => (typeof map.get(tag) === 'string' ? map.get(tag) : '');

  // Location
  if (gps.size) {
    const lat = gpsToDecimal(gps.get(0x0002), str(gps, 0x0001));
    const lon = gpsToDecimal(gps.get(0x0004), str(gps, 0x0003));
    if (lat !== null && lon !== null && !(lat === 0 && lon === 0)) {
      let value = `${fmtCoord(lat)}, ${fmtCoord(lon)}`;
      const alt = gps.get(0x0006);
      if (typeof alt === 'number' && alt > 0) value += ` · altitude ${Math.round(gps.get(0x0005) === 1 ? -alt : alt)} m`;
      f.push({ category: 'location', severity: 'high', label: 'GPS location', value, coords: { lat, lon }, source });
    } else {
      f.push({ category: 'location', severity: 'medium', label: 'GPS data', value: 'GPS fields present (no exact position)', source });
    }
  }

  // People / names
  const names = [
    [ifd0, 0x013b, 'Artist / author'],
    [ifd0, 0x8298, 'Copyright'],
    [exif, 0xa430, 'Camera owner name'],
  ];
  for (const [map, tag, label] of names) {
    const v = str(map, tag);
    if (v) f.push({ category: 'people', severity: 'high', label, value: v, source });
  }
  const xpAuthor = ifd0.has(0x9c9d) ? decodeXpString(ifd0.get(0x9c9d)) : '';
  if (xpAuthor) f.push({ category: 'people', severity: 'high', label: 'Author (Windows)', value: xpAuthor, source });

  // Device identity
  const make = str(ifd0, 0x010f);
  const model = str(ifd0, 0x0110);
  if (make || model) {
    const value = model.toLowerCase().startsWith(make.toLowerCase()) ? model : [make, model].filter(Boolean).join(' ');
    f.push({ category: 'device', severity: 'medium', label: 'Camera / phone model', value, source });
  }
  const lens = str(exif, 0xa434);
  if (lens) f.push({ category: 'device', severity: 'low', label: 'Lens', value: lens, source });
  for (const [tag, label] of [
    [0xa431, 'Camera serial number'],
    [0xa435, 'Lens serial number'],
  ]) {
    const raw = exif.get(tag);
    const v = typeof raw === 'string' ? raw : typeof raw === 'number' ? String(raw) : '';
    if (v) f.push({ category: 'device', severity: 'high', label, value: v, source });
  }
  const uid = str(exif, 0xa420);
  if (uid) f.push({ category: 'device', severity: 'medium', label: 'Unique image ID', value: uid, source });
  if (exif.has(0x927c)) {
    const mn = exif.get(0x927c);
    const size = mn && typeof mn.length === 'number' ? mn.length : 0;
    f.push({
      category: 'hidden',
      severity: 'medium',
      label: 'Manufacturer notes',
      value: `${size ? formatBytes(size) + ' of ' : ''}private camera data (can include serial numbers and settings)`,
      source,
    });
  }

  // Time
  const taken = str(exif, 0x9003) || str(exif, 0x9004) || str(ifd0, 0x0132);
  if (taken) {
    const tz = str(exif, 0x9011) || str(exif, 0x9010);
    f.push({ category: 'time', severity: 'low', label: 'Date and time taken', value: tz ? `${taken} (UTC${tz})` : taken, source });
  }

  // Text the user may not know is there
  const desc = str(ifd0, 0x010e);
  if (desc) f.push({ category: 'text', severity: 'medium', label: 'Description', value: desc, source });
  const comment = exif.has(0x9286) ? decodeUserComment(exif.get(0x9286)) : '';
  if (comment) f.push({ category: 'text', severity: 'medium', label: 'Comment', value: comment, source });
  for (const [tag, label] of [
    [0x9c9b, 'Title (Windows)'],
    [0x9c9c, 'Comment (Windows)'],
    [0x9c9e, 'Keywords (Windows)'],
    [0x9c9f, 'Subject (Windows)'],
  ]) {
    const v = ifd0.has(tag) ? decodeXpString(ifd0.get(tag)) : '';
    if (v) f.push({ category: 'text', severity: 'medium', label, value: v, source });
  }

  // Software
  const sw = str(ifd0, 0x0131);
  if (sw) f.push({ category: 'software', severity: 'low', label: 'Software', value: sw, source });

  // Embedded thumbnail
  if (ifd1.has(0x0201) || ifd1.has(0x0111)) {
    f.push({
      category: 'hidden',
      severity: 'medium',
      label: 'Preview thumbnail',
      value: 'A small copy of the photo, which can show it before cropping or editing',
      source,
    });
  }
  return f;
}

/** Orientation tag (1-8) from a TIFF block, or 1. */
function orientationOf(tiff) {
  const v = tiff?.ifd0.get(0x0112);
  const o = Array.isArray(v) ? v[0] : v;
  return Number.isInteger(o) && o >= 1 && o <= 8 ? o : 1;
}

// ---------------------------------------------------------------- XMP (XML text)

// The patterns below never let [^...]* run past a "<", and the closing tag is found with a
// separate search: a lazy match or [^>]* would rescan the rest of the text for every unclosed
// tag, which takes minutes on a crafted XMP block.
const XML_ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

/** XML escapes as text: "Smith &amp; Co" → "Smith & Co". */
function xmlText(s) {
  return s.replace(/&(?:#x([0-9a-fA-F]{1,6})|#(\d{1,7})|(lt|gt|amp|quot|apos));/g, (m, hex, dec, name) => {
    if (name) return XML_ENTITIES[name];
    const cp = hex ? parseInt(hex, 16) : Number(dec);
    return cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
  });
}

function xmpValue(xml, name) {
  const attr = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(xml);
  if (attr) return xmlText(attr[1]).trim();
  const open = new RegExp(`<${name}(?:\\s[^<>]*)?>`, 'i').exec(xml);
  if (!open) return '';
  const close = new RegExp(`</${name}>`, 'ig');
  close.lastIndex = open.index + open[0].length;
  const end = close.exec(xml);
  if (!end) return '';
  const inner = xml.slice(open.index + open[0].length, end.index);
  const li = /<rdf:li[^<>]*>([^<]*)<\/rdf:li>/i.exec(inner);
  return xmlText(li ? li[1] : inner.replace(/<[^<>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function xmpCoord(s) {
  // XMP GPS format: "DDD,MM,SSk" or "DDD,MM.mmk". Real values are short; long ones are not coordinates.
  if (s.length > 64) return null;
  const m = /^\s*(\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?(?:,(\d+(?:\.\d+)?))?\s*([NSEW])?\s*$/i.exec(s);
  if (!m) return null;
  return gpsToDecimal([+m[1], +(m[2] || 0), +(m[3] || 0)], (m[4] || '').toUpperCase());
}

export function xmpFindings(xml) {
  const f = [];
  const source = 'XMP';
  const lat = xmpCoord(xmpValue(xml, 'exif:GPSLatitude'));
  const lon = xmpCoord(xmpValue(xml, 'exif:GPSLongitude'));
  if (lat !== null && lon !== null) {
    f.push({ category: 'location', severity: 'high', label: 'GPS location', value: `${fmtCoord(lat)}, ${fmtCoord(lon)}`, coords: { lat, lon }, source });
  }
  const place = ['Iptc4xmpCore:Location', 'photoshop:City', 'photoshop:State', 'photoshop:Country']
    .map((n) => xmpValue(xml, n))
    .filter(Boolean);
  if (place.length) f.push({ category: 'location', severity: 'high', label: 'Place name', value: [...new Set(place)].join(', '), source });

  const creator = xmpValue(xml, 'dc:creator');
  if (creator) f.push({ category: 'people', severity: 'high', label: 'Creator', value: creator, source });
  const faces = [...xml.matchAll(/mwg-rs:Name\s*=\s*"([^"]+)"|<mwg-rs:Name>([^<]+)<\/mwg-rs:Name>/gi)].map((m) => xmlText(m[1] || m[2]).trim());
  if (faces.length) f.push({ category: 'people', severity: 'high', label: 'People tagged in photo', value: [...new Set(faces)].join(', '), source });

  const make = xmpValue(xml, 'tiff:Make');
  const model = xmpValue(xml, 'tiff:Model');
  if (make || model) f.push({ category: 'device', severity: 'medium', label: 'Camera / phone model', value: [make, model].filter(Boolean).join(' '), source });
  const serial = xmpValue(xml, 'exifEX:BodySerialNumber') || xmpValue(xml, 'aux:SerialNumber');
  if (serial) f.push({ category: 'device', severity: 'high', label: 'Camera serial number', value: serial, source });

  const date = xmpValue(xml, 'exif:DateTimeOriginal') || xmpValue(xml, 'photoshop:DateCreated') || xmpValue(xml, 'xmp:CreateDate');
  if (date) f.push({ category: 'time', severity: 'low', label: 'Date and time taken', value: date, source });
  const tool = xmpValue(xml, 'xmp:CreatorTool');
  if (tool) f.push({ category: 'software', severity: 'low', label: 'Software', value: tool, source });
  const description = xmpValue(xml, 'dc:description');
  if (description) f.push({ category: 'text', severity: 'medium', label: 'Description', value: description, source });
  if (/xmpMM:History/i.test(xml)) f.push({ category: 'hidden', severity: 'low', label: 'Editing history', value: 'A log of edits and the apps used', source });
  if (/GCamera:(MicroVideo|MotionPhoto)\s*=\s*"1"|<GCamera:(MicroVideo|MotionPhoto)>1</i.test(xml)) {
    f.push({ category: 'hidden', severity: 'high', label: 'Motion photo', value: 'A short video clip with sound is attached to this photo', source });
  }
  if (!f.length) f.push({ category: 'hidden', severity: 'low', label: 'XMP metadata', value: 'Extra descriptive data added by apps', source });
  return f;
}

// ---------------------------------------------------------------- JPEG

const JPEG_MARKER_NAMES = { 0xe0: 'APP0', 0xe1: 'APP1', 0xe2: 'APP2', 0xed: 'APP13', 0xee: 'APP14', 0xfe: 'COM' };
const XMP_ID = 'http://ns.adobe.com/xap/1.0/\0';
const XMP_EXT_ID = 'http://ns.adobe.com/xmp/extension/\0';

/**
 * Walks a JPEG and returns its segments: { marker, start, end, dataStart } plus
 * entropy-coded scan data as { marker: 'scan' } pieces, and trailing bytes after EOI.
 */
function walkJpeg(bytes) {
  const n = bytes.length;
  const segments = [];
  let i = 2;
  let eoiEnd = -1;
  let sawScan = false;
  while (i < n) {
    if (bytes[i] !== 0xff) throw new Error('This JPEG file is damaged (unexpected data between segments).');
    while (i < n && bytes[i] === 0xff) i++;
    if (i >= n) break;
    const marker = bytes[i++];
    const start = i - 2;
    if (marker === 0xd9) {
      segments.push({ marker, start, end: i, dataStart: i });
      eoiEnd = i;
      break;
    }
    // Restart and TEM markers carry nothing outside scan data (inside a scan they are handled
    // below). They are skipped, not listed: a file made of millions of them used gigabytes.
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
    if (i + 2 > n) throw new Error('This JPEG file is cut off.');
    const len = (bytes[i] << 8) | bytes[i + 1];
    const end = i + len;
    if (len < 2 || end > n) throw new Error('This JPEG file is cut off.');
    segments.push({ marker, start, end, dataStart: i + 2 });
    i = end;
    if (marker === 0xda) {
      sawScan = true;
      // Entropy-coded data: runs until a marker that is not a stuffed byte or a restart marker.
      let j = i;
      while (j < n) {
        j = bytes.indexOf(0xff, j);
        if (j < 0 || j + 1 >= n) {
          j = n;
          break;
        }
        const m = bytes[j + 1];
        if (m === 0x00 || (m >= 0xd0 && m <= 0xd7)) {
          j += 2;
          continue;
        }
        break;
      }
      segments.push({ marker: 'scan', start: i, end: j, dataStart: i });
      i = j;
    }
  }
  // Without a scan there is no picture, only headers (the file was cut short).
  if (!sawScan) throw new Error('This JPEG file is cut off.');
  return { segments, trailerStart: eoiEnd >= 0 ? eoiEnd : n };
}

/** JFIF headers can carry an uncompressed preview thumbnail after their first 14 bytes. */
function jfifExtraBytes(data) {
  return Math.max(0, data.length - 14);
}

function jfifWithoutThumbnail(data) {
  const out = new Uint8Array(18);
  out.set([0xff, 0xe0, 0x00, 0x10]);
  out.set(data.subarray(0, 12), 4); // "JFIF\0", version, density; thumbnail size stays 0x0
  return out;
}

function classifyJpegSegment(bytes, seg) {
  const data = bytes.subarray(seg.dataStart, seg.end);
  const m = seg.marker;
  if (m === 0xe0) return startsWithAscii(data, 'JFIF\0') ? 'jfif' : startsWithAscii(data, 'JFXX\0') ? 'jfxx' : 'app';
  if (m === 0xe1) {
    if (startsWithAscii(data, 'Exif\0')) return 'exif';
    if (startsWithAscii(data, XMP_ID)) return 'xmp';
    if (startsWithAscii(data, XMP_EXT_ID)) return 'xmp-ext';
    return 'app';
  }
  if (m === 0xe2) {
    if (startsWithAscii(data, 'ICC_PROFILE\0')) return 'icc';
    if (startsWithAscii(data, 'MPF\0')) return 'mpf';
    return 'app';
  }
  if (m === 0xeb) return 'c2pa'; // APP11 carries JUMBF / Content Credentials
  if (m === 0xed) return 'iptc';
  if (m === 0xee) return startsWithAscii(data, 'Adobe') ? 'adobe' : 'app';
  if (m >= 0xe3 && m <= 0xef) return 'app';
  if (m === 0xfe) return 'comment';
  return 'image';
}

function analyzeJpeg(bytes) {
  const { segments, trailerStart } = walkJpeg(bytes);
  const findings = [];
  const blocks = [];
  let orientation = 1;
  let hasIcc = false;
  for (const seg of segments) {
    if (seg.marker === 'scan') continue;
    const kind = classifyJpegSegment(bytes, seg);
    const data = bytes.subarray(seg.dataStart, seg.end);
    const size = seg.end - seg.start;
    switch (kind) {
      case 'exif': {
        const tiff = parseTiff(data.subarray(6));
        orientation = orientationOf(tiff);
        findings.push(...exifFindings(tiff));
        blocks.push({ name: 'EXIF', size });
        break;
      }
      case 'xmp':
        findings.push(...xmpFindings(utf8.decode(data.subarray(XMP_ID.length))));
        blocks.push({ name: 'XMP', size });
        break;
      case 'xmp-ext':
        blocks.push({ name: 'Extended XMP', size });
        break;
      case 'iptc':
        findings.push({ category: 'text', severity: 'medium', label: 'IPTC / Photoshop info', value: 'Captions, names, places or copyright added by editing apps', source: 'IPTC' });
        blocks.push({ name: 'IPTC / Photoshop', size });
        break;
      case 'comment': {
        const text = cleanText(utf8.decode(data));
        if (text) findings.push({ category: 'text', severity: 'medium', label: 'Comment', value: text.slice(0, 300), source: 'JPEG comment' });
        blocks.push({ name: 'Comment', size });
        break;
      }
      case 'mpf':
        findings.push({ category: 'hidden', severity: 'medium', label: 'Extra embedded images', value: 'Multi-picture data (depth maps or previews)', source: 'MPF' });
        blocks.push({ name: 'Multi-picture index', size });
        break;
      case 'c2pa':
        findings.push({ category: 'hidden', severity: 'medium', label: 'Content Credentials', value: 'Provenance data that can include creator identity and edit history', source: 'C2PA' });
        blocks.push({ name: 'Content Credentials', size });
        break;
      case 'jfxx':
        findings.push({ category: 'hidden', severity: 'low', label: 'Preview thumbnail', value: 'A small copy of the photo', source: 'JFIF' });
        blocks.push({ name: 'JFIF thumbnail', size });
        break;
      case 'jfif':
        if (jfifExtraBytes(data)) {
          if (data[12] && data[13]) findings.push({ category: 'hidden', severity: 'low', label: 'Preview thumbnail', value: 'A small copy of the photo', source: 'JFIF' });
          blocks.push({ name: 'JFIF thumbnail', size: jfifExtraBytes(data) });
        }
        break;
      case 'app':
        blocks.push({ name: `${JPEG_MARKER_NAMES[seg.marker] || 'APP' + (seg.marker - 0xe0)} app data`, size });
        break;
      case 'icc':
        hasIcc = true;
        break;
      default:
        break;
    }
  }
  const trailer = bytes.length - trailerStart;
  if (trailer > 0) {
    // Ignore a few padding bytes some encoders leave behind.
    const meaningful = bytes.subarray(trailerStart).some((b) => b !== 0 && b !== 0xff);
    if (meaningful) {
      findings.push({
        category: 'hidden',
        severity: trailer > 64 * 1024 ? 'high' : 'medium',
        label: 'Hidden data after the image',
        value: `${formatBytes(trailer)} appended to the file (for example a motion-photo video or extra images)`,
        source: 'File trailer',
      });
    }
    blocks.push({ name: 'Data after end of image', size: trailer });
  }
  return { findings, blocks, orientation, hasIcc };
}

function orientationSegment(orientation) {
  // Minimal EXIF holding only the Orientation tag, so cleaned photos are not shown sideways.
  return Uint8Array.from([
    0xff, 0xe1, 0x00, 0x22, // APP1, length 34
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00, // "Exif\0\0"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // big-endian TIFF header, IFD0 at 8
    0x00, 0x01, // 1 entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00, // Orientation SHORT
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ]);
}

function stripJpeg(bytes, opts) {
  const { segments } = walkJpeg(bytes);
  const parts = [bytes.subarray(0, 2)]; // SOI
  let insertAt = 1;
  let orientation = 1;
  let firstSegment = true;
  for (const seg of segments) {
    const piece = bytes.subarray(seg.start, seg.end);
    if (seg.marker === 'scan') {
      parts.push(piece);
      continue;
    }
    const kind = classifyJpegSegment(bytes, seg);
    let keep;
    switch (kind) {
      case 'jfif':
      case 'adobe':
      case 'image':
        keep = true;
        break;
      case 'icc':
        keep = opts.keepColorProfile;
        break;
      case 'exif': {
        orientation = orientationOf(parseTiff(bytes.subarray(seg.dataStart + 6, seg.end)));
        keep = false;
        break;
      }
      default:
        keep = false;
    }
    if (keep) {
      const jfifThumb = kind === 'jfif' && jfifExtraBytes(bytes.subarray(seg.dataStart, seg.end)) > 0;
      parts.push(jfifThumb ? jfifWithoutThumbnail(bytes.subarray(seg.dataStart, seg.end)) : piece);
      if (firstSegment && kind === 'jfif') insertAt = parts.length;
    }
    firstSegment = false;
    if (seg.marker === 0xd9) break; // anything after the end-of-image marker is dropped
  }
  if (opts.keepOrientation && orientation !== 1) parts.splice(insertAt, 0, orientationSegment(orientation));
  return concat(parts);
}

// ---------------------------------------------------------------- PNG

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'sBIT', 'sRGB', 'cICP', 'mDCV', 'mDCv', 'cLLI', 'cLLi', 'bKGD', 'hIST', 'pHYs', 'acTL', 'fcTL', 'fdAT']);

function walkPng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunks = [];
  let i = 8;
  let end = bytes.length;
  while (i + 12 <= bytes.length) {
    const len = view.getUint32(i);
    const type = ascii(bytes, i + 4, 4);
    const chunkEnd = i + 12 + len;
    if (chunkEnd > bytes.length) throw new Error('This PNG file is cut off.');
    chunks.push({ type, start: i, end: chunkEnd, dataStart: i + 8, dataEnd: i + 8 + len });
    i = chunkEnd;
    if (type === 'IEND') {
      end = i;
      break;
    }
  }
  return { chunks, trailerStart: end };
}

function pngTextFinding(keyword, value, compressed) {
  const k = keyword.toLowerCase();
  const shown = compressed ? '(compressed text)' : value.slice(0, 300);
  if (['parameters', 'prompt', 'workflow', 'invokeai_metadata', 'sd-metadata', 'dream'].includes(k)) {
    return { category: 'text', severity: 'medium', label: 'AI generation prompt / settings', value: shown, source: 'PNG text' };
  }
  if (['author', 'copyright', 'artist'].includes(k)) return { category: 'people', severity: 'high', label: keyword, value: shown, source: 'PNG text' };
  if (k === 'software') return { category: 'software', severity: 'low', label: 'Software', value: shown, source: 'PNG text' };
  if (k === 'creation time') return { category: 'time', severity: 'low', label: 'Creation time', value: shown, source: 'PNG text' };
  return { category: 'text', severity: 'medium', label: `Text: ${keyword}`, value: shown, source: 'PNG text' };
}

function analyzePng(bytes) {
  const { chunks, trailerStart } = walkPng(bytes);
  const findings = [];
  const blocks = [];
  let hasIcc = false;
  let orientation = 1;
  for (const c of chunks) {
    const data = bytes.subarray(c.dataStart, c.dataEnd);
    const size = c.end - c.start;
    if (c.type === 'iCCP') {
      hasIcc = true;
      continue;
    }
    if (PNG_KEEP.has(c.type)) continue;
    if (c.type === 'tEXt' || c.type === 'zTXt' || c.type === 'iTXt') {
      const nul = data.indexOf(0);
      const keyword = cleanText(utf8.decode(data.subarray(0, nul < 0 ? data.length : nul))) || 'text';
      let value = '';
      let compressed = c.type === 'zTXt';
      if (c.type === 'tEXt') value = cleanText(utf8.decode(data.subarray(nul + 1)));
      if (c.type === 'iTXt') {
        compressed = data[nul + 1] === 1;
        // iTXt: keyword\0 compFlag compMethod lang\0 translated\0 text
        let p = nul + 3;
        const langEnd = data.indexOf(0, p);
        const trEnd = langEnd >= 0 ? data.indexOf(0, langEnd + 1) : -1;
        if (trEnd >= 0) value = cleanText(utf8.decode(data.subarray(trEnd + 1)));
      }
      if (keyword === 'XML:com.adobe.xmp' && !compressed) findings.push(...xmpFindings(value));
      else if (/^Raw profile type (exif|APP1)$/i.test(keyword) && !compressed) findings.push(...exifFindings(parseImageMagickExif(value), 'EXIF'));
      else findings.push(pngTextFinding(keyword, value, compressed));
      blocks.push({ name: `${c.type} "${keyword}"`, size });
    } else if (c.type === 'eXIf') {
      const tiff = parseTiff(tiffFromExifPayload(data) || data);
      orientation = orientationOf(tiff);
      findings.push(...exifFindings(tiff));
      blocks.push({ name: 'EXIF', size });
    } else if (c.type === 'tIME') {
      findings.push({ category: 'time', severity: 'low', label: 'Last modified time', value: pngTime(data), source: 'PNG' });
      blocks.push({ name: 'Modification time', size });
    } else if (c.type === 'caBX') {
      findings.push({ category: 'hidden', severity: 'medium', label: 'Content Credentials', value: 'Provenance data that can include creator identity and edit history', source: 'C2PA' });
      blocks.push({ name: 'Content Credentials', size });
    } else {
      blocks.push({ name: `"${c.type}" data`, size });
      findings.push({ category: 'hidden', severity: 'low', label: 'Other embedded data', value: `"${c.type}" block (${formatBytes(size)})`, source: 'PNG' });
    }
  }
  const trailer = bytes.length - trailerStart;
  if (trailer > 0) {
    findings.push({ category: 'hidden', severity: 'medium', label: 'Hidden data after the image', value: `${formatBytes(trailer)} appended to the file`, source: 'File trailer' });
    blocks.push({ name: 'Data after end of image', size: trailer });
  }
  return { findings, blocks, orientation, hasIcc };
}

function pngTime(d) {
  if (d.length < 7) return 'present';
  const p = (n) => String(n).padStart(2, '0');
  return `${(d[0] << 8) | d[1]}-${p(d[2])}-${p(d[3])} ${p(d[4])}:${p(d[5])}:${p(d[6])} UTC`;
}

function parseImageMagickExif(text) {
  // Format: "\nexif\n   <length>\n<hex digits...>"
  const m = /^\s*\w+\s+(\d+)\s+([\s\S]*)$/.exec(text);
  if (!m) return null;
  const hex = m[2].replace(/[^0-9a-f]/gi, '');
  const bytes = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  const tiff = tiffFromExifPayload(bytes);
  return tiff ? parseTiff(tiff) : null;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function stripPng(bytes, opts) {
  const { chunks } = walkPng(bytes);
  const parts = [bytes.subarray(0, 8)];
  for (const c of chunks) {
    if (PNG_KEEP.has(c.type) || (c.type === 'iCCP' && opts.keepColorProfile)) parts.push(bytes.subarray(c.start, c.end));
    else if (c.type === 'eXIf' && opts.keepOrientation) {
      // Browsers rotate PNGs by their EXIF orientation too: keep just that tag, in the same place.
      const data = bytes.subarray(c.dataStart, c.dataEnd);
      const orientation = orientationOf(parseTiff(tiffFromExifPayload(data) || data));
      if (orientation !== 1) parts.push(pngChunk('eXIf', orientationSegment(orientation).subarray(10)));
    }
  }
  return concat(parts);
}

// ---------------------------------------------------------------- WebP

const WEBP_KEEP = new Set(['VP8 ', 'VP8L', 'VP8X', 'ANIM', 'ANMF', 'ALPH']);

function walkWebp(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffEnd = Math.min(bytes.length, 8 + view.getUint32(4, true));
  const chunks = [];
  let i = 12;
  while (i + 8 <= riffEnd) {
    const type = ascii(bytes, i, 4);
    const size = view.getUint32(i + 4, true);
    const dataEnd = i + 8 + size;
    if (dataEnd > bytes.length) throw new Error('This WebP file is cut off.');
    const end = Math.min(dataEnd + (size & 1), bytes.length);
    chunks.push({ type, start: i, end, dataStart: i + 8, dataEnd });
    i = end;
  }
  return { chunks, trailerStart: riffEnd };
}

function analyzeWebp(bytes) {
  const { chunks, trailerStart } = walkWebp(bytes);
  const findings = [];
  const blocks = [];
  let hasIcc = false;
  let orientation = 1;
  const extended = chunks.some((c) => c.type === 'VP8X'); // stripWebp keeps the flag only then
  for (const c of chunks) {
    const data = bytes.subarray(c.dataStart, c.dataEnd);
    const size = c.end - c.start;
    if (c.type === 'ICCP') {
      hasIcc = true;
      continue;
    }
    if (WEBP_KEEP.has(c.type)) continue;
    if (c.type === 'EXIF') {
      const tiff = parseTiff(tiffFromExifPayload(data) || data);
      if (orientation === 1 && extended) orientation = orientationOf(tiff);
      findings.push(...exifFindings(tiff));
      blocks.push({ name: 'EXIF', size });
    } else if (c.type === 'XMP ') {
      findings.push(...xmpFindings(utf8.decode(data)));
      blocks.push({ name: 'XMP', size });
    } else {
      blocks.push({ name: `"${c.type.trim()}" data`, size });
      findings.push({ category: 'hidden', severity: 'low', label: 'Other embedded data', value: `"${c.type.trim()}" block (${formatBytes(size)})`, source: 'WebP' });
    }
  }
  const trailer = bytes.length - trailerStart;
  if (trailer > 0) {
    findings.push({ category: 'hidden', severity: 'medium', label: 'Hidden data after the image', value: `${formatBytes(trailer)} appended to the file`, source: 'File trailer' });
    blocks.push({ name: 'Data after end of image', size: trailer });
  }
  return { findings, blocks, orientation, hasIcc };
}

function stripWebp(bytes, opts) {
  const { chunks } = walkWebp(bytes);
  const extended = chunks.some((c) => c.type === 'VP8X'); // only this layout may carry EXIF
  const parts = [];
  let keptIcc = false;
  let keptExif = false;
  for (const c of chunks) {
    if (WEBP_KEEP.has(c.type) || (c.type === 'ICCP' && opts.keepColorProfile)) {
      if (c.type === 'ICCP') keptIcc = true;
      parts.push(bytes.slice(c.start, c.end));
    } else if (c.type === 'EXIF' && opts.keepOrientation && extended && !keptExif) {
      // Like JPEG and PNG: keep just the rotation flag, in the same place. Chromium ignores it in
      // WebP, but apps that apply it would otherwise show the cleaned copy sideways.
      const data = bytes.subarray(c.dataStart, c.dataEnd);
      const orientation = orientationOf(parseTiff(tiffFromExifPayload(data) || data));
      if (orientation !== 1) {
        const tiff = orientationSegment(orientation).subarray(10); // 26 bytes, even: no padding
        const chunk = new Uint8Array(8 + tiff.length);
        chunk.set([0x45, 0x58, 0x49, 0x46, tiff.length, 0, 0, 0]); // "EXIF", little-endian size
        chunk.set(tiff, 8);
        parts.push(chunk);
        keptExif = true;
      }
    }
  }
  for (const p of parts) {
    if (ascii(p, 0, 4) === 'VP8X' && p.length >= 9) {
      // Flags byte: clear EXIF (0x08) unless the rotation flag stays, XMP (0x04), and ICC (0x20)
      // if we dropped it.
      p[8] &= ~((keptExif ? 0 : 0x08) | 0x04 | (keptIcc ? 0 : 0x20));
    }
  }
  const body = concat(parts);
  const out = new Uint8Array(12 + body.length);
  out.set(bytes.subarray(0, 12));
  new DataView(out.buffer).setUint32(4, 4 + body.length, true);
  out.set(body, 12);
  return out;
}

// ---------------------------------------------------------------- GIF

function walkGif(bytes) {
  const blocks = [];
  let i = 13;
  const flags = bytes[10];
  if (flags & 0x80) i += 3 * (1 << ((flags & 7) + 1)); // global color table
  blocks.push({ kind: 'header', start: 0, end: i });
  const skipSubBlocks = (p) => {
    while (p < bytes.length) {
      const n = bytes[p];
      p += 1 + n;
      if (n === 0) return p;
    }
    throw new Error('This GIF file is cut off.');
  };
  while (i < bytes.length) {
    const b = bytes[i];
    if (b === 0x3b) {
      blocks.push({ kind: 'trailer', start: i, end: i + 1 });
      i += 1;
      break;
    }
    if (b === 0x2c) {
      let p = i + 10;
      const f = bytes[i + 9];
      if (f & 0x80) p += 3 * (1 << ((f & 7) + 1));
      p += 1; // LZW minimum code size
      p = skipSubBlocks(p);
      blocks.push({ kind: 'image', start: i, end: p });
      i = p;
    } else if (b === 0x21) {
      const label = bytes[i + 1];
      let appId = '';
      if (label === 0xff) appId = ascii(bytes, i + 3, 11);
      const end = skipSubBlocks(i + 2);
      blocks.push({ kind: 'ext', label, appId, start: i, end });
      i = end;
    } else {
      throw new Error('This GIF file is damaged.');
    }
  }
  return { blocks, trailerStart: i };
}

function gifKeep(block) {
  if (block.kind !== 'ext') return true;
  if (block.label === 0xf9 || block.label === 0x01) return true; // frame timing, plain-text frames
  if (block.label === 0xff && /^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(block.appId)) return true; // looping
  return false;
}

function analyzeGif(bytes) {
  const { blocks: parts, trailerStart } = walkGif(bytes);
  const findings = [];
  const blocks = [];
  for (const b of parts) {
    if (gifKeep(b)) continue;
    const size = b.end - b.start;
    if (b.label === 0xfe) {
      let text = '';
      for (let p = b.start + 2; p < b.end && bytes[p]; p += 1 + bytes[p]) text += utf8.decode(bytes.subarray(p + 1, p + 1 + bytes[p]));
      text = cleanText(text);
      if (text) findings.push({ category: 'text', severity: 'medium', label: 'Comment', value: text.slice(0, 300), source: 'GIF' });
      blocks.push({ name: 'Comment', size });
    } else if (b.appId.startsWith('XMP Data')) {
      const raw = utf8.decode(bytes.subarray(b.start + 14, b.end));
      findings.push(...xmpFindings(raw));
      blocks.push({ name: 'XMP', size });
    } else {
      blocks.push({ name: b.appId ? `"${b.appId.trim()}" app data` : 'Extension data', size });
    }
  }
  const trailer = bytes.length - trailerStart;
  if (trailer > 0) {
    findings.push({ category: 'hidden', severity: 'medium', label: 'Hidden data after the image', value: `${formatBytes(trailer)} appended to the file`, source: 'File trailer' });
    blocks.push({ name: 'Data after end of image', size: trailer });
  }
  return { findings, blocks, orientation: 1, hasIcc: false };
}

function stripGif(bytes) {
  const { blocks } = walkGif(bytes);
  return concat(blocks.filter(gifKeep).map((b) => bytes.subarray(b.start, b.end)));
}

// ---------------------------------------------------------------- HEIC / AVIF (read-only)

function analyzeIsoBmff(bytes) {
  // Best-effort: find the EXIF item by its signature. Cleaning these needs re-encoding (done by the UI).
  const findings = [];
  const limit = Math.min(bytes.length, 4 * 1024 * 1024);
  for (const sig of ['Exif\0\0MM\0*', 'Exif\0\0II*\0']) {
    const at = indexOfAscii(bytes, sig, 0, limit);
    if (at >= 0) {
      findings.push(...exifFindings(parseTiff(bytes.subarray(at + 6))));
      break;
    }
  }
  const xmp = indexOfAscii(bytes, '<x:xmpmeta', 0, limit);
  if (xmp >= 0) {
    const end = indexOfAscii(bytes, '</x:xmpmeta>', xmp, limit);
    if (end > 0) findings.push(...xmpFindings(utf8.decode(bytes.subarray(xmp, end))));
  }
  return { findings, blocks: [], orientation: 1, hasIcc: false };
}

// ---------------------------------------------------------------- public API

const SEVERITY_RANK = { high: 0, medium: 1, low: 2 };
const MAX_FINDINGS = 100;
const MAX_BLOCKS = 50;

/**
 * Keeps the lists short enough to show. Repeated blocks are merged ("Extended XMP ×12"), and a
 * crafted file with hundreds of thousands of tiny blocks gets one summary row for the rest
 * (listing them all froze the page). Findings must already be sorted, most serious first.
 */
function boundLists(findings, blocks) {
  const groups = new Map();
  for (const b of blocks) {
    const g = groups.get(b.name);
    if (g) {
      g.size += b.size;
      g.count++;
    } else groups.set(b.name, { name: b.name, size: b.size, count: 1 });
  }
  let merged = [...groups.values()].map((g) => ({ name: g.count > 1 ? `${g.name} ×${g.count}` : g.name, size: g.size }));
  if (merged.length > MAX_BLOCKS) {
    const rest = merged.slice(MAX_BLOCKS - 1);
    merged = [...merged.slice(0, MAX_BLOCKS - 1), { name: `${rest.length} more blocks`, size: rest.reduce((n, b) => n + b.size, 0) }];
  }
  if (findings.length > MAX_FINDINGS) {
    const rest = findings.length - (MAX_FINDINGS - 1);
    findings = [...findings.slice(0, MAX_FINDINGS - 1), { category: 'hidden', severity: 'low', label: 'More hidden data', value: `${rest} more items`, source: 'File' }];
  }
  return { findings, blocks: merged };
}

/** Reads an image and lists the hidden data in it. Never throws for unknown formats. */
export function analyze(bytes) {
  const format = detectFormat(bytes);
  let result;
  switch (format) {
    case 'jpeg':
      result = analyzeJpeg(bytes);
      break;
    case 'png':
      result = analyzePng(bytes);
      break;
    case 'webp':
      result = analyzeWebp(bytes);
      break;
    case 'gif':
      result = analyzeGif(bytes);
      break;
    case 'heic':
    case 'avif':
      result = analyzeIsoBmff(bytes);
      break;
    default:
      result = { findings: [], blocks: [], orientation: 1, hasIcc: false };
  }
  // The same fact is often stored twice (e.g. EXIF and XMP); show it once.
  const seen = new Set();
  result.findings = result.findings.filter((f) => {
    const key = `${f.label}\u0000${f.value.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  result.findings.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
  Object.assign(result, boundLists(result.findings, result.blocks));
  return { format, ...result };
}

export const DEFAULT_OPTIONS = Object.freeze({ keepColorProfile: true, keepOrientation: true });

/**
 * Removes hidden data without touching picture data. Returns the cleaned bytes.
 * Throws for formats that cannot be cleaned losslessly (the UI re-encodes those instead).
 */
export function scrub(bytes, options = {}) {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const format = detectFormat(bytes);
  switch (format) {
    case 'jpeg':
      return stripJpeg(bytes, opts);
    case 'png':
      return stripPng(bytes, opts);
    case 'webp':
      return stripWebp(bytes, opts);
    case 'gif':
      return stripGif(bytes);
    default:
      throw new Error('unsupported');
  }
}

/** Short summary words for a set of findings, e.g. ["location", "device"]. */
export function categoriesOf(findings) {
  return [...new Set(findings.map((f) => f.category))];
}
