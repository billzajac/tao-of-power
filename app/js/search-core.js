// Copy of book-of-changes app/js/core/search.js (without makeSearchData and its CacheStorage helpers) + the ranking of core/search-view.js; keep alike.
// In Tao of Power: the search engine of the Search page (js/views/search.js), of scripts/build-search.mjs, and
// of the tests. The loader of the index files is Tao's own: js/search-load.js. tests/core-copy.test.js checks the copy.
// Static-embedding search: a BERT WordPiece tokenizer and a Model2Vec-style lookup. A text's vector is the
// mean of its tokens' vectors, normalized. No neural network runs here: the model is a table of 4-bit token
// vectors (app/model/, see scripts/vendor-search-model.py). Pure functions; the build and the browser use the
// same code, so queries and docs agree.

export const MODEL = 'potion-r29k-256-q4';

const isCjk = (o) => (o >= 0x4E00 && o <= 0x9FFF) || (o >= 0x3400 && o <= 0x4DBF) || (o >= 0x20000 && o <= 0x2A6DF)
  || (o >= 0x2A700 && o <= 0x2CEAF) || (o >= 0xF900 && o <= 0xFAFF) || (o >= 0x2F800 && o <= 0x2FA1F);
const isPunct = (ch) => {
  const o = ch.codePointAt(0);
  if ((o >= 33 && o <= 47) || (o >= 58 && o <= 64) || (o >= 91 && o <= 96) || (o >= 123 && o <= 126)) return true;
  return /\p{P}/u.test(ch);
};
const isControl = (ch) => (ch === '\t' || ch === '\n' || ch === '\r') ? false : /[\p{Cc}\p{Cf}]/u.test(ch);
const isSpace = (ch) => /\s/u.test(ch);
// Lower case, no accents: the folding of the query keywords, the keyword text, and the titles.
const foldCase = (s) => String(s).toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
// The words of a text, folded and joined by one space: "  SMITH? " and "Smith" read the same.
const wordsOf = (s) => (foldCase(s).match(/[\p{L}\p{N}]+/gu) || []).join(' ');

/** BertNormalizer (clean text, space around CJK, lowercase, strip accents) + BertPreTokenizer. */
export function preTokenize(text) {
  let s = '';
  for (const ch of String(text)) {
    const o = ch.codePointAt(0);
    if (o === 0 || o === 0xFFFD || isControl(ch)) continue;
    if (isSpace(ch)) s += ' ';
    else if (isCjk(o)) s += ` ${ch} `;
    else s += ch;
  }
  s = foldCase(s);
  const words = [];
  for (const w of s.split(' ')) {
    if (!w) continue;
    let cur = '';
    for (const ch of w) {
      if (isPunct(ch)) { if (cur) words.push(cur); words.push(ch); cur = ''; } else cur += ch;
    }
    if (cur) words.push(cur);
  }
  return words;
}

/** Greedy longest-match WordPiece. A word that cannot be split becomes [UNK]. */
export function wordPiece(word, vocab, unk = '[UNK]') {
  const chars = [...word];
  if (chars.length > 100) return [unk];
  const out = [];
  let start = 0;
  while (start < chars.length) {
    let end = chars.length, piece = null;
    while (start < end) {
      const sub = (start > 0 ? '##' : '') + chars.slice(start, end).join('');
      if (vocab.has(sub)) { piece = sub; break; }
      end--;
    }
    if (piece == null) return [unk];
    out.push(piece);
    start = end;
  }
  return out;
}

export function tokenize(text, vocab) {
  return preTokenize(text).flatMap((w) => wordPiece(w, vocab));
}

/** meta: the model JSON; buf: ArrayBuffer of the model .bin. */
export function loadModel(meta, buf) {
  const { dim, rows } = meta;
  const scale = new Float32Array(buf, 0, rows);
  const packed = new Uint8Array(buf, rows * 4, rows * dim / 2);
  const ids = new Map(meta.tokens.map((t, i) => [t, i]));
  return { dim, rows, scale, packed, ids, vocab: ids, unk: meta.unk };
}

/** Normalized Float32Array for a text, or null when no token is known. */
export function embed(model, text) {
  const { dim, scale, packed, ids, unk } = model;
  const v = new Float32Array(dim);
  let n = 0;
  for (const t of tokenize(text, ids)) {
    const r = ids.get(t);
    if (r == null || r === unk) continue;
    const s = scale[r], base = r * dim / 2;
    for (let j = 0; j < dim / 2; j++) {
      const b = packed[base + j];
      const lo = b & 15, hi = b >> 4;
      v[2 * j] += (lo > 7 ? lo - 16 : lo) * s;
      v[2 * j + 1] += (hi > 7 ? hi - 16 : hi) * s;
    }
    n++;
  }
  if (!n) return null;
  let norm = 0;
  for (let i = 0; i < dim; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < dim; i++) v[i] /= norm;
  return v;
}

/** Quantize a normalized vector to int8 (x127) for the document index. */
export function toInt8(v) {
  const q = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(v[i] * 127)));
  return q;
}

const STOP = new Set('the a an and or of to in on at for with by from is are was were be been it its this that these those what which who whom how why when where do does did not no yes i me my you your we our they them their he she his her as if so but than then there here about into over under up down out very can could would should will just'.split(' '));

/** Query terms for the keyword part: words of 3+ letters (not stop words) and single Han characters. */
export function keywords(q) {
  const words = (foldCase(q).match(/[\p{L}\p{N}]+/gu) || []).flatMap((w) => (/\p{Script=Han}/u.test(w) ? [...w] : [w]));
  return [...new Set(words.filter((w) => /\p{Script=Han}/u.test(w) || (w.length >= 3 && !STOP.has(w))))];
}

/**
 * True when the model knows word w: it is one whole token, or it splits into 2 or 3 word pieces of 3 or more
 * letters each ("thankfulness" is thankful ##ness, "serenity" is ser ##enity). A made-up word splits into
 * short pieces ("zzqxv" is z ##z ##q ##x ##v, "asdf" is as ##df, "qwer" is q ##wer). On 40 real words and 31
 * made-up ones (late 2026), this kept 38 real words (not "equanimity", e ##qua ##ni ##mity, or "grieving",
 * gr ##ieving) and let in 2 made-up ones ("flurgen", "foobar"), which then get weak idea matches.
 */
function knownWord(model, w) {
  if (model.ids.has(w)) return true;
  const pieces = wordPiece(w, model.ids);
  return pieces.length >= 2 && pieces.length <= 3 && pieces.every((p) => p.replace(/^##/, '').length >= 3);
}

/**
 * True when a word of the query (not a stop word, 2+ letters) is a word the model knows (knownWord). The
 * mean of a made-up word's pieces lands near random texts with a meaning score as high as a real query's
 * (0.31 for "asdf qwer", 0.26 for "loneliness"), so the page keeps meaning-only results only for a query
 * with a known word.
 */
export function knowsAWord(model, query) {
  if (!model) return false;
  return preTokenize(query).some((w) => w.length >= 2 && /\p{L}/u.test(w) && !STOP.has(w) && knownWord(model, w));
}

/** True when every letter and digit of q is a Han character. */
const hanOnly = (q) => { const c = String(q).match(/[\p{L}\p{N}]/gu) || []; return c.length > 0 && c.every((ch) => /\p{Script=Han}/u.test(ch)); };

/**
 * Rank documents (model may be null: keyword part only). vecs: Int8Array (n x dim); texts: lower-cased search text per doc.
 * Score = cosine similarity + a keyword bonus (exact terms, with a bonus for the title).
 * A query of Han characters only scores on exact matches: the model knows few Han characters, and the
 * vector of one character puts a text full of it far above a text about it.
 * A doc that the whole query names goes first: names[d] (from loadIndex) holds its title and the short
 * names the pack gave it ("Smith" for "Jane Smith, 1901"). A word in many titles cannot do this: when many
 * titles read "Smith on …", a bonus for the word lifts them all. The doc's score rises to the best other
 * score at most, so the share of the top score that the page keeps does not move, and every other doc keeps
 * its score. Each result is [doc, score, exact]: exact when a query word is in the doc or the query names it.
 */
export function rank(model, query, { vecs, dim, texts, titles, names }, { limit = 40, filter } = {}) {
  const qv = model && !hanOnly(query) ? embed(model, query) : null;
  const terms = keywords(query);
  const whole = names ? wordsOf(query) : '';
  const n = texts.length;
  const out = [];
  for (let d = 0; d < n; d++) {
    if (filter && !filter(d)) continue;
    let s = 0, exact = false;
    if (qv) {
      const off = d * dim;
      for (let i = 0; i < dim; i++) s += qv[i] * vecs[off + i];
      s /= 127;
    }
    if (terms.length) {
      let hit = 0, inTitle = 0;
      for (const t of terms) {
        if (texts[d].includes(t)) hit++;
        if (titles[d].includes(t)) inTitle++;
      }
      s += 0.12 * (hit / terms.length) + 0.06 * (inTitle / terms.length);
      exact = hit > 0;
    }
    const named = whole !== '' && names[d].includes(whole);
    out.push([d, s, named, s, exact || named]);
  }
  let best = -Infinity;
  for (const r of out) if (!r[2] && r[1] > best) best = r[1];
  for (const r of out) if (r[2]) r[1] = Math.max(r[1], best);
  out.sort((a, b) => (b[2] - a[2]) || (b[1] - a[1]) || (b[3] - a[3])); // named first; then score; then own score
  return out.slice(0, limit).map(([d, s, , , exact]) => [d, s, exact]);
}

/**
 * A short hash of the bytes of an ArrayBuffer (FNV-1a, 32 bits, 8 hex digits): index.json names the vecs.bin it
 * was built with (vecsHash). Not a security hash: it tells two builds apart, with no async call.
 */
export function bytesHash(buf) {
  const b = new Uint8Array(buf);
  let x = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) x = Math.imul(x ^ b[i], 0x01000193) >>> 0;
  return x.toString(16).padStart(8, '0');
}

const mismatch = (message) => Object.assign(new Error(`search index: ${message}`), { code: 'index-mismatch' });

/**
 * The index as rank() reads it, from index.json and the ArrayBuffer of vecs.bin. titles are folded like the
 * query keywords; names[d] is the word form of the title and of each name in docs[d].names. Throws (code
 * 'index-mismatch') when vecs.bin does not hold count x dim values or does not hash to the vecsHash that
 * index.json names: the two files come from different builds (one of them cached), and a pair of the same
 * size would score each doc on another doc's vector.
 */
export function loadIndex(ix, buf) {
  const vecs = new Int8Array(buf);
  if (vecs.length !== ix.count * ix.dim) throw mismatch(`vecs.bin holds ${vecs.length} values; index.json needs ${ix.count} x ${ix.dim}`);
  const got = bytesHash(buf);
  if (got !== ix.vecsHash) throw mismatch(`vecs.bin hashes to ${got}; index.json names ${ix.vecsHash ?? 'no hash'}`);
  return {
    docs: ix.docs, dim: ix.dim, vecs, texts: ix.text,
    titles: ix.docs.map((d) => foldCase(d.title)),
    names: ix.docs.map((d) => [d.title, ...(d.names || [])].map(wordsOf)),
  };
}

/** A meaning-only result (no query word in it) never shows under this score. */
export const MEANING_MIN = 0.15;
/** At most this many meaning-only results show. */
export const MEANING_MAX = 12;
/** A meaning-only result of this score or more shows when it is within 60 % of the best one. */
export const MEANING_FLOOR = 0.2;

/**
 * The results worth showing, from rank()'s [doc, score, exact], in two groups: first the results that hold a
 * query word (exact), then the results that are only close in meaning. Each group is cut by its own top score,
 * because a word match adds a bonus to its score, and an idea query ("gratitude", "serenity") with no word in
 * any text tops out near 0.2.
 * - Exact: within 60 % of the top exact score, and over 0.12.
 * - Meaning only: only when meaning is true (the query has a word the model knows: knowsAWord), at least
 *   MEANING_MIN, and within 80 % of the top meaning score, or MEANING_FLOOR or more and within 60 % of it.
 *   At most MEANING_MAX. Without the knowsAWord check, a made-up word such as "zzqxv" showed weak results
 *   and never "Nothing close".
 * limit: at most this many in all. The exact group comes first; the meaning group fills only the places left.
 */
export function visibleResults(ranked, { meaning = true, limit = Infinity } = {}) {
  const exact = ranked.filter(([, s, e = true]) => e && s > 0.01);
  const topExact = exact[0]?.[1] || 0;
  const words = exact.filter(([, s]) => s >= Math.max(0.12, topExact * 0.6));
  const close = meaning ? ranked.filter(([, s, e = true]) => !e && s >= MEANING_MIN) : [];
  const topClose = close[0]?.[1] || 0;
  const cut = Math.min(topClose * 0.8, Math.max(MEANING_FLOOR, topClose * 0.6));
  const shown = words.slice(0, limit);
  const ideas = close.filter(([, s]) => s >= cut).slice(0, Math.min(MEANING_MAX, limit - shown.length));
  return [...shown, ...ideas];
}

/**
 * True when a text has a Latin letter. A doc in Chinese only is never a meaning-only match: the model knows few
 * Han characters, so its vector is noise for a query in English ("dragon" brought up twelve Chinese lines).
 */
const latin = (text) => /\p{Script=Latin}/u.test(text);

/** At most this many results show. */
export const MAX_RESULTS = 40;

/**
 * The results the page shows for query q: every doc is ranked, visibleResults() filters them, and only then the
 * list is capped. Capped first, an exact match behind 40 meaning-only docs that may not show was cut, and the
 * page said "Nothing close".
 * @param {object | null} model  @param {string} q  @param {object} index
 * @param {{ filter?: (d: number) => boolean, limit?: number }} [o]
 */
export function searchResults(model, q, index, { filter = null, limit = MAX_RESULTS } = {}) {
  const ranked = rank(model, q, index, { limit: Infinity, filter }).filter(([d, , exact]) => exact !== false || latin(index.texts[d]));
  return visibleResults(ranked, { meaning: knowsAWord(model, q), limit });
}
