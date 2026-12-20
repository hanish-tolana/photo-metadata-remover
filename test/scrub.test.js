import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, scrub, detectFormat, parseTiff } from '../app/scrub.js';

const fixture = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const labels = (report) => report.findings.map((f) => f.label);

// --- helpers that look inside files independently of the code under test

function jpegSegments(bytes) {
  const out = [];
  let i = 2;
  while (i < bytes.length) {
    while (bytes[i] === 0xff) i++;
    const m = bytes[i++];
    if (m === 0xd9) {
      out.push({ m, start: i - 2, end: i });
      break;
    }
    if (m >= 0xd0 && m <= 0xd7) continue;
    const len = (bytes[i] << 8) | bytes[i + 1];
    out.push({ m, start: i - 2, end: i + len, data: bytes.subarray(i + 2, i + len) });
    i += len;
    if (m === 0xda) {
      while (i < bytes.length && !(bytes[i] === 0xff && bytes[i + 1] !== 0 && !(bytes[i + 1] >= 0xd0 && bytes[i + 1] <= 0xd7))) i++;
    }
  }
  return out;
}

/** Everything in a JPEG except APPn/COM segments, i.e. the picture itself. */
function jpegPictureBytes(bytes) {
  const segs = jpegSegments(bytes);
  const eoi = segs.at(-1);
  const parts = [];
  let cursor = 2;
  for (const s of segs) {
    const isMeta = (s.m >= 0xe0 && s.m <= 0xef) || s.m === 0xfe;
    if (isMeta) {
      parts.push(...bytes.subarray(cursor, s.start));
      cursor = s.end;
    }
  }
  parts.push(...bytes.subarray(cursor, eoi.end));
  return Uint8Array.from(parts);
}

function pngChunks(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset);
  const out = [];
  for (let i = 8; i + 12 <= bytes.length; ) {
    const len = v.getUint32(i);
    const type = String.fromCharCode(...bytes.subarray(i + 4, i + 8));
    out.push({ type, data: bytes.subarray(i + 8, i + 8 + len) });
    i += 12 + len;
    if (type === 'IEND') break;
  }
  return out;
}

function riffChunks(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset);
  const out = [];
  for (let i = 12; i + 8 <= bytes.length; ) {
    const type = String.fromCharCode(...bytes.subarray(i, i + 4));
    const size = v.getUint32(i + 4, true);
    out.push({ type, data: bytes.subarray(i + 8, i + 8 + size) });
    i += 8 + size + (size & 1);
  }
  return out;
}

// --- format detection

test('detects formats from file contents, not names', () => {
  assert.equal(detectFormat(fixture('photo.jpg')), 'jpeg');
  assert.equal(detectFormat(fixture('image.png')), 'png');
  assert.equal(detectFormat(fixture('image.webp')), 'webp');
  assert.equal(detectFormat(fixture('anim.gif')), 'gif');
  assert.equal(detectFormat(new Uint8Array([1, 2, 3, 4])), null);
});

// --- JPEG

test('JPEG: finds location, identity, device, time, text and trailer', () => {
  const r = analyze(fixture('photo.jpg'));
  const gps = r.findings.find((f) => f.label === 'GPS location' && f.source === 'EXIF');
  assert.ok(gps, 'GPS finding');
  assert.ok(Math.abs(gps.coords.lat - 48.8584) < 1e-4);
  assert.ok(Math.abs(gps.coords.lon - 2.2945) < 1e-4);
  assert.equal(gps.severity, 'high');
  const l = labels(r);
  for (const want of ['Artist / author', 'Camera / phone model', 'Camera serial number', 'Lens', 'Date and time taken', 'Software', 'Place name', 'Creator', 'Comment', 'Hidden data after the image']) {
    assert.ok(l.includes(want), `missing finding: ${want}`);
  }
  assert.equal(r.findings.find((f) => f.label === 'Camera / phone model').value, 'TestCam X100');
  assert.match(r.findings.find((f) => f.label === 'Date and time taken').value, /UTC\+02:00/);
  assert.equal(r.findings.find((f) => f.label === 'Place name').value, 'Paris, France');
  assert.equal(r.orientation, 6);
  assert.equal(r.hasIcc, true);
  // high severity first
  assert.equal(r.findings[0].severity, 'high');
});

test('JPEG: cleaning removes all of it and leaves the picture byte-identical', () => {
  const input = fixture('photo.jpg');
  const out = scrub(input);
  assert.deepEqual(analyze(out).findings, []);

  const segs = jpegSegments(out);
  const app1 = segs.filter((s) => s.m === 0xe1);
  assert.equal(app1.length, 1, 'only the tiny orientation EXIF remains');
  assert.equal(app1[0].end - app1[0].start, 36);
  const tiff = parseTiff(app1[0].data.subarray(6));
  assert.deepEqual([...tiff.ifd0.keys()], [0x0112]);
  assert.equal(tiff.ifd0.get(0x0112), 6);
  assert.ok(!segs.some((s) => s.m === 0xfe), 'no comments');
  assert.ok(segs.some((s) => s.m === 0xe2), 'ICC profile kept by default');
  assert.equal(segs.at(-1).m, 0xd9);
  assert.equal(segs.at(-1).end, out.length, 'nothing after end of image');

  assert.deepEqual(jpegPictureBytes(out), jpegPictureBytes(input.subarray(0, input.length - 25 * 40)));
  assert.ok(out.length < input.length);
});

test('JPEG: options can also drop the color profile and rotation', () => {
  const out = scrub(fixture('photo.jpg'), { keepColorProfile: false, keepOrientation: false });
  const segs = jpegSegments(out);
  assert.ok(!segs.some((s) => s.m >= 0xe1 && s.m <= 0xef));
  assert.equal(segs[0].m, 0xe0, 'JFIF header stays first');
});

test('JPEG: progressive files with restart markers keep every scan', () => {
  const input = fixture('progressive.jpg');
  assert.ok(labels(analyze(input)).includes('GPS location'));
  const out = scrub(input);
  assert.deepEqual(analyze(out).findings, []);
  const scans = (b) => jpegSegments(b).filter((s) => s.m === 0xda).length;
  assert.ok(scans(input) > 1);
  assert.equal(scans(out), scans(input));
  assert.deepEqual(jpegPictureBytes(out), jpegPictureBytes(input));
  assert.ok(!jpegSegments(out).some((s) => s.m === 0xe1), 'orientation 1 needs no EXIF');
});

test('JPEG: a file without metadata reports nothing and stays the same', () => {
  const input = fixture('plain.jpg');
  assert.deepEqual(analyze(input).findings, []);
  assert.deepEqual(scrub(input), input);
});

test('JPEG: damaged files give a clear error instead of a broken result', () => {
  const input = fixture('photo.jpg');
  assert.throws(() => scrub(input.subarray(0, 300)), /cut off|damaged/);
});

test('EXIF parser survives random corruption', () => {
  const input = fixture('photo.jpg');
  const exif = jpegSegments(input).find((s) => s.m === 0xe1);
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
  for (let round = 0; round < 400; round++) {
    const copy = input.slice();
    for (let k = 0; k < 8; k++) {
      const pos = exif.start + 10 + Math.floor(rand() * (exif.end - exif.start - 10));
      copy[pos] = Math.floor(rand() * 256);
    }
    assert.doesNotThrow(() => analyze(copy));
    const out = scrub(copy);
    assert.ok(!jpegSegments(out).some((s) => s.m === 0xe1 && s.end - s.start !== 36));
  }
});

// --- PNG

test('PNG: finds AI prompt, author, description and EXIF location', () => {
  const r = analyze(fixture('image.png'));
  const l = labels(r);
  for (const want of ['AI generation prompt / settings', 'Author', 'Text: Description', 'GPS location']) {
    assert.ok(l.includes(want), `missing finding: ${want}`);
  }
});

test('PNG: cleaning keeps only image chunks and identical pixel data', () => {
  const input = fixture('image.png');
  const out = scrub(input);
  assert.deepEqual(analyze(out).findings, []);
  const types = pngChunks(out).map((c) => c.type);
  assert.ok(!types.some((t) => ['tEXt', 'iTXt', 'zTXt', 'eXIf'].includes(t)), types.join(','));
  assert.ok(types.includes('iCCP'));
  const idat = (b) => pngChunks(b).filter((c) => c.type === 'IDAT').map((c) => [...c.data]);
  assert.deepEqual(idat(out), idat(input));
  assert.ok(!pngChunks(scrub(input, { keepColorProfile: false })).some((c) => c.type === 'iCCP'));
});

// --- WebP

test('WebP: finds EXIF and XMP data', () => {
  const l = labels(analyze(fixture('image.webp')));
  for (const want of ['GPS location', 'Camera serial number', 'Place name', 'Creator']) assert.ok(l.includes(want), want);
});

test('WebP: cleaning drops EXIF/XMP chunks and fixes the header', () => {
  const input = fixture('image.webp');
  const out = scrub(input);
  assert.deepEqual(analyze(out).findings, []);
  const chunks = riffChunks(out);
  assert.ok(!chunks.some((c) => c.type === 'EXIF' || c.type === 'XMP '));
  const vp8x = chunks.find((c) => c.type === 'VP8X');
  assert.equal(vp8x.data[0] & 0x0c, 0, 'EXIF and XMP flags cleared');
  assert.equal(vp8x.data[0] & 0x20, 0x20, 'ICC flag kept with profile');
  assert.equal(new DataView(out.buffer).getUint32(4, true), out.length - 8, 'RIFF size');
  const noIcc = scrub(input, { keepColorProfile: false });
  assert.equal(riffChunks(noIcc).find((c) => c.type === 'VP8X').data[0] & 0x20, 0);
  const image = (b) => riffChunks(b).filter((c) => c.type.startsWith('VP8 ') || c.type === 'VP8L' || c.type === 'ALPH').map((c) => [...c.data]);
  assert.deepEqual(image(out), image(input));
});

// --- GIF

test('GIF: removes comments and keeps animation frames and looping', () => {
  const input = fixture('anim.gif');
  const r = analyze(input);
  assert.ok(r.findings.some((f) => f.label === 'Comment' && f.value.includes('Baker Street')));
  const out = scrub(input);
  assert.deepEqual(analyze(out).findings, []);
  const text = Buffer.from(out).toString('latin1');
  assert.ok(!text.includes('Baker Street'));
  assert.ok(text.includes('NETSCAPE2.0'), 'loop setting kept');
  assert.equal(out.at(-1), 0x3b);
});

// --- unknown data

test('unknown data is reported as unsupported, not crashed on', () => {
  const junk = new Uint8Array(500).map((_, i) => (i * 37) & 0xff);
  assert.doesNotThrow(() => analyze(junk));
  assert.throws(() => scrub(junk), /unsupported/);
});
