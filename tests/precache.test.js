// scripts/build-precache.mjs and the lazy caches of sw.js: chapter search (model/bge/, ort/) has its own cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { LAZY, build } from '../scripts/build-precache.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const blockValues = (src) => new Function(`${src}\nreturn { VERSION, ART_VERSION, SEARCH_VERSION, MODEL_VERSION, BGE_VERSION, AUDIO_VERSION, FILES };`)();
/** A temporary app folder with these files. */
function tree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'precache-'));
  for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); }
  return dir;
}
/** build() over a test tree, then the block it wrote into that tree's sw.js. */
const blockOf = (dir) => { build(dir); return readFileSync(join(dir, 'sw.js'), 'utf8').match(/\/\/ <precache>[\s\S]*?\/\/ <\/precache>/)[0]; };

test('chapter search has its own cache, apart from the search model', () => {
  // '/model/' would also match '/model/bge/': the BGE entries come first, and both its folders share one cache.
  const src = read('app/sw.js');
  const bge = src.indexOf("['/model/bge/', BGE_CACHE]");
  assert.ok(bge > 0 && bge < src.indexOf("['/model/', MODEL_CACHE]"), '/model/bge/ comes before /model/');
  const ort = src.indexOf("['/ort/', BGE_CACHE]");
  assert.ok(ort > 0 && ort < src.indexOf("['/model/', MODEL_CACHE]"), '/ort/ comes before /model/');
  assert.ok(LAZY.includes('ort/'), 'ort/ is never precached');
  const dir = tree({ 'index.html': '<html>', 'sw.js': '// <precache>\n// </precache>\n', 'js/a.js': 'a', 'model/m.json': 'm', 'model/bge/model.000.bin': 'b', 'ort/o.wasm': 'w' });
  const v1 = blockValues(blockOf(dir));
  writeFileSync(join(dir, 'model/bge/model.000.bin'), 'c');
  const v2 = blockValues(blockOf(dir));
  assert.equal(v1.MODEL_VERSION, v2.MODEL_VERSION, 'a new chapter-search model keeps the search model cache');
  assert.notEqual(v1.BGE_VERSION, v2.BGE_VERSION);
  assert.equal(v1.VERSION, v2.VERSION, 'the shell keeps its version');
  writeFileSync(join(dir, 'ort/o.wasm'), 'x');
  const v3 = blockValues(blockOf(dir));
  assert.notEqual(v2.BGE_VERSION, v3.BGE_VERSION, 'a new runtime changes the chapter-search cache');
  assert.equal(v2.MODEL_VERSION, v3.MODEL_VERSION);
  writeFileSync(join(dir, 'model/m.json'), 'n');
  const v4 = blockValues(blockOf(dir));
  assert.notEqual(v3.MODEL_VERSION, v4.MODEL_VERSION);
  assert.equal(v3.BGE_VERSION, v4.BGE_VERSION, 'a new search model keeps the chapter-search cache');
  assert.deepEqual(v4.FILES, ['./', 'js/a.js'], 'model/ and ort/ are never precached');
});
