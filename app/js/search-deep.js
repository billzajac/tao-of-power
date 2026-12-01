// Chapter search for Tao's Search page, and for the Library eval in Node: no DOM. It is apart from
// search-core.js because search-core.js is a copy (tests/core-copy.test.js). searchDeep() is the same as in
// book-of-changes app/js/core/search-view.js; deep.js is a byte-identical copy of book-of-changes core/deep.js.
import { keywords, knowsAWord, searchResults, MAX_RESULTS } from './search-core.js';
import { routeDeep, chapterRank, gateAccepts, QUERY_PREFIX, DEEP_LIMIT } from './deep.js';

/**
 * The results for q with chapter search (deep.js) when it can answer: { mode, rows }.
 * - 'deep': the closest chapters, one row each (its best doc), [doc, score, 'chapter'], at most DEEP_LIMIT.
 * - 'empty': the query reads as off-topic (gateAccepts), so nothing shows.
 * - 'static': searchResults() as before: no chapter search loaded (ds null), a filter is on, or routeDeep()
 *   sends the query to word search (a quote, a name, one keyword, Chinese only).
 * ds: { encode, deep, direction } from search-load.js makeDeepLoader() (or scripts/deep-index.mjs deepFromDisk()).
 */
export async function searchDeep(model, q, index, ds, { filter = null, limit = MAX_RESULTS } = {}) {
  if (!ds || filter || !routeDeep(q, index, { keywords, knowsAWord }, model)) {
    return { mode: 'static', rows: searchResults(model, q, index, { filter, limit }) };
  }
  const qv = await ds.encode(QUERY_PREFIX + q.trim());
  const chapters = chapterRank(qv, ds.deep);
  const best = chapters.reduce((m, r) => Math.max(m, r[2]), -Infinity);
  if (!gateAccepts(qv, ds.direction, best, ds.deep.cutoff)) return { mode: 'empty', rows: [] };
  return { mode: 'deep', rows: chapters.slice(0, Math.min(DEEP_LIMIT, limit)).map(([d, sc]) => [d, sc, 'chapter']) };
}

/** The download of chapter search, rounded, for the offer (model chunks + runtime, as served). */
export const DEEP_MB = 37;
/** localStorage: 'on' once the reader asked for chapter search; it then loads on its own. */
export const DEEP_KEY = 'search.deep';
/** What Tao calls chapter search and its units, on the Search page. */
export const DEEP_WORDS = { name: 'Passage search', many: 'passages' };
