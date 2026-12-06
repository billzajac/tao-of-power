// Tao's loader of the search index files: index.json and vecs.bin from data/search/. The ranking and the
// check of the two files are in search-core.js (loadIndex); this file fetches them. makeDeepLoader() fetches
// chapter search (deep.js) after the reader asks for it.
import { loadIndex, tokenize, MODEL, loadModel } from './search-core.js';
import { loadChunks, makeEncoder, loadDeep, fnv } from './deep.js';

/**
 * A loader for the index files. It loads once; a failed load is forgotten, so the next call tries again (for
 * example, back online). When the two files do not pair, both files are
 * fetched once more from the server; only a second mismatch is an error.
 */
export function makeIndexLoader({ fetchFn = (...a) => fetch(...a), forget, dir = 'data/search/' } = {}) {
  const files = [`${dir}index.json`, `${dir}vecs.bin`];
  const get = (path, as, init) => fetchFn(path, init).then((r) => { if (!r.ok) throw new Error(`${path}: ${r.status}`); return r[as](); });
  let raw = null; // index.json of the loaded pair: the chapter-search vectors must pair with it
  const loadPair = (init) => Promise.all([get(files[0], 'json', init), get(files[1], 'arrayBuffer', init)])
    .then(([ix, buf]) => { const idx = loadIndex(ix, buf); raw = ix; return idx; });
  let indexP = null;
  const load = () => {
    indexP ||= loadPair()
      .catch(async (e) => {
        if (e?.code !== 'index-mismatch') throw e;
        // The worker replaces the active generation on reload. Other windows keep their cached pairs.
        await forget?.(files);
        return loadPair({ cache: 'reload' });
      })
      .catch((e) => { indexP = null; throw e; });
    return indexP;
  };
  /** index.json of the pair that loaded (null before). */
  load.raw = () => raw;
  return load;
}

/**
 * Chapter search (deep.js), only after the reader asked for it. loadIndex: a loader of makeIndexLoader(); the
 * vectors must pair with the index.json it read. Returns:
 * - fetchDeep({ onBytes(n, total) }): the vectors of the index (dir deep.json + deep.bin), the runtime (ortDir),
 *   and the model in chunks (bgeDir/manifest.json). The small files come first and are checked before any model
 *   byte loads: a pair from another build is fetched once more from the server, and a site that turned chapter
 *   search off rejects with code 'deep-off'. Resolves to { encode, deep, direction }; a failed load is forgotten.
 * - resetDeep(): forget a loaded chapter search (after it failed on a query); the next fetchDeep() starts again.
 * - deepCached(): true when this browser already holds the model (the service worker's cache), so a reader who
 *   asked for it once gets it with no new download. False without CacheStorage.
 * - deepFilesUsed(): the files fetchDeep() loaded (warmed after a first visit, as the search files are).
 */
export function makeDeepLoader({ loadIndex: loadIx, fetchFn = (...a) => fetch(...a), dir = 'data/search/', ortDir = 'ort/', bgeDir = 'model/bge/' } = {}) {
  const get = (path, as, init) => fetchFn(path, init).then((r) => { if (!r.ok) throw new Error(`${path}: ${r.status}`); return r[as](); });
  const base = () => globalThis.document?.baseURI ?? globalThis.location?.href;
  let deepP = null;
  let files = [];
  let tries = 0; // a failed wasm start stays failed in its module: a new try imports a new copy
  const fetchDeep = ({ onBytes = () => {} } = {}) => {
    deepP ||= (async () => {
      await loadIx();
      const raw = loadIx.raw();
      const manifest = await get(`${bgeDir}manifest.json`, 'json');
      // The files to fetch again when the worker first takes control (app.js), known before any of them loads.
      const runtime = Object.keys(manifest.ort.files).map((f) => `${ortDir}${f}`);
      files = [`${bgeDir}manifest.json`, `${bgeDir}${manifest.vocab.file}`, ...manifest.chunks.map((c) => `${bgeDir}${c.file}`), ...runtime, `${dir}deep.json`, `${dir}deep.bin`];
      const pair = (init) => Promise.all([get(`${dir}deep.json`, 'json', init), get(`${dir}deep.bin`, 'arrayBuffer', init)])
        .then(([dj, buf]) => { loadDeep(dj, buf, raw, null, { anyModel: true }); return [dj, buf]; });
      const [dj, buf] = await pair().catch((e) => (e?.code === 'deep-mismatch' ? pair({ cache: 'reload' }) : Promise.reject(e)));
      const deep = loadDeep(dj, buf, raw, manifest.sha256); // vectors of this model, before the 34 MB
      const n = tries++;
      const ort = await import(new URL(`${ortDir}ort.wasm.min.mjs${n ? `?try=${n}` : ''}`, base()).href);
      // Same origin only: without wasmPaths the runtime looks for its wasm next to its own URL or on a CDN.
      ort.env.wasm.wasmPaths = new URL(ortDir, base()).href;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      const modelBytes = await loadChunks(manifest, (f) => get(`${bgeDir}${f}`, 'arrayBuffer'), (n) => onBytes(n, manifest.total));
      const vocabText = await get(`${bgeDir}${manifest.vocab.file}`, 'text');
      if (fnv(new TextEncoder().encode(vocabText)) !== manifest.vocab.fnv) throw Object.assign(new Error('vocab.json is not the one the manifest names'), { code: 'deep-mismatch' });
      const vocab = new Map(JSON.parse(vocabText).map((t, i) => [t, i]));
      const enc = await makeEncoder(ort, modelBytes, vocab, tokenize);
      return { encode: enc.encode, deep, direction: Float32Array.from(manifest.direction) };
    })().catch((e) => { deepP = null; throw e; });
    return deepP;
  };
  return {
    fetchDeep,
    resetDeep() { deepP = null; },
    async deepCached() {
      try {
        const m = await caches.match(new URL(`${bgeDir}manifest.json`, base()).href);
        if (!m) return false;
        const manifest = await m.json();
        for (const c of manifest.chunks) if (!(await caches.match(new URL(`${bgeDir}${c.file}`, base()).href))) return false;
        return true;
      } catch { return false; }
    },
    deepFilesUsed: () => files,
  };
}

let modelP = null;
/**
 * The static model (model/<MODEL>.json and .bin), loaded once for the page's life and shared by the Search page
 * and the Journal page's meaning search. A failed load is forgotten, so the next call tries again.
 */
export function loadSearchModel(fetchFn = (...a) => fetch(...a)) {
  const get = (path, as) => fetchFn(path).then((r) => { if (!r.ok) throw new Error(`model ${r.status}`); return r[as](); });
  modelP ||= Promise.all([get(`model/${MODEL}.json`, 'json'), get(`model/${MODEL}.bin`, 'arrayBuffer')])
    .then(([meta, buf]) => loadModel(meta, buf)).catch((e) => { modelP = null; throw e; });
  return modelP;
}

/** True when the model is loaded already, or the service worker holds its 4 MB file (no download needed). */
export async function modelCached() {
  if (modelP) return true;
  try { return !!(await globalThis.caches?.match(new URL(`model/${MODEL}.bin`, globalThis.document?.baseURI ?? globalThis.location?.href).href)); } catch { return false; }
}
