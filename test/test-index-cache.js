'use strict';
// IndexStore caches stats() and usedTags(); every tree mutation must keep them in sync.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IndexStore } = require('../src/index-store');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-index-cache-'));
try {
  const store = new IndexStore(path.join(tmp, 'indice.json'));
  assert.deepStrictEqual(store.stats(), { files: 0, dirs: 0, bytes: 0 });

  store.mkdirp('/a/b');
  assert.deepStrictEqual(store.stats(), { files: 0, dirs: 2, bytes: 0 });

  store.putFile('/a/b/f.txt', { size: 10, parts: [{ msgId: 1, size: 10 }] });
  assert.deepStrictEqual(store.stats(), { files: 1, dirs: 2, bytes: 10 });
  assert.deepStrictEqual([...store.usedTags()], ['tdc:1']);

  // callers get a copy of the cached stats object and cannot poison it
  const snapshot = store.stats();
  snapshot.files = 999;
  assert.strictEqual(store.stats().files, 1);

  // overwrite: size, parts, and used tags must refresh
  store.putFile('/a/b/f.txt', { size: 20, parts: [{ msgId: 2, size: 10 }, { msgId: 3, size: 10 }] });
  assert.deepStrictEqual(store.stats(), { files: 1, dirs: 2, bytes: 20 });
  assert.deepStrictEqual([...store.usedTags()].sort(), ['tdc:2', 'tdc:3']);

  // copy creates a new node sharing the same message tags
  store.copy('/a/b/f.txt', '/a/b/g.txt');
  assert.deepStrictEqual(store.stats(), { files: 2, dirs: 2, bytes: 40 });
  assert.deepStrictEqual([...store.usedTags()].sort(), ['tdc:2', 'tdc:3']);

  // move keeps totals/tags stable and updates paths
  store.move('/a/b', '/c');
  assert.deepStrictEqual(store.stats(), { files: 2, dirs: 2, bytes: 40 });
  assert.ok(store.get('/c/f.txt') && store.get('/c/g.txt'));
  assert.deepStrictEqual([...store.usedTags()].sort(), ['tdc:2', 'tdc:3']);

  // remove drops files and their tags
  store.remove('/c');
  assert.deepStrictEqual(store.stats(), { files: 0, dirs: 1, bytes: 0 });
  assert.strictEqual(store.usedTags().size, 0);
  store.remove('/a');
  assert.deepStrictEqual(store.stats(), { files: 0, dirs: 0, bytes: 0 });

  // loading/deserializing a new tree invalidates old caches
  store.mkdirp('/warm');
  store.putFile('/warm/x.bin', { size: 7, parts: [{ msgId: 9, size: 7 }] });
  assert.strictEqual(store.stats().files, 1);
  store.fromJSON({
    rev: 1,
    meta: {},
    nodes: [
      { path: '/', type: 'dir' },
      { path: '/fresh', type: 'dir' },
      { path: '/fresh/y.bin', type: 'file', size: 4, parts: [{ msgId: 11, size: 4 }] },
    ],
  });
  assert.deepStrictEqual(store.stats(), { files: 1, dirs: 1, bytes: 4 });
  assert.deepStrictEqual([...store.usedTags()], ['tdc:11']);

  console.log('test-index-cache: OK');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
