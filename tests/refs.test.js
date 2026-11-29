import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.document ??= { createDocumentFragment: () => ({}), createTextNode: (t) => t };
const { refSegments } = await import('../app/js/notes.js');
const links = (t) => refSegments(t).filter((s) => s.n).map((s) => s.n);

test('passage references link, with lists and ranges', () => {
  assert.deepEqual(links('see passage 73'), [73]);
  assert.deepEqual(links('passages 22, 24, and 57'), [22, 24, 57]);
  assert.deepEqual(links('passages 22, 28 and 39'), [22, 28, 39]);
  assert.deepEqual(links('the Dao part (chapters 1–37)'), [1, 37]);
  assert.deepEqual(links('it becomes vessels” (28). The'), [28]);
  assert.deepEqual(links('admires itself (22, 24). And'), [22, 24]);
  assert.deepEqual(links('see (1–3) and (40 and 41)'), [1, 3, 40, 41]);
  assert.deepEqual(links('Laozi 24 uses it; Daodejing 40'), [24, 40]);
  assert.deepEqual(links('Daodejing ch.63: plan'), [63]);
});

test('other books and out-of-range numbers do not link', () => {
  assert.deepEqual(links('The Zhuangzi (chapter 14) tells'), []);
  assert.deepEqual(links('The Zhuangzi has a near twin. Chapter 12 lists'), []); // the Zhuangzi's chapter 12
  assert.deepEqual(links('as the Zhuangzi says of fish (6). Then'), []);
  assert.deepEqual(links('Baoyu reads it again in chapter 5'), []);
  assert.deepEqual(links('passage 99'), []);
  assert.deepEqual(links('in 1993 (a year)'), []);
});

test('text is preserved exactly', () => {
  const t = 'Compare passages 22, 24, and 57 (and 61) with Laozi 40.';
  assert.equal(refSegments(t).map((s) => s.text).join(''), t);
});

test('"to" ranges link both ends', () => {
  assert.deepEqual(links('passages 29 to 31 address'), [29, 31]);
  assert.deepEqual(links('Passages 72 to 75 stand together'), [72, 75]);
  assert.deepEqual(links('passage 5 to the end'), [5]);
});

// ---- Web addresses in note text ----
const { urlSegments, urlLabel } = await import('../app/js/notes.js');
const { staysOnPage } = await import('../app/js/sheet.js');

test('a web address becomes a link with a readable label', () => {
  const segs = urlSegments('See https://en.wikipedia.org/wiki/Mawangdui_Silk_Texts for more.');
  assert.deepEqual(segs.map((s) => s.text), ['See ', 'en.wikipedia.org/wiki/Mawangdui_Silk_Texts', ' for more.']);
  assert.equal(segs[1].href, 'https://en.wikipedia.org/wiki/Mawangdui_Silk_Texts');
});

test('closing punctuation stays outside the address', () => {
  for (const [t, href] of [['(https://example.org/a).', 'https://example.org/a'], ['at http://example.org/x, then', 'http://example.org/x'], ['“https://example.org/q?a=1”.', 'https://example.org/q?a=1']]) {
    assert.equal(urlSegments(t).find((s) => s.href).href, href);
  }
});

test('text with no address, or a bare scheme, is one plain piece', () => {
  assert.deepEqual(urlSegments('no link here (28)'), [{ text: 'no link here (28)' }]);
  assert.equal(urlSegments('the https:// scheme').some((s) => s.href), false);
  assert.equal(urlSegments('http://localhost is no site').some((s) => s.href), false);
});

test('urlLabel drops the scheme, www, and the trailing slash; decodes; shortens', () => {
  assert.equal(urlLabel('https://www.example.org/'), 'example.org');
  assert.equal(urlLabel('https://zh.wikisource.org/wiki/%E8%8E%8A%E5%AD%90'), 'zh.wikisource.org/wiki/莊子');
  assert.ok(urlLabel(`https://example.org/${'a'.repeat(100)}`).length <= 42);
  assert.equal(urlLabel('https://example.org/%E0%A4%A'), 'example.org/%E0%A4%A'); // bad escape: kept as is
});

test('numbers inside an address never become passage links', () => {
  const t = 'passage 5 and https://example.org/passage 7/(28)';
  const pieces = urlSegments(t);
  assert.ok(pieces[0].text.includes('passage 5'));
  assert.equal(pieces.find((s) => s.href).href, 'https://example.org/passage');
});

test('a link to the page that is open keeps the sheet from staying up', () => {
  assert.equal(staysOnPage('#/p/5', '#/p/5'), true);
  assert.equal(staysOnPage('#/', ''), true);
  assert.equal(staysOnPage('#/p/6', '#/p/5'), false);
  assert.equal(staysOnPage('#/p/5', '#/p/5?d=abc'), false);
  assert.equal(staysOnPage('https://example.org/', '#/p/5'), false);
});
