// Tao's loader of the search index files: index.json and vecs.bin from data/search/. The ranking and the
// check of the two files are in search-core.js (loadIndex); this file fetches them.
import { loadIndex } from './search-core.js';

/** Delete these files from every cache of this site (sw.js keeps the search files in one of them). */
export async function forgetCached(paths) {
  try {
    for (const name of await caches.keys()) {
      const c = await caches.open(name);
      for (const p of paths) await c.delete(p);
    }
  } catch { /* no CacheStorage here (or blocked): the fetch with cache 'reload' still asks the server */ }
}

/**
 * A loader for the index files. It loads once; a failed load is forgotten, so the next call tries again (for
 * example, back online). When the two files do not pair, forget(paths) drops both from the cache and both are
 * fetched once more from the server; only a second mismatch is an error.
 */
export function makeIndexLoader({ fetchFn = (...a) => fetch(...a), forget = forgetCached, dir = 'data/search/' } = {}) {
  const files = [`${dir}index.json`, `${dir}vecs.bin`];
  const get = (path, as, init) => fetchFn(path, init).then((r) => { if (!r.ok) throw new Error(`${path}: ${r.status}`); return r[as](); });
  const loadPair = (init) => Promise.all([get(files[0], 'json', init), get(files[1], 'arrayBuffer', init)]).then(([ix, buf]) => loadIndex(ix, buf));
  let indexP = null;
  return () => {
    indexP ||= loadPair()
      .catch(async (e) => {
        if (e?.code !== 'index-mismatch') throw e;
        await forget(files);
        return loadPair({ cache: 'reload' });
      })
      .catch((e) => { indexP = null; throw e; });
    return indexP;
  };
}
