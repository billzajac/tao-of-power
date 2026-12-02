import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LABEL } from '../app/js/search-labels.js';
import { passageQuery } from '../app/js/passage-query.js';
import { buildDocs, excerptOf, writeLibraryExport } from '../scripts/build-search.mjs';

const root = new URL('../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const index = read('app/data/search/index.json');
const lib = read('app/data/search/library.json');
const exc = read('app/data/search/excerpts.json');
const title = (n) => read(`app/data/passages/${String(n).padStart(2, '0')}.json`).title;

test('library.json and excerpts.json describe the same build as index.json', () => {
  assert.equal(lib.v, 1);
  assert.equal(exc.v, 1);
  assert.deepEqual(lib.book, { id: 'tao', title: 'Tao Te Ching', origin: 'https://tao.windupworkshop.com' });
  assert.equal(lib.vecsHash, index.vecsHash);
  assert.equal(exc.vecsHash, index.vecsHash);
  assert.equal(lib.docs.length, index.count);
  assert.equal(exc.excerpts.length, index.count);
});

const ITEM = { note: 'note', story: 'story', art: 'art', echo: 'echo', wing: 'wing' };
const art = read('app/data/art.json');
const echoes = read('app/data/echoes.json');
const wing = read('app/data/wing.json');
const pass = (n) => read(`app/data/passages/${String(n).padStart(2, '0')}.json`);

test('every href is a hash route; passage docs link to their passage', () => {
  index.docs.forEach((d, i) => {
    const { href, context } = lib.docs[i];
    assert.ok(href && href.startsWith('#/') && !href.includes('undefined'), `${i}: ${href}`);
    if (d.passages.length) {
      assert.match(href, new RegExp(`^#/p/${d.passages[0]}(\\?|$)`));
      assert.equal(context, `Passage ${d.passages[0]} \u00b7 ${title(d.passages[0])}`);
    }
  });
});

test('passages, questions, plates, and culture keep a plain passage link', () => {
  index.docs.forEach((d, i) => {
    if (['passage', 'question', 'plate', 'culture'].includes(d.type)) assert.equal(lib.docs[i].href, '#/p/' + d.passages[0]);
  });
});

test('a note, story, art, echo, or Wing doc links to its item, and the item exists', () => {
  const seen = {};
  index.docs.forEach((d, i) => {
    if (!ITEM[d.type] || !d.passages.length) return; // an item on no passage links to the book search
    seen[d.type] = (seen[d.type] || 0) + 1;
    const href = lib.docs[i].href;
    const m = href.match(/^#\/p\/(\d{1,2})\?(.+)$/);
    assert.ok(m, `${d.type} ${i}: ${href}`);
    const n = Number(m[1]);
    assert.equal(n, d.passages[0]);
    const { d: draw, item } = passageQuery(m[2]);
    assert.equal(draw, null);
    assert.equal(item.kind, d.type);
    const { id } = item;
    if (d.type === 'note') { assert.equal(id, d.key[1]); assert.ok(pass(n).notes[id], href); }
    if (d.type === 'story') { assert.equal(id, d.key); assert.ok(art.stories[id], href); }
    if (d.type === 'art') { assert.equal(id, d.key); assert.ok(art.catalog[id], href); }
    if (d.type === 'echo') { assert.equal(id, d.key[1]); assert.ok(echoes.passages[n].some((e) => e.id === id), href); }
    if (d.type === 'wing') { assert.equal(Number(id), d.key[1]); assert.ok(wing.passages[n][Number(id)], href); }
  });
  for (const k of Object.keys(ITEM)) assert.ok(seen[k] > 0, `no ${k} docs`);
});

test('the exact href shapes', () => {
  const first = (type) => index.docs.findIndex((d) => d.type === type && d.passages.length);
  const note = index.docs[first('note')];
  assert.equal(lib.docs[first('note')].href, `#/p/${note.passages[0]}?n=${encodeURIComponent(note.key[1])}`);
  const story = index.docs[first('story')];
  assert.equal(lib.docs[first('story')].href, `#/p/${story.passages[0]}?s=${encodeURIComponent(story.key)}`);
  const a = index.docs[first('art')];
  assert.equal(lib.docs[first('art')].href, `#/p/${a.passages[0]}?a=${encodeURIComponent(a.key)}`);
  const e = index.docs[first('echo')];
  assert.equal(lib.docs[first('echo')].href, `#/p/${e.key[0]}?e=${encodeURIComponent(e.key[1])}`);
  const w = index.docs[first('wing')];
  assert.equal(lib.docs[first('wing')].href, `#/p/${w.key[0]}?w=${w.key[1]}`);
});

test('a glossary doc links to the book search on its title, with no context', () => {
  const gl = index.docs.map((d, i) => [d, i]).filter(([d]) => d.type === 'glossary');
  assert.ok(gl.length > 0);
  for (const [d, i] of gl) {
    assert.equal(lib.docs[i].href, '#/search?q=' + encodeURIComponent(d.title));
    assert.equal(lib.docs[i].context, '');
  }
});

test('excerpts are at most 601 characters; a cut one ends with an ellipsis', () => {
  for (const e of exc.excerpts) {
    assert.ok(e.length <= 601);
    if (e.length > 560) assert.ok(e.endsWith('…') || e.length <= 600);
  }
  assert.ok(exc.excerpts.some((e) => e.endsWith('…')));
});

test('labels match the search page labels; the service worker skips _headers', () => {
  assert.deepEqual(lib.labels, LABEL);
  assert.ok(!readFileSync(new URL('app/sw.js', root), 'utf8').includes('_headers'));
});

test('each excerpt is the excerpt of that doc rebuilt from the data files', () => {
  const { docs } = buildDocs(root);
  assert.equal(docs.length, index.count);
  docs.forEach((d, i) => {
    assert.equal(d.title, index.docs[i].title, `${i}: doc order differs from index.json`);
    assert.equal(exc.excerpts[i], excerptOf(d.plainBody), `${i}: ${d.title}`);
    if (d.plainBody.length > 600) {
      assert.ok(exc.excerpts[i].endsWith('…') && exc.excerpts[i].length <= 601, `${i}: a long body needs a cut excerpt`);
    }
  });
  assert.ok(docs.some((d) => d.plainBody.length > 600));
});

test('writeLibraryExport throws when the docs and the index differ in count', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lib-export-'));
  try {
    mkdirSync(join(dir, 'out'));
    copyFileSync(new URL('app/data/search/index.json', root), join(dir, 'out', 'index.json'));
    const run = (n) => writeLibraryExport(
      Array.from({ length: n }, () => ({ plainBody: 'x', passages: [], title: 't', type: 'glossary', key: 'k' })),
      'h', index.count, new URL('out/', pathToFileURL(dir + '/')), {},
    );
    for (const n of [index.count - 1, index.count + 1]) {
      assert.throws(() => run(n), (e) => e.message.includes(String(n)) && e.message.includes(String(index.count)));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the build reads the index count back from the written index.json', async () => {
  const { indexCount } = await import('../scripts/build-search.mjs');
  assert.equal(indexCount(new URL('app/data/search/', root)), index.count);
});
