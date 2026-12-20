import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze } from '../app/scrub.js';
import { shortTime, tagText, pickTags, placeTags, clip } from '../app/tags.js';

const fixture = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

test('shortTime turns EXIF dates into short labels', () => {
  assert.equal(shortTime('2024:06:01 14:22:10 (UTC+02:00)'), 'Jun 1, 14:22');
  assert.equal(shortTime('2023-12-25T08:05:00'), 'Dec 25, 08:05');
  assert.equal(shortTime('sometime last summer'), 'sometime last summer');
  assert.equal(shortTime('2024:13:01 10:00:00'), '2024:13:01 10:00:00');
  assert.equal(clip('a'.repeat(40), 10).length, 10);
});

test('tags for the sample photo use the real values', () => {
  const { findings } = analyze(fixture('photo.jpg'));
  const tags = pickTags(findings);
  const texts = tags.map((t) => t.text);
  assert.equal(texts[0], '48.85840, 2.29450');
  assert.ok(texts.includes('Jane Example'));
  assert.ok(texts.includes('TestCam X100'));
  assert.ok(texts.includes('Jun 1, 14:22'));
  assert.ok(texts.some((t) => t.startsWith('“Shot at home')));
  assert.ok(tags.some((t) => t.icon === 'hidden'));
  assert.ok(tags.length <= 7);
  const more = tags.at(-1);
  assert.equal(more.category, 'more');
  assert.equal(more.text, `+${findings.length - (tags.length - 1)} more`);
  // Same findings in, same tags out (order of input does not matter).
  assert.deepEqual(pickTags([...findings].reverse()).map((t) => t.key).sort(), tags.map((t) => t.key).sort());
});

test('tags handle few or no findings', () => {
  assert.deepEqual(pickTags([]), []);
  assert.deepEqual(pickTags(null), []);
  const { findings } = analyze(fixture('anim.gif'));
  const tags = pickTags(findings);
  assert.equal(tags.length, 1);
  assert.equal(tags[0].icon, 'text');
  assert.equal(tagText({ category: 'device', label: 'Lens', value: 'TestLens 24mm' }), 'TestLens 24mm');
});

test('placeTags never overlaps, stays inside and is deterministic', () => {
  const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const sizes = [150, 120, 130, 110, 180, 140, 90].map((w) => ({ w, h: 32 }));
  for (const [W, H] of [
    [560, 420],
    [335, 251],
    [900, 500],
    [300, 225],
  ]) {
    const a = placeTags(keys, sizes, W, H, { margin: 12, gap: 8, reserveBottom: 52 });
    const b = placeTags(keys, sizes, W, H, { margin: 12, gap: 8, reserveBottom: 52 });
    assert.deepEqual(a, b, 'same input gives same positions');
    const rects = a.map((p, i) => p && { ...p, ...sizes[i] }).filter(Boolean);
    assert.ok(rects.length >= 4, `at least four tags fit in ${W}x${H}`);
    for (const r of rects) {
      assert.ok(Number.isInteger(r.x) && Number.isInteger(r.y));
      assert.ok(r.x >= 12 && r.y >= 12 && r.x + r.w <= W - 12 && r.y + r.h <= H - 12 - 52, `inside ${W}x${H}`);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const p = rects[i];
        const q = rects[j];
        const apart = p.x + p.w + 8 <= q.x || q.x + q.w + 8 <= p.x || p.y + p.h + 8 <= q.y || q.y + q.h + 8 <= p.y;
        assert.ok(apart, `tags ${i} and ${j} overlap in ${W}x${H}`);
      }
    }
  }
  // Too small for anything: nothing placed, no crash.
  assert.deepEqual(placeTags(['a'], [{ w: 200, h: 32 }], 100, 60), [null]);
});
