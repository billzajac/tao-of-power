// app/js/deep.js is a byte-identical copy of book-of-changes app/js/core/deep.js.
// app/js/search-core.js is a copy of book-of-changes app/js/core/search.js (in part) and the ranking of
// app/js/core/search-view.js; the Library keeps the same copy (site/search/core.js). This test fails when
// the copy drifts. Each check skips when the other folder is not here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as copy from '../app/js/search-core.js';

const coreDir = new URL('../../book-of-changes/app/js/core/', import.meta.url);
const searchJs = new URL('search.js', coreDir);
const viewJs = new URL('search-view.js', coreDir);
const libraryJs = new URL('../../library/site/search/core.js', import.meta.url);
const VIEW = ['MEANING_MIN', 'MEANING_MAX', 'MEANING_FLOOR', 'visibleResults', 'MAX_RESULTS', 'searchResults'];

test('search-core.js: every export it shares with book-of-changes search.js is the same', async (t) => {
  if (!existsSync(searchJs)) return t.skip('../book-of-changes is not here');
  const source = await import(pathToFileURL(searchJs.pathname).href);
  const shared = Object.keys(copy).filter((k) => !VIEW.includes(k));
  assert.ok(shared.length >= 10, 'search-core.js has its search.js exports');
  for (const k of shared) {
    assert.ok(k in source, `search.js exports ${k}`);
    if (typeof copy[k] === 'function') {
      const a = copy[k].toString();
      assert.ok(a.length > 20);
      assert.equal(a, source[k].toString(), `${k} is the same function`);
    } else assert.equal(copy[k], source[k], `${k} is the same value`);
  }
});

test('search-core.js: the ranking of search-view.js is the same', (t) => {
  if (!existsSync(viewJs)) return t.skip('../book-of-changes is not here');
  // search-view.js imports DOM code, so it is read as text: each function's source and each constant's line.
  const view = readFileSync(viewJs, 'utf8');
  const own = readFileSync(new URL('../app/js/search-core.js', import.meta.url), 'utf8');
  for (const k of VIEW) {
    if (typeof copy[k] === 'function') {
      const src = copy[k].toString();
      assert.ok(src.startsWith(`function ${k}(`));
      assert.ok(view.includes(`export ${src}`), `${k} is the same function`);
    } else {
      assert.ok(view.includes(`export const ${k} = ${copy[k]};`), `${k} is ${copy[k]} in both`);
    }
  }
  const latin = own.split('\n').find((l) => l.startsWith('const latin = '));
  assert.ok(latin, 'search-core.js has latin()');
  assert.ok(view.includes(latin), 'latin() is the same');
});

test('search-core.js: the same as the Library copy, after the header comment', (t) => {
  if (!existsSync(libraryJs)) return t.skip('../library is not here');
  // The header is the comment up to the first blank line; it differs (each names its own folder).
  const body = (file) => readFileSync(file, 'utf8').split(/\n\n/).slice(1).join('\n\n');
  assert.equal(body(new URL('../app/js/search-core.js', import.meta.url)), body(libraryJs));
});

test('deep.js: byte-identical to book-of-changes app/js/core/deep.js', (t) => {
  // The main checkout when it has deep.js, else the BGE branch's worktree (until it merges).
  const source = ['../../book-of-changes/app/js/core/deep.js', '../../book-of-changes-bge/app/js/core/deep.js']
    .map((p) => new URL(p, import.meta.url)).find((u) => existsSync(u));
  if (!source) return t.skip('book-of-changes deep.js is not here');
  assert.ok(readFileSync(new URL('../app/js/deep.js', import.meta.url)).equals(readFileSync(source)), `app/js/deep.js differs from ${source.pathname}`);
});

test('trail.js: byte-identical to book-of-changes app/js/core/trail.js', (t) => {
  // The main checkout when it has trail.js, else the trail branch's worktree (until it merges).
  const source = ['../../book-of-changes/app/js/core/trail.js', '../../book-of-changes.trail/app/js/core/trail.js']
    .map((p) => new URL(p, import.meta.url)).find((u) => existsSync(u));
  if (!source) return t.skip('book-of-changes trail.js is not here');
  assert.ok(readFileSync(new URL('../app/js/trail.js', import.meta.url)).equals(readFileSync(source)), `app/js/trail.js differs from ${source.pathname}`);
});

test('build-stamp.js: byte-identical to book-of-changes app/js/core/build-stamp.js', (t) => {
  const source = new URL('../../book-of-changes/app/js/core/build-stamp.js', import.meta.url);
  if (!existsSync(source)) return t.skip('book-of-changes build-stamp.js is not here');
  assert.ok(readFileSync(new URL('../app/js/build-stamp.js', import.meta.url)).equals(readFileSync(source)), 'app/js/build-stamp.js differs from book-of-changes');
});

for (const [own, core] of [['app/js/journal-browser.js', 'app/js/core/journal-browser.js'], ['app/css/journal-browser.css', 'app/css/journal-browser.css']]) {
  test(`${own}: byte-identical to book-of-changes ${core}`, (t) => {
    // The main checkout when it has the file, else the journal-browser branch's worktree (until it merges).
    const source = [`../../book-of-changes/${core}`, `../../book-of-changes-jb/${core}`]
      .map((p) => new URL(p, import.meta.url)).find((u) => existsSync(u));
    if (!source) return t.skip(`book-of-changes ${core} is not here`);
    assert.ok(readFileSync(new URL(`../${own}`, import.meta.url)).equals(readFileSync(source)), `${own} differs from ${source.pathname}`);
  });
}
