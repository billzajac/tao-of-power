// Chapter search on Tao's page: searchDeep() (app/js/search-deep.js) with a fake encoder, and the deep loader's
// check of deep.json before any download. deep.js itself is tested in book-of-changes (byte-identical copy).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModel, loadIndex, bytesHash } from '../app/js/search-core.js';
import { DEEP_DIM, toInt8 } from '../app/js/deep.js';
import { searchDeep } from '../app/js/search-deep.js';
import { makeIndexLoader, makeDeepLoader } from '../app/js/search-load.js';

const root = new URL('../', import.meta.url);
const bin = readFileSync(new URL('app/model/potion-r29k-256-q4.bin', root));
const model = loadModel(JSON.parse(readFileSync(new URL('app/model/potion-r29k-256-q4.json', root), 'utf8')), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
const texts = ['the soft overcomes the hard', 'water is soft and weak', 'a note on rulers'];
const vecs = new Int8Array(texts.length * model.dim);
const ixJson = { dim: model.dim, count: 3, text: texts, vecsHash: bytesHash(vecs.buffer),
  docs: [{ type: 'passage', key: 78, title: '78' }, { type: 'note', key: [78, 'water'], title: 'Water' }, { type: 'note', key: [17, 'x'], title: 'Rulers' }] };
const index = loadIndex(ixJson, vecs.buffer);

/** A unit vector at angle a in the first two dimensions. */
const at = (a) => { const v = new Float32Array(DEEP_DIM); v[0] = Math.cos(a); v[1] = Math.sin(a); return v; };
const deepOf = (angles, units) => { const v = new Int8Array(angles.length * DEEP_DIM); angles.forEach((a, d) => v.set(toInt8(at(a)), d * DEEP_DIM)); return { vecs: v, units, cutoff: 0.9 }; };
const ds = (qAngle) => ({ encode: async () => at(qAngle), deep: deepOf([0, 0.1, 1.4], [78, 78, 17]), direction: at(0) });

test('searchDeep: chapters for a concept question, best doc per chapter', async () => {
  const { mode, rows } = await searchDeep(model, 'how can softness beat strength?', index, ds(0));
  assert.equal(mode, 'deep');
  assert.deepEqual(rows.map(([d, , kind]) => [d, kind]), [[0, 'chapter'], [2, 'chapter']]);
});

test('searchDeep: an off-topic question shows nothing; a filter, a quote, or no chapter search keeps word search', async () => {
  assert.deepEqual(await searchDeep(model, 'how do I reset my email password?', index, ds(Math.PI)), { mode: 'empty', rows: [] });
  assert.equal((await searchDeep(model, 'how can softness beat strength?', index, ds(0), { filter: (d) => d < 2 })).mode, 'static');
  assert.equal((await searchDeep(model, 'the soft overcomes the hard', index, ds(0))).mode, 'static', 'a quote');
  assert.equal((await searchDeep(model, 'water', index, ds(0))).mode, 'static', 'one keyword');
  assert.equal((await searchDeep(model, 'how can softness beat strength?', index, null)).mode, 'static');
});

test('makeDeepLoader: a deep.json of another index stops before the runtime and the model download', async () => {
  const fetched = [];
  const files = { 'data/search/index.json': ixJson, 'data/search/vecs.bin': vecs.buffer, 'data/search/deep.json': { v: 1, dim: DEEP_DIM, count: 3, vecsHash: 'other000', units: [78, 78, 17] } };
  const fetchFn = async (path) => { fetched.push(path); return { ok: path in files, status: 404, json: async () => files[path], arrayBuffer: async () => files[path] }; };
  const loadIx = makeIndexLoader({ fetchFn });
  const fetchDeep = makeDeepLoader({ loadIndex: loadIx, fetchFn });
  await assert.rejects(fetchDeep(), (e) => e.code === 'deep-mismatch');
  assert.equal(loadIx.raw(), ixJson);
  assert.ok(!fetched.some((p) => p.startsWith('model/') || p.startsWith('ort/')), fetched.join(' '));
});
