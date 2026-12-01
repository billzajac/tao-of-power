// Tao's loader of the search index files: index.json and vecs.bin from data/search/. The ranking and the
// check of the two files are in search-core.js (loadIndex); this file fetches them.
import { loadIndex } from './search-core.js';

/**
 * A loader for the index files. It loads once; a failed load is forgotten, so the next call tries again (for
 * example, back online). When the two files do not pair, both files are
 * fetched once more from the server; only a second mismatch is an error.
 */
export function makeIndexLoader({ fetchFn = (...a) => fetch(...a), forget, dir = 'data/search/' } = {}) {
  const files = [`${dir}index.json`, `${dir}vecs.bin`];
  const get = (path, as, init) => fetchFn(path, init).then((r) => { if (!r.ok) throw new Error(`${path}: ${r.status}`); return r[as](); });
  const loadPair = (init) => Promise.all([get(files[0], 'json', init), get(files[1], 'arrayBuffer', init)]).then(([ix, buf]) => loadIndex(ix, buf));
  let indexP = null;
  return () => {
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
}
