import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LABEL } from '../app/js/search-labels.js';

const root = new URL('../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const index = read('app/data/search/index.json');
const lib = read('app/data/search/library.json');
const exc = read('app/data/search/excerpts.json');
const title = (n) => read(`app/data/passages/${String(n).padStart(2, '0')}.json`).title;

test('library.json and excerpts.json describe the same build as index.json', () => {
  assert.equal(lib.v, 1);
  assert.equal(exc.v, 1);
  assert.deepEqual(lib.book, { id: 'tao', title: 'Tao Te Ching', origin: 'https://tao.tensor.group' });
  assert.equal(lib.vecsHash, index.vecsHash);
  assert.equal(exc.vecsHash, index.vecsHash);
  assert.equal(lib.docs.length, index.count);
  assert.equal(exc.excerpts.length, index.count);
});

test('every href is a hash route; passage docs link to their passage', () => {
  index.docs.forEach((d, i) => {
    const { href, context } = lib.docs[i];
    assert.ok(href && href.startsWith('#/') && !href.includes('undefined'), `${i}: ${href}`);
    if (d.passages.length) {
      assert.equal(href, '#/p/' + d.passages[0]);
      assert.equal(context, `Passage ${d.passages[0]} · ${title(d.passages[0])}`);
    }
  });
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
