import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tokenize, loadModel, embed, keywords, rank, toInt8, bytesHash, loadIndex, knowsAWord, visibleResults, searchResults, MEANING_FLOOR, MEANING_MIN, MEANING_MAX } from '../app/js/search-core.js';
import { makeIndexLoader } from '../app/js/search-load.js';

const root = new URL('../', import.meta.url);
const meta = JSON.parse(readFileSync(new URL('app/model/potion-r29k-256-q4.json', root)));
const bin = readFileSync(new URL('app/model/potion-r29k-256-q4.bin', root));
const model = loadModel(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));

test('tokenizer matches the reference WordPiece tokenizer (fixture from HF tokenizers)', () => {
  const fx = JSON.parse(readFileSync(new URL('tests/fixtures/wordpiece.json', root)));
  for (const { text, tokens } of fx) assert.deepEqual(tokenize(text, model.ids), tokens, text.slice(0, 60));
});

test('embeddings are normalized and deterministic; unknown-only text gives null', () => {
  const a = embed(model, 'water wears away stone');
  const n = Math.sqrt(a.reduce((s, x) => s + x * x, 0));
  assert.ok(Math.abs(n - 1) < 1e-5);
  assert.deepEqual(embed(model, 'water wears away stone'), a);
  assert.equal(embed(model, '🙂🙂'), null);
});

test('keywords keep content words and single Han characters', () => {
  assert.deepEqual(keywords('What is the Dao of 無為?'), ['dao', '無', '為']);
  assert.deepEqual(keywords('Zhuangzi’s cook'), ['zhuangzi', 'cook']);
});

test('rank: meaning beats wording, and exact names get a bonus', () => {
  const texts = ['one who knows does not speak; one who speaks does not know', 'the price of grain and the tax on salt', 'cook ding carves the ox with a knife that never dulls'];
  const dim = model.dim;
  const vecs = new Int8Array(texts.length * dim);
  texts.forEach((t, i) => vecs.set(toInt8(embed(model, t)), i * dim));
  const idx = { vecs, dim, texts, titles: ['silence', 'tax', 'cook ding'] };
  assert.equal(rank(model, 'talking too much', idx)[0][0], 0);
  assert.equal(rank(model, 'butcher', idx)[0][0], 2);
  assert.equal(rank(model, 'tax', idx, { filter: (d) => d !== 1 })[0][0] === 1, false);
});

// ---- An index and vectors from different builds ----

const toBuf = (a) => new Int8Array(a).buffer;
const IX = { dim: 2, count: 2, vecsHash: '15fa0829', docs: [{ title: 'Café Night' }, { title: 'MORNING' }], text: ['cafe night', 'morning'] };

test('loadIndex refuses vectors of the wrong size or another build', () => {
  assert.equal(bytesHash(toBuf([1, -2, 3, -4])), '15fa0829'); // FNV-1a of the bytes 01 fe 03 fc
  const ok = loadIndex(IX, toBuf([1, -2, 3, -4]));
  assert.deepEqual([...ok.vecs], [1, -2, 3, -4]);
  assert.deepEqual([ok.dim, ok.titles, ok.texts], [2, ['cafe night', 'morning'], ['cafe night', 'morning']]);
  const mismatch = (e) => e.code === 'index-mismatch';
  for (const n of [0, 3, 6]) assert.throws(() => loadIndex(IX, new Int8Array(n).buffer), mismatch, `${n} values`);
  assert.throws(() => loadIndex(IX, toBuf([3, -4, 1, -2])), mismatch, 'same size, other bytes');
  assert.throws(() => loadIndex({ ...IX, vecsHash: undefined }, toBuf([1, -2, 3, -4])), mismatch, 'an index that names no hash');
});

// A fetch that serves real Response objects and records each request: [path, init.cache].
function fakeFetch(serve) {
  const asked = [];
  const fn = async (path, init) => { asked.push([path, init?.cache ?? null]); const body = serve(path, asked.length); return body == null ? new Response('no', { status: 404 }) : new Response(body); };
  return { fn, asked };
}
const F = ['data/search/index.json', 'data/search/vecs.bin'];
const good = (path) => (path === F[0] ? JSON.stringify(IX) : toBuf([1, -2, 3, -4]));

test('makeIndexLoader: a mismatch forgets both files and fetches once more; a second mismatch rejects; a failed load is retried', async () => {
  // One mismatched pair, then a good pair after the forget.
  let forgot = [];
  let fixed = false;
  const a = fakeFetch((p) => (fixed ? good(p) : (p === F[0] ? JSON.stringify({ ...IX, vecsHash: '16fa09bc' }) : toBuf([1, -2, 3, -4]))));
  const load = makeIndexLoader({ fetchFn: a.fn, forget: async (paths) => { forgot.push(paths); fixed = true; } });
  const ix = await load();
  assert.deepEqual([...ix.vecs], [1, -2, 3, -4]);
  assert.deepEqual(forgot, [F]);
  assert.deepEqual(a.asked.slice(0, 2).map((x) => x[1]), [null, null]);
  assert.deepEqual(a.asked.slice(2).sort(), [[F[0], 'reload'], [F[1], 'reload']]);
  assert.equal(await load(), ix, 'loaded once');
  assert.equal(a.asked.length, 4);

  // A second mismatch rejects, after one retry only; the next call starts over.
  forgot = [];
  const b = fakeFetch((p) => (p === F[0] ? JSON.stringify({ ...IX, vecsHash: '16fa09bc' }) : toBuf([1, -2, 3, -4])));
  const loadB = makeIndexLoader({ fetchFn: b.fn, forget: async (paths) => { forgot.push(paths); } });
  await assert.rejects(loadB(), (e) => e.code === 'index-mismatch');
  assert.deepEqual([forgot.length, b.asked.length], [1, 4]);
  await assert.rejects(loadB(), (e) => e.code === 'index-mismatch');
  assert.deepEqual([forgot.length, b.asked.length], [2, 8]);

  // Another failure (404) is not retried at once, and the next call tries again.
  let up = false;
  forgot = [];
  const c = fakeFetch((p) => (p === F[0] ? JSON.stringify(IX) : (up ? toBuf([1, -2, 3, -4]) : null)));
  const loadC = makeIndexLoader({ fetchFn: c.fn, forget: async (paths) => { forgot.push(paths); } });
  await assert.rejects(loadC(), /404/);
  assert.deepEqual([forgot.length, c.asked.length], [0, 2]);
  up = true;
  assert.deepEqual([...(await loadC()).vecs], [1, -2, 3, -4]);
});

test('the shipped index names the hash of the shipped vecs.bin', () => {
  const ix = JSON.parse(readFileSync(new URL('app/data/search/index.json', root)));
  const v = readFileSync(new URL('app/data/search/vecs.bin', root));
  const out = loadIndex(ix, v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
  assert.equal(out.docs.length, ix.count);
});

// ---- Made-up words find nothing ----

test('knowsAWord: zzqxv and asdf qwer are unknown; loneliness and water are known', () => {
  // Made-up words split into word pieces (zzqxv: z ##z ##q ##x ##v): the mean of the pieces is noise.
  for (const q of ['zzqxv', 'asdf qwer', 'xyz', 'qqq', 'blorp', 'the', 'what is it', '', '井', '🙂']) assert.equal(knowsAWord(model, q), false, q);
  for (const q of ['loneliness', 'water', 'my mother died', 'Feeling stuck?']) assert.equal(knowsAWord(model, q), true, q);
  // A real word the model holds in 2 or 3 long pieces: thankful ##ness, ser ##enity, tranquil ##ity.
  for (const q of ['thankfulness', 'serenity', 'tranquility', 'gratitude']) assert.equal(knowsAWord(model, q), true, q);
  // Four pieces, or a piece under 3 letters, is too short to trust: e ##qua ##ni ##mity, as ##df.
  for (const q of ['equanimity', 'asdf']) assert.equal(knowsAWord(model, q), false, q);
  assert.equal(knowsAWord(null, 'water'), false, 'no model yet');
});

test('visibleResults: word matches first, then meaning-only matches, each group cut by its own top score', () => {
  // [doc, score, exact]: exact = a query word is in the doc's text.
  const shown = (ranked, o) => visibleResults(ranked, o).map(([d]) => d);
  const f = MEANING_FLOOR;
  // Word matches first, even under a higher meaning-only score.
  assert.deepEqual(shown([[0, 0.5, false], [1, 0.2, true]]), [1, 0]);
  // An idea query with no word in any text ("gratitude"): the best one is under MEANING_FLOOR and still shows,
  // with the others within 80 % of it.
  assert.deepEqual(shown([[0, 0.21, false], [1, 0.17, false], [2, 0.16, false]]), [0, 1]); // 0.8 x 0.21 = 0.168
  // At MEANING_FLOOR or more, 60 % of the top is enough.
  assert.deepEqual(shown([[0, 0.3, false], [1, f, false], [2, f - 0.01, false]]), [0, 1]); // min(0.24, max(0.2, 0.18))
  assert.deepEqual(shown([[0, MEANING_MIN - 0.01, false]]), [], 'never under MEANING_MIN');
  // No known word in the query: meaning-only results never show.
  assert.deepEqual(shown([[0, 0.5, false], [1, 0.2, true]], { meaning: false }), [1]);
  // At most MEANING_MAX, and they fill only the places the word matches leave.
  const ideas = Array.from({ length: 30 }, (_, i) => [i, 0.3, false]);
  assert.equal(shown(ideas).length, MEANING_MAX);
  const words = Array.from({ length: 38 }, (_, i) => [100 + i, 0.4, true]);
  assert.deepEqual(shown([...words, ...ideas], { limit: 40 }).slice(36), [136, 137, 0, 1]);
  const full = shown([...words, [200, 0.4, true], [201, 0.4, true], ...ideas], { limit: 40 });
  assert.equal(full.length, 40);
  assert.ok(full.every((d) => d >= 100), 'no idea pushes out a word match');
  assert.deepEqual(shown([]), []);
});

test('rank marks each result exact (a query word is in the text) or meaning only', () => {
  const texts = ['the well in the town', 'water and stone', 'a deep spring'];
  const vecs = new Int8Array(texts.length * model.dim);
  texts.forEach((t, i) => vecs.set(toInt8(embed(model, t)), i * model.dim));
  const idx = { dim: model.dim, vecs, texts, titles: ['the well', 'stone', 'spring'] };
  const exact = (q) => Object.fromEntries(rank(model, q, idx).map(([d, , e]) => [d, e]));
  assert.deepEqual(exact('well'), { 0: true, 1: false, 2: false });
  assert.deepEqual(exact('zzqxv'), { 0: false, 1: false, 2: false });
});

test('shipped index: "zzqxv" shows nothing; "water" and "letting go of control" still show results', () => {
  const ix = JSON.parse(readFileSync(new URL('app/data/search/index.json', root)));
  const v = readFileSync(new URL('app/data/search/vecs.bin', root));
  const index = loadIndex(ix, v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
  const shown = (q) => visibleResults(rank(model, q, index, { limit: 40 }), { meaning: knowsAWord(model, q) });
  for (const q of ['zzqxv', 'asdf qwer', 'xyz', 'qqq', 'blorp']) assert.equal(shown(q).length, 0, q);
  for (const q of ['water', 'letting go of control']) assert.ok(shown(q).length > 0, q);
});

test('shipped index: an idea with no word in the book still finds ideas, after every word match', () => {
  const ix = JSON.parse(readFileSync(new URL('app/data/search/index.json', root)));
  const v = readFileSync(new URL('app/data/search/vecs.bin', root));
  const index = loadIndex(ix, v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
  for (const q of ['thankfulness', 'forgiveness', 'jealousy']) assert.ok(searchResults(model, q, index).length >= 3, q);
  for (const q of ['gratitude', 'peace', 'serenity', 'loneliness', 'letting go of control', 'water', 'Cook Ding']) {
    const flags = searchResults(model, q, index).map(([, , exact]) => exact);
    assert.ok(flags.length > 0, q);
    assert.equal(flags.indexOf(false) === -1 ? -1 : flags.slice(flags.indexOf(false)).indexOf(true), -1, `${q}: a word match after an idea match`);
  }
  // A doc in Chinese only is never an idea match. (In late 2026 every doc of this index has a Latin letter, so
  // this guards the next build, not today's; book-of-changes has Chinese-only docs and tests them.)
  for (const q of ['water', 'peace', 'gratitude']) {
    assert.ok(searchResults(model, q, index).every(([d, , exact]) => exact || /\p{Script=Latin}/u.test(index.texts[d])), q);
  }
});

test('shipped index: an exact word past rank 40 still shows ("Handan" finds its note)', () => {
  const ix = JSON.parse(readFileSync(new URL('app/data/search/index.json', root)));
  const v = readFileSync(new URL('app/data/search/vecs.bin', root));
  const index = loadIndex(ix, v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
  const shown = searchResults(model, 'Handan', index);
  assert.ok(shown.length > 0, 'Handan shows results');
  assert.ok(shown.some(([d]) => index.docs[d].type === 'note' && index.texts[d].includes('handan')), 'a note that names Handan shows');
  assert.ok(shown.length <= 40, 'at most 40 are shown');
  assert.ok(searchResults(model, 'water', index).length <= 40);
});

// ---- The shared core's ranking ----

const shipped = () => {
  const ix = JSON.parse(readFileSync(new URL('app/data/search/index.json', root)));
  const v = readFileSync(new URL('app/data/search/vecs.bin', root));
  return loadIndex(ix, v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
};

test('shipped index: a Han-only query scores on exact matches only', () => {
  const index = shipped();
  const shown = searchResults(model, '道', index);
  assert.ok(shown.length > 0, 'the word 道 is in the book');
  assert.ok(shown.every(([d, , exact]) => exact && index.texts[d].includes('道')), 'every result holds the character');
});

test('shipped index: a query equal to a whole title ranks that doc first', () => {
  const index = shipped();
  const d = index.docs.findIndex((x) => x.type === 'story');
  const title = index.docs[d].title;
  assert.equal(searchResults(model, title, index)[0][0], d, title);
  // Titles are folded: an accent in a title does not hide it from a plain query.
  assert.ok(index.titles.every((t) => t === t.normalize('NFD').replace(/\p{Mn}/gu, '')), 'titles have no accents');
});

test('shipped index: a passage found by its bare title (no number) ranks first', () => {
  const index = shipped();
  for (const n of [12, 8, 40]) {
    const d = index.docs.findIndex((x) => x.type === 'passage' && x.key === n);
    const bare = index.docs[d].title.replace(/^\d+ · /, '');
    assert.deepEqual(index.docs[d].names, [bare], `names of passage ${n}`);
    assert.equal(searchResults(model, bare, index)[0][0], d, bare);
  }
});

test('a failed index refresh can retry online and preserves other readers’ cached pairs', async (t) => {
  const deleted = [];
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: {
    keys: async () => ['other-reader'], open: async () => ({ delete: async (path) => deleted.push(path) }),
  } });
  t.after(() => { if (saved) Object.defineProperty(globalThis, 'caches', saved); else delete globalThis.caches; });
  let online = false;
  const fetchFn = async (path, init) => {
    const reload = init?.cache === 'reload';
    if (reload && !online) throw new TypeError('offline');
    const index = reload ? IX : { ...IX, vecsHash: '16fa09bc' };
    return new Response(path.endsWith('.json') ? JSON.stringify(index) : new Int8Array([1, -2, 3, -4]));
  };
  const load = makeIndexLoader({ fetchFn });
  await assert.rejects(load(), /offline/);
  online = true;
  assert.deepEqual([...(await load()).vecs], [1, -2, 3, -4]);
  assert.deepEqual(deleted, []);
});
