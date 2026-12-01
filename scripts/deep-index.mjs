// Write the chapter-search vectors of the search index: app/data/search/deep.bin (int8, one 384-value row per
// doc; zeros for a doc without a chapter or without English) and deep.json (its pairing with index.json, the
// chapter of each doc, this book's off-topic cut-off, and the hub score of each chapter). Each doc is encoded alone with deep.js in Node,
// the code the browser runs for a query. Vectors of texts that did not change come from a cache next to the
// model (~/.cache/bge-small-en-v1.5/<revision>/docs.bin). Needs scripts/vendor-bge.mjs first.
//   node scripts/deep-index.mjs [--dir app/data/search]
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEEP_DIM, QUERY_PREFIX, MAX_IDS, HUB_DOCS, toInt8, deepUnit, gateCutoff, fnv, textHash, chapterHubs,
} from '../app/js/deep.js';
import { pinned, encoderFor, MODEL_ID, cacheDir } from './vendor-bge.mjs';
import { tokenize, preTokenize, wordPiece } from '../app/js/search-core.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (s) => createHash('sha256').update(s).digest();

/** The doc-vector cache: sha256(model sha + text) -> Int8Array row. */
function readCache(path) {
  const map = new Map();
  if (!existsSync(path)) return map;
  const b = readFileSync(path);
  const size = 32 + DEEP_DIM;
  for (let at = 0; at + size <= b.length; at += size) map.set(b.subarray(at, at + 32).toString('hex'), new Int8Array(b.buffer, b.byteOffset + at + 32, DEEP_DIM).slice());
  return map;
}
function writeCache(path, map) {
  const size = 32 + DEEP_DIM;
  const out = Buffer.alloc(map.size * size);
  let at = 0;
  for (const [k, v] of map) { Buffer.from(k, 'hex').copy(out, at); Buffer.from(v.buffer, v.byteOffset, DEEP_DIM).copy(out, at + 32); at += size; }
  writeFileSync(path, out);
}

/** Build deep.bin and deep.json for the index in dir. Returns { count, encoded, reused }. */
export async function buildDeep(dir, { log = console.log } = {}) {
  const ix = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8'));
  const model = await pinned('bge-int8.onnx');
  const tokenizer = await pinned('bge-tokenizer.json');
  const enc = await encoderFor(model, tokenizer);
  const cachePath = join(cacheDir(), 'docs.bin');
  const cache = readCache(cachePath);
  const modelSha = createHash('sha256').update(model).digest('hex');
  const vecs = new Int8Array(ix.count * DEEP_DIM);
  const units = ix.docs.map((doc, d) => deepUnit(doc, ix.text[d]));
  let encoded = 0, reused = 0;
  for (let d = 0; d < ix.count; d++) {
    if (!units[d]) continue;
    // The key holds what makes a row: the model, the token limit and the tokenizer's code, and the text.
    const key = sha(`${modelSha}\n${MAX_IDS}\n${tokenize}${preTokenize}${wordPiece}\n${ix.text[d]}`).toString('hex');
    let row = cache.get(key);
    if (row) reused++;
    else { row = toInt8(await enc.encode(ix.text[d])); cache.set(key, row); encoded++; }
    vecs.set(row, d * DEEP_DIM);
  }
  writeCache(cachePath, cache);

  const cal = JSON.parse(readFileSync(join(ROOT, 'scripts/deep-calibration.json'), 'utf8'));
  const empty = [];
  for (const q of cal.empty) empty.push(await enc.encode(QUERY_PREFIX + q));
  const cutoff = gateCutoff(empty, { vecs, units });
  const hub = chapterHubs({ vecs, units });

  // The kill switch: enabled:false in the committed deep.json survives a rebuild (the page then stays on word search).
  const old = existsSync(join(dir, 'deep.json')) ? JSON.parse(readFileSync(join(dir, 'deep.json'), 'utf8')) : null;
  const enabled = old?.enabled !== false;
  const bytes = Buffer.from(vecs.buffer);
  writeFileSync(join(dir, 'deep.bin'), bytes);
  const dj = {
    v: 1, model: MODEL_ID, modelSha, dim: DEEP_DIM, count: ix.count, vecsHash: ix.vecsHash, textHash: textHash(ix), deepHash: fnv(bytes),
    cutoff, enabled, hubDocs: HUB_DOCS, hub, units,
  };
  writeFileSync(join(dir, 'deep.json'), `${JSON.stringify(dj)}\n`);
  log(`deep-index: ${ix.count} docs (${encoded} encoded, ${reused} from the cache), cut-off ${dj.cutoff} -> ${dir}`);
  return { count: ix.count, encoded, reused };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--dir');
  await buildDeep(resolve(ROOT, i > 0 ? process.argv[i + 1] : 'app/data/search'));
}

/**
 * Chapter search from the files on disk, as the page loads it from the server: { encode, deep, direction } for
 * app/js/search-deep.js searchDeep(). appDir: the app folder (model/bge/, data/search/). The eval uses this.
 */
export async function deepFromDisk(appDir) {
  const { loadChunks, loadDeep, makeEncoder } = await import('../app/js/deep.js');
  const { tokenize } = await import('../app/js/search-core.js');
  const ort = await import('onnxruntime-web');
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';
  const read = (p) => readFileSync(join(appDir, p));
  const manifest = JSON.parse(read('model/bge/manifest.json'));
  const model = await loadChunks(manifest, (f) => { const b = read(`model/bge/${f}`); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); });
  const vocab = new Map(JSON.parse(read(`model/bge/${manifest.vocab.file}`)).map((t, i) => [t, i]));
  const enc = await makeEncoder(ort, model, vocab, tokenize);
  const ix = JSON.parse(read('data/search/index.json'));
  const bin = read('data/search/deep.bin');
  const deep = loadDeep(JSON.parse(read('data/search/deep.json')), bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength), ix, manifest.sha256);
  return { encode: enc.encode, deep, direction: Float32Array.from(manifest.direction) };
}
