// Chapter search by meaning with BGE-small-en-v1.5 (int8 ONNX, onnxruntime-web). (Core.)
// The static search (search.js) ranks single docs with a 4-bit token table. That table does not link a
// question such as "how can I get my talent noticed?" to the chapter that answers it. This module encodes the
// question with a small transformer, scores every doc of the book against vectors made at build time with the
// same code (scripts/core/deep-index.mjs), and ranks chapters: the mean of each chapter's 3 best docs, less the
// chapter's hub score (chapterHubs: how much higher than the book's other chapters that chapter scores for any
// text of the book; some chapters scored high for every question and pushed the right one down).
// It is the shipped form of the Library experiment eval/experiments/chapter-ranking (rank.py, abstention.py).
// No imports and no DOM: the same file runs in the browser, in Node at build time, and in the other sites built
// from this template (byte-identical copies; their copy tests compare it). The caller passes the tokenizer of search.js.

/** The dimension of a BGE-small vector. */
export const DEEP_DIM = 384;
/** BGE's instruction for a query (documents get none). */
export const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
/** At most this many token ids per text, [CLS] and [SEP] included (the experiment's truncation). */
export const MAX_IDS = 160;
/** A chapter scores the mean of this many of its best docs (all of them when it has fewer). */
export const CHAPTER_DOCS = 3;
/** The hub version: deep.json names it (hubDocs); a hub made with another CHAPTER_DOCS is not used. */
export const HUB_DOCS = CHAPTER_DOCS;
/** A hub is centred when its mean over the chapters with docs is within this of 0 (rounding to 6 places). */
export const HUB_CENTRED = 1e-5;
/** At most this many chapters show. */
export const DEEP_LIMIT = 40;
/** Under the Library's "All", each book keeps up to this many chapters. */
export const DEEP_RESERVED = 10;

/**
 * Token ids for BGE: tokenize (search.js: BERT pre-tokenizer + WordPiece) with BGE's vocab, then
 * [CLS] … [SEP], cut to MAX_IDS. Equal to Hugging Face tokenizers on every indexed text (tests/core/fixtures/bge-ids.json).
 */
export function bgeIds(text, vocab, tokenize) {
  const ids = tokenize(text, vocab).slice(0, MAX_IDS - 2).map((t) => vocab.get(t));
  return [vocab.get('[CLS]'), ...ids, vocab.get('[SEP]')];
}

/** Unit-length copy of a vector (Float32Array). */
export function normalize(v) {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

/**
 * An encoder over an onnxruntime-web module. ort: the module (browser: ort.wasm.min.mjs; Node: the npm package);
 * model: the bytes of the ONNX file (Uint8Array); vocab: Map token -> id; tokenize: search.js tokenize.
 * encode(text) resolves to the normalized CLS vector. One text per run: a batch would pad, and padding moves the
 * int8 activations of the others. Calls run one after another.
 */
export async function makeEncoder(ort, model, vocab, tokenize) {
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  const output = session.outputNames[0];
  let queue = Promise.resolve();
  const run = async (text) => {
    const ids = bgeIds(text, vocab, tokenize);
    const n = ids.length;
    const tensor = (values) => new ort.Tensor('int64', BigInt64Array.from(values, BigInt), [1, n]);
    const feeds = { input_ids: tensor(ids), attention_mask: tensor(ids.map(() => 1)), token_type_ids: tensor(ids.map(() => 0)) };
    const out = await session.run(feeds);
    return normalize(out[output].data.subarray(0, DEEP_DIM));
  };
  return {
    encode(text) {
      const p = queue.then(() => run(text));
      queue = p.catch(() => {});
      return p;
    },
  };
}

/** Round a normalized vector to int8 (x127), as the experiment did (half away from zero; it never hit a tie). */
export function toInt8(v) {
  const q = new Int8Array(v.length);
  for (let i = 0; i < v.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(v[i] * 127)));
  return q;
}

/** The chapter of a doc key: a number, or the first item of an array; 0 is none (scripts/eval/metrics.mjs unitOf). */
export function unitOfKey(key) {
  const u = typeof key === 'number' ? key : Array.isArray(key) && typeof key[0] === 'number' ? key[0] : 0;
  return u || 0;
}

/** A doc takes part when its text has a lowercase ASCII letter (English) and it belongs to one chapter. */
export const deepUnit = (doc, text) => (/[a-z]/.test(text) ? unitOfKey(doc.key) : 0);

/**
 * The query as the index texts are written, for the exact-text test: lower case without accents, curly quotes
 * made straight (a phone types ’), quotes around it and a final ? ! or . dropped, runs of spaces made one.
 */
const plain = (q) => String(q).toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '')
  .replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim()
  .replace(/^["']+|["']+$/g, '').replace(/[?!.]$/, '').trim();

/**
 * True when chapter search answers query q in corpus idx ({ texts, names } of loadIndex, or of the merged
 * Library index): no text holds the whole query and no name holds it (a quote or a title keeps the word search),
 * the query has 2 keywords or more, an ASCII letter, and a word the static model knows. s: { keywords,
 * knowsAWord } of search.js; model: the static model (null: word search only, so no chapter search).
 */
export function routeDeep(q, idx, s, model) {
  if (!model || !/[a-z]/i.test(q) || s.keywords(q).length < 2 || !s.knowsAWord(model, q)) return false;
  const p = plain(q);
  if (!p) return false;
  // names[d] holds the word form of each name of doc d (search.js loadIndex): equal to the query's words.
  const words = (p.match(/[\p{L}\p{N}]+/gu) || []).join(' ');
  return !idx.texts.some((t) => t.includes(p)) && !idx.names.some((n) => n.includes(words));
}

/** Dot product of float query qv with int8 row d of vecs, scaled back to a cosine. */
function score(qv, vecs, d) {
  const off = d * DEEP_DIM;
  let s = 0;
  for (let i = 0; i < DEEP_DIM; i++) s += qv[i] * vecs[off + i];
  return s / 127;
}

/**
 * Chapters of one book for query vector qv. deep: { vecs (Int8Array count x DEEP_DIM), units (chapter per doc,
 * 0 for none), hub (optional: chapterHubs(), checked by loadDeep) }; filter(d): docs to use (optional); hub: the
 * hub to use in place of deep.hub (null: none; the Library passes each book's own). Returns [[bestDoc,
 * chapterScore, bestScore]] by chapter score (ties: the higher doc first, as rank.py's reverse sort).
 * chapterScore: the mean of the CHAPTER_DOCS best doc scores, less hub[chapter] (often below 0; only the order
 * counts). bestScore: the best doc's own score, with no hub: the off-topic filter reads it.
 */
export function chapterRank(qv, deep, { filter, hub = deep.hub } = {}) {
  const { vecs, units } = deep;
  const per = new Map();
  for (let d = 0; d < units.length; d++) {
    const u = units[d];
    if (!u || (filter && !filter(d))) continue;
    const s = score(qv, vecs, d);
    let g = per.get(u);
    if (!g) per.set(u, (g = []));
    g.push([s, d]);
  }
  const out = [];
  for (const [u, g] of per) {
    g.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
    const top = g.slice(0, CHAPTER_DOCS);
    out.push([g[0][1], top.reduce((a, [s]) => a + s, 0) / top.length - (hub ? hub[u] : 0), g[0][0]]);
  }
  return out.sort((a, b) => b[1] - a[1] || b[0] - a[0]);
}

/**
 * The hub score of each chapter, made at build time (scripts/core/deep-index.mjs) from the book's own vectors:
 * every doc with a chapter acts as a query, and each other chapter gets its chapter score for it (the mean of its
 * CHAPTER_DOCS best docs); a chapter's hub is the mean over the docs of all the other chapters. A chapter that
 * is close to everything (a theme the whole book keeps coming back to) has a high hub. Returns an array indexed by chapter
 * (hub[0] = 0; a chapter number with no docs is 0), centred (see below), rounded to 6 places. O(docs^2): seconds in Node, never in
 * the browser. Chosen from lambda 0.5 / 1 / 1.5 on the Library eval (docs/search-eval.md in ../library).
 */
export function chapterHubs({ vecs, units }) {
  const n = units.length;
  const docs = [];
  for (let d = 0; d < n; d++) if (units[d]) docs.push(d);
  const max = Math.max(0, ...units);
  const sum = new Float64Array(max + 1), cnt = new Float64Array(max + 1);
  const best = new Float64Array((max + 1) * CHAPTER_DOCS);
  const has = new Int32Array(max + 1);
  for (const p of docs) {
    const po = p * DEEP_DIM, up = units[p];
    best.fill(-Infinity);
    has.fill(0);
    for (const d of docs) {
      const u = units[d];
      if (u === up) continue;
      const o = d * DEEP_DIM;
      let x = 0;
      for (let i = 0; i < DEEP_DIM; i++) x += vecs[po + i] * vecs[o + i];
      x /= 127 * 127;
      // Keep the CHAPTER_DOCS best scores of chapter u, sorted high to low.
      const b = u * CHAPTER_DOCS;
      if (has[u] < CHAPTER_DOCS) has[u]++;
      let j = Math.min(has[u], CHAPTER_DOCS) - 1;
      if (x <= best[b + j]) continue;
      while (j > 0 && best[b + j - 1] < x) { best[b + j] = best[b + j - 1]; j--; }
      best[b + j] = x;
    }
    for (let u = 1; u <= max; u++) {
      if (!has[u]) continue;
      let t = 0;
      for (let j = 0; j < has[u]; j++) t += best[u * CHAPTER_DOCS + j];
      sum[u] += t / has[u];
      cnt[u]++;
    }
  }
  // Centred: less the mean over the chapters with docs. In a book the order is the same; in the Library's "All"
  // each book keeps its mean score, so the hub moves no book down against another (docs/search-eval.md).
  let mean = 0, withDocs = 0;
  for (let u = 1; u <= max; u++) if (cnt[u]) { mean += sum[u] / cnt[u]; withDocs++; }
  mean /= withDocs || 1;
  return Array.from(sum, (s, u) => (cnt[u] ? Math.round((s / cnt[u] - mean) * 1e6) / 1e6 : 0));
}

/**
 * The hub of deep.json when it is whole: made with this HUB_DOCS, one finite number for each chapter of units
 * (index 0 included), with a mean of 0 over the chapters of units (within HUB_CENTRED). Else null: the book ranks with no hub, as before hubs. A partial hub is never used: one
 * missing chapter (taken as 0) would put that chapter first for every question.
 */
export function validHub(dj, units) {
  const { hub, hubDocs } = dj || {};
  if (hubDocs !== HUB_DOCS || !Array.isArray(hub)) return null;
  const max = Math.max(0, ...units);
  if (hub.length !== max + 1 || !hub.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  // Centred (chapterHubs): a hub from before centring would move this book down against the others in "All".
  const has = [...new Set(units)].filter((u) => u > 0);
  if (Math.abs(has.reduce((t, u) => t + hub[u], 0) / (has.length || 1)) > HUB_CENTRED) return null;
  return hub;
}

/**
 * Library "All": lists = [[book, chapterRank() rows with docs in the merged index]] in the order of the books.
 * Each book keeps up to `reserved` chapters; the other places go by score, `limit` in all, shown by score.
 */
export function mergeChapters(lists, { limit = DEEP_LIMIT, reserved = DEEP_RESERVED } = {}) {
  const all = lists.flatMap(([, rows]) => rows).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  // With many books the reserves alone would pass the limit: each keeps its share at most (as searchAll does).
  const most = Math.min(reserved, Math.floor(limit / Math.max(1, lists.length)));
  const keep = new Set(lists.flatMap(([, rows]) => rows.slice(0, most).map((r) => r[0])));
  for (const r of all) {
    if (keep.size >= limit) break;
    keep.add(r[0]);
  }
  return all.filter((r) => keep.has(r[0]));
}

/**
 * The off-topic filter (abstention.py). calibration: { answer: string[], empty: string[] } (calibration.json);
 * vectors: their query vectors, in the same order. direction = unit(mean answer) - unit(mean empty).
 */
export function gateDirection(answerVecs, emptyVecs) {
  const mean = (vs) => {
    const m = new Float32Array(DEEP_DIM);
    for (const v of vs) for (let i = 0; i < DEEP_DIM; i++) m[i] += v[i];
    return normalize(m);
  };
  const a = mean(answerVecs), e = mean(emptyVecs);
  return a.map((x, i) => x - e[i]);
}

/** The best doc score of a book for qv (docs with a chapter only). */
export function bestScore(qv, deep) {
  let best = -Infinity;
  for (let d = 0; d < deep.units.length; d++) if (deep.units[d]) best = Math.max(best, score(qv, deep.vecs, d));
  return best;
}

/** A book's cut-off: the best doc score that any off-topic calibration question reaches in it. */
export function gateCutoff(emptyVecs, deep) {
  return Math.max(...emptyVecs.map((v) => bestScore(v, deep)));
}

/**
 * True when the results of qv show: the query is on the answerable side of the direction, or its best doc
 * score passes the cut-off. best: bestScore over the surface (the max over the books for Library "All");
 * cutoff: that surface's cut-off (the max over the books for "All").
 */
export function gateAccepts(qv, direction, best, cutoff) {
  let d = 0;
  for (let i = 0; i < DEEP_DIM; i++) d += qv[i] * direction[i];
  return d >= 0 || best > cutoff;
}

/**
 * True when this browser can run the model: WebAssembly with SIMD (the runtime's wasm needs it). Checked before
 * the offer, so a reader is never asked to download what cannot run. (A CSP without 'wasm-unsafe-eval' still
 * fails later, at compile time; the page then shows word matches.)
 */
export function deepSupported() {
  try {
    // The smallest module with a v128 result: (func (result v128) v128.const i32x4 0 0 0 0)
    return typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 22, 1, 20, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 11]));
  } catch { return false; }
}

/** FNV-1a over bytes (8 hex digits), as bytesHash in search.js: it tells two builds apart. Not a security hash. */
export function fnv(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let x = 0x811c9dc5;
  for (let i = 0; i < b.length; i++) x = Math.imul(x ^ b[i], 0x01000193) >>> 0;
  return x.toString(16).padStart(8, '0');
}

/**
 * A hash of what the vectors were made from: each doc's chapter and text, in order (index.json docs and text).
 * vecsHash alone is not enough: the static vector of a text is a mean of its tokens, so two orders of the same
 * words ("fear follows hope", "hope follows fear") give the same bytes.
 */
export function textHash(ix) {
  const parts = ix.text.map((t, d) => `${unitOfKey(ix.docs[d]?.key)}\t${t}`);
  return fnv(new TextEncoder().encode(parts.join('\n')));
}

const mismatch = (message, code = 'deep-mismatch') => Object.assign(new Error(`deep search: ${message}`), { code });

/**
 * The deep data of a book, from deep.json (dj), the ArrayBuffer of deep.bin, the book's index.json (ix), and the
 * SHA-256 of the model that encodes the queries (manifest.sha256). Throws (code 'deep-mismatch') when it is
 * from another index build or another model, or not its own vectors; (code 'deep-off') when the site turned it
 * off. header: check deep.json only. anyModel: skip the model check (before the manifest is known).
 */
export function loadDeep(dj, buf, ix, modelSha, { header = false, anyModel = header } = {}) {
  if (dj?.v !== 1) throw mismatch('unknown version');
  if (dj.enabled === false) throw mismatch('turned off', 'deep-off');
  if (!anyModel && (!modelSha || dj.modelSha !== modelSha)) throw mismatch('built with another model');
  if (dj.vecsHash !== ix.vecsHash || dj.count !== ix.count || dj.units?.length !== ix.count) throw mismatch('not built with this index');
  if (dj.textHash !== textHash(ix)) throw mismatch('not built from these texts');
  if (dj.dim !== DEEP_DIM) throw mismatch(`dim ${dj.dim}`);
  if (header) return null; // deep.json alone, before any download
  const vecs = new Int8Array(buf);
  if (vecs.length !== dj.count * DEEP_DIM) throw mismatch(`deep.bin holds ${vecs.length} values`);
  if (fnv(buf) !== dj.deepHash) throw mismatch('deep.bin is not the one deep.json names');
  return { vecs, units: dj.units, model: dj.model, cutoff: dj.cutoff, hub: validHub(dj, dj.units) };
}

/**
 * Join the model's chunks and check each against the manifest ({ total, chunks: [{ file, bytes, fnv }] }).
 * get(file) resolves to an ArrayBuffer; onBytes(n) after each chunk (progress). Throws on a short or changed chunk.
 */
export async function loadChunks(manifest, get, onBytes = () => {}) {
  const out = new Uint8Array(manifest.total);
  let at = 0;
  for (const c of manifest.chunks) {
    const b = new Uint8Array(await get(c.file));
    if (b.length !== c.bytes || fnv(b) !== c.fnv) throw mismatch(`${c.file} is not the one the manifest names`);
    out.set(b, at);
    at += b.length;
    onBytes(at);
  }
  if (at !== manifest.total) throw mismatch('the model is short');
  return out;
}
