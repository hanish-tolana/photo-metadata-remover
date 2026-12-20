import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, makeZip, safeName, uniqueNames } from '../app/zip.js';

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('duplicate names get numbered', () => {
  assert.deepEqual(uniqueNames(['a.jpg', 'A.jpg', 'a.jpg', 'b']), ['a.jpg', 'A (2).jpg', 'a (3).jpg', 'b']);
});

test('names from files never become folders or names Windows refuses', () => {
  assert.equal(safeName('..\\..\\Startup\\evil-clean.jpg'), '.._.._Startup_evil-clean.jpg');
  assert.equal(safeName('../x/y.jpg'), '.._x_y.jpg');
  assert.equal(safeName('a:b*c?"<d>|e\tf.jpg'), 'a_b_c___d__e_f.jpg');
  assert.equal(safeName('photo café.png'), 'photo café.png');
  // "é" written as e + combining accent is the same file name as "é" on macOS.
  assert.deepEqual(uniqueNames(['café.jpg', 'cafe\u0301.jpg'].map(safeName)), ['café.jpg', 'café (2).jpg']);
});

test('zip archive is readable by a standard unzip implementation', (t) => {
  const files = [
    { name: 'one-clean.jpg', data: new Uint8Array([1, 2, 3]) },
    { name: 'photo café.png', data: new Uint8Array(5000).fill(7) },
    { name: 'one-clean.jpg', data: new Uint8Array([9]) },
  ];
  const zip = makeZip(files, new Date(2026, 0, 2, 3, 4, 6));
  const dir = mkdtempSync(join(tmpdir(), 'ph-zip-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'x.zip');
  writeFileSync(path, zip);
  let out;
  try {
    out = execFileSync(
      'python',
      ['-c', 'import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps([[i.filename,i.file_size] for i in z.infolist()]))', path],
      { encoding: 'utf8' },
    );
  } catch (err) {
    if (err.code === 'ENOENT') return t.skip('python not available');
    throw err;
  }
  assert.deepEqual(JSON.parse(out), [
    ['one-clean.jpg', 3],
    ['photo café.png', 5000],
    ['one-clean (2).jpg', 1],
  ]);
});
