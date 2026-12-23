import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TOOL_DEFAULTS,
  PRESETS,
  presetTools,
  activePreset,
  normalizeTools,
  targetSize,
  needsRedraw,
  outputFormat,
  fitToBytes,
  encodeQuality,
  renderName,
  planNames,
  patternIsUnique,
  describeTools,
  todayStamp,
} from '../app/tools.js';
import { uniqueNames } from '../app/zip.js';

const tools = (over) => normalizeTools({ ...TOOL_DEFAULTS, ...over });

test('defaults change nothing, so cleaning stays lossless', () => {
  assert.equal(needsRedraw(tools()), false);
  assert.deepEqual(targetSize(4032, 3024, tools()), { width: 4032, height: 3024 });
  assert.equal(describeTools(tools()), '');
});

test('broken stored settings fall back to safe values', () => {
  const t = normalizeTools({ resize: 'bogus', percent: 'abc', longest: -5, quality: 900, maxKB: 0, rename: 42, start: -3, reduce: 'yes' });
  assert.equal(t.resize, 'none');
  assert.equal(t.percent, 50);
  assert.equal(t.longest, 16);
  assert.equal(t.quality, 100);
  assert.equal(t.maxKB, 5);
  assert.equal(t.rename, '');
  assert.equal(t.start, 0);
  assert.equal(t.reduce, 'off');
});

test('percent scales both sides and may enlarge', () => {
  assert.deepEqual(targetSize(4000, 3000, tools({ resize: 'percent', percent: 50 })), { width: 2000, height: 1500 });
  assert.deepEqual(targetSize(400, 300, tools({ resize: 'percent', percent: 200 })), { width: 800, height: 600 });
});

test('longest side keeps the shape and does not enlarge unless asked', () => {
  assert.deepEqual(targetSize(4032, 3024, tools({ resize: 'longest', longest: 1600 })), { width: 1600, height: 1200 });
  assert.deepEqual(targetSize(3024, 4032, tools({ resize: 'longest', longest: 1600 })), { width: 1200, height: 1600 });
  assert.deepEqual(targetSize(800, 600, tools({ resize: 'longest', longest: 1600 })), { width: 800, height: 600 });
  assert.deepEqual(targetSize(800, 600, tools({ resize: 'longest', longest: 1600, enlarge: true })), { width: 1600, height: 1200 });
});

test('fit inside a box uses the tighter side', () => {
  const t = tools({ resize: 'box', boxWidth: 1920, boxHeight: 1080 });
  assert.deepEqual(targetSize(4000, 3000, t), { width: 1440, height: 1080 });
  assert.deepEqual(targetSize(4000, 1000, t), { width: 1920, height: 480 });
});

test('sizes never reach zero or pass the canvas limit', () => {
  assert.deepEqual(targetSize(5000, 3, tools({ resize: 'percent', percent: 1 })), { width: 50, height: 1 });
  const big = targetSize(10000, 5000, tools({ resize: 'percent', percent: 400 }));
  assert.equal(big.width, 16384);
  assert.equal(big.height, 8192);
});

test('saved format follows the choice, else the source', () => {
  assert.equal(outputFormat('jpeg', tools()), 'jpeg');
  assert.equal(outputFormat('gif', tools()), 'png');
  assert.equal(outputFormat('heic', tools()), 'jpeg');
  assert.equal(outputFormat('bmp', tools(), { hasAlpha: true }), 'png');
  assert.equal(outputFormat('png', tools({ format: 'webp' })), 'webp');
  assert.equal(needsRedraw(tools({ format: 'webp' })), true);
  assert.equal(needsRedraw(tools({ reduce: 'limit' })), true);
  assert.equal(encodeQuality(tools({ reduce: 'quality', quality: 60 })), 0.6);
  assert.equal(encodeQuality(tools({ reduce: 'limit', quality: 60 })), 0.9);
});

// A pretend encoder: size grows with quality and with the pixel count.
const fakeEncode = (full) => async (q, scale) => new Uint8Array(Math.round(full * (0.2 + 0.8 * q) * scale * scale));

test('size limit: already small enough stays at the chosen quality', async () => {
  const r = await fitToBytes(fakeEncode(100_000), 200_000, { quality: 0.82 });
  assert.equal(r.fits, true);
  assert.equal(r.quality, 0.82);
  assert.equal(r.scale, 1);
});

test('size limit: lowers quality first and lands just under the limit', async () => {
  const r = await fitToBytes(fakeEncode(1_000_000), 600_000, { quality: 0.9 });
  assert.equal(r.fits, true);
  assert.equal(r.scale, 1);
  assert.ok(r.bytes.length <= 600_000);
  assert.ok(r.bytes.length > 540_000, `uses most of the budget, got ${r.bytes.length}`);
  assert.ok(r.quality < 0.9 && r.quality >= 0.3);
});

test('size limit: shrinks the picture when quality alone is not enough', async () => {
  const r = await fitToBytes(fakeEncode(10_000_000), 200_000, { quality: 0.8 });
  assert.equal(r.fits, true);
  assert.ok(r.scale < 1);
  assert.ok(r.bytes.length <= 200_000);
});

test('size limit: PNG has no quality, so only the size changes', async () => {
  const calls = [];
  const encode = async (q, scale) => {
    calls.push(q);
    return new Uint8Array(Math.round(2_000_000 * scale * scale));
  };
  const r = await fitToBytes(encode, 500_000, { lossy: false, quality: 1 });
  assert.equal(r.fits, true);
  assert.ok(r.scale < 0.55);
  assert.ok(calls.every((q) => q === 1));
});

test('size limit: an impossible limit returns the smallest try and says so', async () => {
  const r = await fitToBytes(async () => new Uint8Array(50_000), 1_000, { quality: 0.8 });
  assert.equal(r.fits, false);
  assert.equal(r.bytes.length, 50_000);
});

test('rename tokens', () => {
  const ctx = { name: 'IMG_1234', index: 2, count: 12, start: 1, date: '2026-12-22', width: 1600, height: 1200 };
  assert.equal(renderName('', ctx), 'IMG_1234');
  assert.equal(renderName('trip-{n}', ctx), 'trip-03');
  assert.equal(renderName('trip-{n:4}', ctx), 'trip-0003');
  assert.equal(renderName('{date}_{name}_{w}x{h}', ctx), '2026-12-22_IMG_1234_1600x1200');
  assert.equal(renderName('{N} {NAME}', ctx), '03 IMG_1234');
  assert.equal(renderName('   ', ctx), 'IMG_1234');
  assert.equal(renderName('{unknown}', ctx), '{unknown}');
});

test('counter pads to fit the whole batch and honours the start number', () => {
  const ctx = (index, count, start) => ({ name: 'a', index, count, start, date: '', width: 0, height: 0 });
  assert.equal(renderName('{n}', ctx(0, 5, 1)), '01');
  assert.equal(renderName('{n}', ctx(0, 150, 1)), '001');
  assert.equal(renderName('{n}', ctx(4, 5, 98)), '102');
  assert.equal(renderName('{n}', ctx(0, 5, 98)), '098');
});

test('a batch gets ordered names with the right extensions', () => {
  const files = [
    { name: 'IMG_1.JPG', ext: '.jpg', width: 10, height: 10 },
    { name: 'shot.png', ext: '.webp', width: 10, height: 10 },
    { name: 'noext', ext: '.jpg', width: 10, height: 10 },
  ];
  assert.deepEqual(planNames(files, { rename: 'holiday-{n}', start: 1 }), ['holiday-01.JPG', 'holiday-02.webp', 'holiday-03.jpg']);
  assert.deepEqual(planNames(files, { suffix: true }), ['IMG_1-clean.JPG', 'shot-clean.webp', 'noext-clean.jpg']);
  assert.deepEqual(planNames(files, { rename: '{name}_web', suffix: true }), ['IMG_1_web-clean.JPG', 'shot_web-clean.webp', 'noext_web-clean.jpg']);
});

test('a pattern without a counter still gives every file its own name in the ZIP', () => {
  const files = [
    { name: 'a.jpg', ext: '.jpg' },
    { name: 'b.jpg', ext: '.jpg' },
  ];
  assert.equal(patternIsUnique('photo'), false);
  assert.equal(patternIsUnique('photo-{n:3}'), true);
  assert.deepEqual(uniqueNames(planNames(files, { rename: 'photo' })), ['photo.jpg', 'photo (2).jpg']);
});

test('summary line and date stamp', () => {
  assert.equal(describeTools(tools({ resize: 'percent', percent: 50, format: 'webp', reduce: 'limit', maxKB: 500, rename: 'x-{n}' })), '50% · WebP · under 500 KB · renamed');
  assert.equal(describeTools(tools({ resize: 'box', reduce: 'limit', maxKB: 2560 })), 'fit 1920×1080 · under 2.5 MB');
  assert.equal(describeTools(tools({ reduce: 'quality', quality: 70 })), 'quality 70');
  assert.equal(todayStamp(new Date(2026, 0, 5)), '2026-01-05');
});

test('every preset is recognised again after it is chosen', () => {
  for (const p of PRESETS) assert.equal(activePreset(presetTools(p.id)), p.id);
  assert.equal(presetTools('nope'), null);
  assert.equal(needsRedraw(presetTools('clean')), false);
  assert.equal(presetTools('100kb').maxKB, 100);
});

test('a preset keeps the renaming pattern and drops the other settings', () => {
  const t = presetTools('email', tools({ rename: 'trip-{n}', start: 7, resize: 'percent', percent: 10 }));
  assert.equal(t.rename, 'trip-{n}');
  assert.equal(t.start, 7);
  assert.equal(t.resize, 'longest');
  assert.equal(t.longest, 1920);
});

test('changed settings no longer match a preset, unless the change has no effect', () => {
  assert.equal(activePreset({ ...presetTools('email'), maxKB: 900 }), null);
  assert.equal(activePreset({ ...presetTools('clean'), quality: 12 }), 'clean');
});
