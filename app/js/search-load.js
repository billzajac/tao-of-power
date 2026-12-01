// Tao's loader of the search index files: index.json and vecs.bin from data/search/. The ranking and the
// check of the two files are in search-core.js (loadIndex); this file fetches them. makeDeepLoader() fetches
// chapter search (deep.js) after the reader asks for it.
import { loadIndex, tokenize } from './search-core.js';
import { loadChunks, makeEncoder, loadDeep } from './deep.js';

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
 * Chapter search (deep.js), only after the reader asked for it: the runtime (ortDir), the model in chunks
 * (bgeDir/manifest.json), and the vectors of the index (dir deep.json + deep.bin). loadIndex: a loader of
 * makeIndexLoader(); the vectors must pair with the index.json it read. The returned function takes
 * { onBytes(n, total) } (the model download) and resolves to { encode, deep, direction }; a failed load is forgotten.
 */
export function makeDeepLoader({ loadIndex: loadIx, fetchFn = (...a) => fetch(...a), dir = 'data/search/', ortDir = 'ort/', bgeDir = 'model/bge/' } = {}) {
  const get = (path, as) => fetchFn(path).then((r) => { if (!r.ok) throw new Error(`${path}: ${r.status}`); return r[as](); });
  let deepP = null;
  return ({ onBytes = () => {} } = {}) => {
    deepP ||= (async () => {
      await loadIx();
      const raw = loadIx.raw();
      // deep.json first: a site that turned chapter search off (or a pair from another build) costs no download.
      const dj = await get(`${dir}deep.json`, 'json');
      loadDeep(dj, new ArrayBuffer(0), raw, null, { header: true });
      const base = globalThis.document?.baseURI ?? globalThis.location?.href;
      const ort = await import(new URL(`${ortDir}ort.wasm.min.mjs`, base).href);
      // Same origin only: without wasmPaths the runtime looks for its wasm next to its own URL or on a CDN.
      ort.env.wasm.wasmPaths = new URL(ortDir, base).href;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      const manifest = await get(`${bgeDir}manifest.json`, 'json');
      const modelBytes = await loadChunks(manifest, (f) => get(`${bgeDir}${f}`, 'arrayBuffer'), (n) => onBytes(n, manifest.total));
      const vocab = new Map((await get(`${bgeDir}${manifest.vocab.file}`, 'json')).map((t, i) => [t, i]));
      const enc = await makeEncoder(ort, modelBytes, vocab, tokenize);
      const deep = loadDeep(dj, await get(`${dir}deep.bin`, 'arrayBuffer'), raw, manifest.sha256);
      return { encode: enc.encode, deep, direction: Float32Array.from(manifest.direction) };
    })().catch((e) => { deepP = null; throw e; });
    return deepP;
  };
}
