import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, scrub, detectFormat, parseTiff } from '../app/scrub.js';
import { crc32 } from '../app/zip.js';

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

test('JPEG: a file with headers but no picture data is reported as cut off', () => {
  const input = fixture('plain.jpg');
  const sos = jpegSegments(input).find((s) => s.m === 0xda);
  assert.throws(() => scrub(input.subarray(0, sos.start)), /cut off/);
  assert.throws(() => analyze(Uint8Array.from([0xff, 0xd8, 0xff])), /cut off/);
});

test('JPEG: a preview thumbnail inside the JFIF header is found and removed', () => {
  const input = fixture('plain.jpg');
  const [jfif] = jpegSegments(input);
  assert.equal(jfif.m, 0xe0);
  // Same JFIF header, but with a 2x2 RGB thumbnail (12 bytes) after it.
  const thumb = Uint8Array.from([0xff, 0xe0, 0x00, 0x1c, ...jfif.data.subarray(0, 12), 2, 2, ...new Array(12).fill(0x7f)]);
  const withThumb = Uint8Array.from([0xff, 0xd8, ...thumb, ...input.subarray(jfif.end)]);
  assert.ok(labels(analyze(withThumb)).includes('Preview thumbnail'));
  const out = scrub(withThumb);
  assert.deepEqual(out, input, 'header rewritten to the plain 16-byte JFIF segment');
  assert.deepEqual(analyze(out).findings, []);
});

test('EXIF: sub-IFD pointers stored with the IFD type (13) are followed', () => {
  // Little-endian TIFF: IFD0 with one GPS pointer of type 13, GPS IFD with latitude/longitude.
  const b = new Uint8Array(200);
  const v = new DataView(b.buffer);
  b.set([0x49, 0x49, 0x2a, 0x00]);
  v.setUint32(4, 8, true);
  v.setUint16(8, 1, true);
  v.setUint16(10, 0x8825, true);
  v.setUint16(12, 13, true);
  v.setUint32(14, 1, true);
  v.setUint32(18, 26, true); // GPS IFD at 26
  v.setUint32(22, 0, true);
  const entries = [
    [0x0001, 2, 2, 0x4e], // "N"
    [0x0002, 5, 3, 100],
    [0x0003, 2, 2, 0x45], // "E"
    [0x0004, 5, 3, 124],
  ];
  v.setUint16(26, entries.length, true);
  entries.forEach(([tag, type, count, value], k) => {
    const e = 28 + k * 12;
    v.setUint16(e, tag, true);
    v.setUint16(e + 2, type, true);
    v.setUint32(e + 4, count, true);
    v.setUint32(e + 8, value, true);
  });
  for (const [off, deg] of [[100, 10], [124, 20]]) {
    [deg, 1, 30, 1, 0, 1].forEach((n, k) => v.setUint32(off + k * 4, n, true));
  }
  const tiff = parseTiff(b);
  assert.equal(tiff.gps.get(0x0001), 'N');
  const app1 = Uint8Array.from([0xff, 0xe1, 0x00, 2 + 6 + b.length, ...new TextEncoder().encode('Exif\0\0'), ...b]);
  const plain = fixture('plain.jpg');
  const jpeg = Uint8Array.from([0xff, 0xd8, ...app1, ...plain.subarray(2)]);
  const gps = analyze(jpeg).findings.find((f) => f.label === 'GPS location');
  assert.ok(gps, 'GPS found');
  assert.equal(gps.value, '10.50000, 20.50000');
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

test('PNG: the rotation flag in eXIf is kept on its own, like for JPEG', () => {
  const input = scrub(fixture('image.png')); // a PNG without any eXIf chunk
  // Insert an eXIf chunk (big-endian TIFF: camera model + Orientation 6) right after IHDR.
  const tiff = Uint8Array.from([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x02,
    0x01, 0x10, 0x00, 0x02, 0x00, 0x00, 0x00, 0x04, 0x53, 0x4e, 0x31, 0x00, // Model "SN1"
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00, // Orientation 6
    0x00, 0x00, 0x00, 0x00,
  ]);
  const body = Uint8Array.from([...new TextEncoder().encode('eXIf'), ...tiff]);
  const chunk = new Uint8Array(12 + tiff.length);
  const cv = new DataView(chunk.buffer);
  cv.setUint32(0, tiff.length);
  chunk.set(body, 4);
  cv.setUint32(8 + tiff.length, crc32(body));
  const ihdrEnd = 8 + 25;
  const png = Uint8Array.from([...input.subarray(0, ihdrEnd), ...chunk, ...input.subarray(ihdrEnd)]);
  assert.equal(analyze(png).orientation, 6);

  const out = scrub(png);
  assert.deepEqual(analyze(out).findings, []);
  const exif = pngChunks(out).filter((c) => c.type === 'eXIf');
  assert.equal(exif.length, 1);
  assert.deepEqual([...parseTiff(exif[0].data).ifd0.entries()], [[0x0112, 6]]);
  const types = pngChunks(out).map((c) => c.type);
  assert.ok(types.indexOf('eXIf') < types.indexOf('IDAT'), 'before the image data');
  assert.ok(!pngChunks(scrub(png, { keepOrientation: false })).some((c) => c.type === 'eXIf'));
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

test('WebP: the rotation flag in EXIF is kept on its own, like for JPEG and PNG', () => {
  const base = scrub(fixture('image.webp')); // extended (VP8X) WebP without EXIF or XMP
  const tiff = Uint8Array.from([
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x02,
    0x01, 0x10, 0x00, 0x02, 0x00, 0x00, 0x00, 0x04, 0x53, 0x4e, 0x31, 0x00, // Model "SN1"
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x06, 0x00, 0x00, // Orientation 6
    0x00, 0x00, 0x00, 0x00,
  ]);
  const chunk = new Uint8Array(8 + tiff.length);
  chunk.set(new TextEncoder().encode('EXIF'));
  new DataView(chunk.buffer).setUint32(4, tiff.length, true);
  chunk.set(tiff, 8);
  const webp = Uint8Array.from([...base, ...chunk]);
  new DataView(webp.buffer).setUint32(4, webp.length - 8, true);
  webp[20] |= 0x08; // VP8X: has EXIF
  const r = analyze(webp);
  assert.equal(r.orientation, 6);
  assert.ok(labels(r).includes('Camera / phone model'));

  const out = scrub(webp);
  assert.deepEqual(analyze(out).findings, []);
  const exif = riffChunks(out).filter((c) => c.type === 'EXIF');
  assert.equal(exif.length, 1);
  assert.deepEqual([...parseTiff(exif[0].data).ifd0.entries()], [[0x0112, 6]]);
  assert.equal(riffChunks(out).find((c) => c.type === 'VP8X').data[0] & 0x08, 0x08, 'EXIF flag stays set');
  assert.equal(new DataView(out.buffer).getUint32(4, true), out.length - 8, 'RIFF size');

  const none = scrub(webp, { keepOrientation: false });
  assert.ok(!riffChunks(none).some((c) => c.type === 'EXIF'));
  assert.equal(riffChunks(none).find((c) => c.type === 'VP8X').data[0] & 0x08, 0);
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

// --- crafted files (must not freeze the page or use gigabytes)

const latin1 = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const cat = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));

function withPngChunks(png, chunks) {
  const out = [png.subarray(0, png.length - 12)];
  for (const [type, data] of chunks) {
    const c = new Uint8Array(12 + data.length);
    const v = new DataView(c.buffer);
    v.setUint32(0, data.length);
    c.set(latin1(type), 4);
    c.set(data, 8);
    v.setUint32(8 + data.length, crc32(c.subarray(4, 8 + data.length)));
    out.push(c);
  }
  out.push(png.subarray(png.length - 12));
  const all = new Uint8Array(out.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of out) {
    all.set(p, o);
    o += p.length;
  }
  return all;
}

const timed = (fn) => {
  const t = performance.now();
  const value = fn();
  return { value, ms: performance.now() - t };
};

test('crafted text and XMP blocks are read in linear time', () => {
  const png = scrub(fixture('image.png'));
  const xmp = (xml) => ['iTXt', latin1(`XML:com.adobe.xmp\0\0\0\0\0${xml}`)];
  const nuls = new Uint8Array(1 << 20);
  const crafted = withPngChunks(png, [
    ['tEXt', cat(latin1('Comment\0'), nuls, latin1('x'))], // 1 MB of NULs, then a letter
    xmp(`<dc:creator>${'<'.repeat(200000)}</dc:creator>`),
    xmp('<dc:description>'.repeat(60000)),
    xmp(`<x exif:GPSLatitude="1${' '.repeat(200000)}x" exif:GPSLongitude="2"/>`),
    xmp('<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Ok</rdf:li></rdf:Alt></dc:title><dc:creator><rdf:Seq><rdf:li>Jane Example</rdf:li></rdf:Seq></dc:creator>'),
  ]);
  const { value: r, ms } = timed(() => analyze(crafted));
  assert.ok(ms < 3000, `took ${Math.round(ms)} ms`); // minutes before the fix
  assert.ok(r.findings.some((f) => f.label === 'Comment' || f.label === 'Text: Comment'));
  assert.ok(r.findings.some((f) => f.label === 'Creator' && f.value === 'Jane Example'), 'normal XMP still read');
  assert.ok(!r.findings.some((f) => f.label === 'GPS location'), 'a 200 kB string is not a coordinate');
  assert.deepEqual(analyze(scrub(crafted)).findings, []);
});

test('XMP: XML escapes are shown as plain text', () => {
  const xml =
    '<rdf:Description photoshop:City="Smith &amp; Sons &#xA9; &#169;"><dc:creator><rdf:Seq><rdf:li>&lt;Jane&gt; &quot;J&quot; O&apos;Neil</rdf:li></rdf:Seq></dc:creator><mwg-rs:Name>A &amp; B</mwg-rs:Name></rdf:Description>';
  const png = withPngChunks(scrub(fixture('image.png')), [['iTXt', latin1(`XML:com.adobe.xmp\0\0\0\0\0${xml}`)]]);
  const value = (label) => analyze(png).findings.find((f) => f.label === label)?.value;
  assert.equal(value('Place name'), 'Smith & Sons © ©');
  assert.equal(value('Creator'), '<Jane> "J" O\'Neil');
  assert.equal(value('People tagged in photo'), 'A & B');
});

test('EXIF with thousands of entries pointing at one large value stays fast and small', () => {
  // 60 000 SHORT arrays of 500 000 values each, all at the same offset: 30 billion values.
  const n = 60000;
  const count = 500000;
  const tableEnd = 8 + 2 + n * 12 + 4;
  const t = new Uint8Array(tableEnd + count * 2);
  const v = new DataView(t.buffer);
  t.set(latin1('MM\0*'));
  v.setUint32(4, 8);
  v.setUint16(8, n);
  for (let i = 0; i < n; i++) {
    const e = 10 + i * 12;
    v.setUint16(e, i === 0 ? 0x0112 : 0x1000 + i);
    v.setUint16(e + 2, 3);
    v.setUint32(e + 4, i === 0 ? 1 : count);
    v.setUint32(e + 8, i === 0 ? 0x00060000 : tableEnd); // entry 0: Orientation 6, inline
  }
  const { value: tiff, ms } = timed(() => parseTiff(t));
  assert.ok(ms < 2000, `took ${Math.round(ms)} ms`); // ran out of memory before the fix
  assert.equal(tiff.ifd0.get(0x0112), 6, 'small values are still read');
  assert.deepEqual(tiff.ifd0.get(0x1001), { length: count * 2 }, 'huge ones are only measured');
  const png = withPngChunks(scrub(fixture('image.png')), [['eXIf', t]]);
  assert.equal(analyze(png).orientation, 6);
});

test('a flood of tiny blocks is merged and capped instead of listed one by one', () => {
  const plain = fixture('plain.jpg');
  const app3 = new Uint8Array(4000).map((_, i) => [0xff, 0xe3, 0x00, 0x02][i % 4]); // 1000 empty APP3 segments
  const rst = new Uint8Array(2000).map((_, i) => (i % 2 ? 0xd0 : 0xff)); // 1000 stray restart markers
  const jpeg = cat(plain.subarray(0, 2), app3, rst, plain.subarray(2));
  assert.deepEqual(analyze(jpeg).blocks, [{ name: 'APP3 app data ×1000', size: 4000 }]);
  assert.deepEqual(scrub(jpeg), plain, 'stray restart markers outside the picture data are dropped');

  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const unknown = Array.from({ length: 300 }, (_, i) => [`q${letters[i % 26]}${letters[Math.floor(i / 26) % 26]}x`, new Uint8Array(0)]);
  const r = analyze(withPngChunks(scrub(fixture('image.png')), unknown));
  assert.equal(r.findings.length, 100);
  assert.deepEqual(r.findings.at(-1), { category: 'hidden', severity: 'low', label: 'More hidden data', value: '201 more items', source: 'File' });
  assert.equal(r.blocks.length, 50);
  assert.equal(r.blocks.at(-1).name, '251 more blocks');
});

// --- unknown data

test('unknown data is reported as unsupported, not crashed on', () => {
  const junk = new Uint8Array(500).map((_, i) => (i * 37) & 0xff);
  assert.doesNotThrow(() => analyze(junk));
  assert.throws(() => scrub(junk), /unsupported/);
});
