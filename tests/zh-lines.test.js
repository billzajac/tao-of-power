// English line → Chinese clauses (scripts/zh-lines.mjs, app/data/zh-lines.json): the clause rule, the built map,
// and lines checked by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { zhClauses, passageChars, segmentsFor, plainLine } from '../app/js/markup.js';
import { alignPassage, alignHash } from '../scripts/zh-lines.mjs';

const root = new URL('../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root)));
const text = read('app/data/text.json');
const align = read('app/data/zh-lines.json');
const passage = (n) => read(`app/data/passages/${String(n).padStart(2, '0')}.json`);
const all = text.map((t) => t.n).filter((n) => existsSync(new URL(`app/data/passages/${String(n).padStart(2, '0')}.json`, root)));

test('zhClauses: every Han character once, in order; a clause ends at its mark', () => {
  assert.deepEqual(zhClauses(['道可道，非常道；「名」可名。']).map((c) => [c.text, c.first]), [['道可道', 0], ['非常道', 3], ['名可名', 6]]);
  assert.deepEqual(zhClauses(['，，甲。', '乙']).map((c) => c.text), ['甲', '乙'], 'a mark with no character before it ends nothing');
  for (const n of all) {
    const segs = segmentsFor(text[n - 1], passage(n));
    const c = zhClauses(segs);
    assert.equal(c.map((x) => x.text).join(''), passageChars(segs).map((x) => x.ch).join(''), `passage ${n}`);
  }
});

test('zh-lines.json: one entry per rendering line, made from this text, ranges in order', () => {
  for (const n of all) {
    const p = passage(n);
    const segs = segmentsFor(text[n - 1], p);
    const C = zhClauses(segs);
    const a = align.passages[n];
    assert.ok(a, `passage ${n} is in zh-lines.json`);
    assert.equal(a.hash, alignHash(p.rendering, C), `passage ${n}: npm run build`);
    assert.equal(a.lines.length, p.rendering.length);
    let last = 0;
    a.lines.forEach((l, i) => {
      if (!p.rendering[i].trim()) { assert.equal(l, null, `passage ${n} line ${i} is a gap`); return; }
      if (!l) return;
      const [from, to] = l.c;
      assert.ok(from >= 0 && from <= to && to < C.length, `passage ${n} line ${i}: ${l.c}`);
      assert.ok(from >= last - 1, `passage ${n} line ${i} goes back`);
      last = from;
      const chars = passageChars(segs);
      for (const h of l.hot) assert.ok(h >= C[from].first && h < C[to].first + C[to].text.length && chars[h], `passage ${n} line ${i}: hot ${h}`);
    });
  }
});

const clausesOf = (n, i) => {
  const p = passage(n);
  const C = zhClauses(segmentsFor(text[n - 1], p));
  const l = align.passages[n].lines[i];
  return { text: plainLine(p.rendering[i]), clauses: C.slice(l.c[0], l.c[1] + 1).map((c) => c.text), hot: l.hot.map((h) => passageChars(segmentsFor(text[n - 1], p))[h].ch) };
};

test('align: lines checked by hand', () => {
  const bright = clausesOf(16, 10);
  assert.match(bright.text, /bright/);
  assert.deepEqual(bright.clauses, ['知常曰明']);
  assert.ok(bright.hot.includes('明'), 'bright stresses 明');
  assert.ok(!bright.hot.includes('曰'));
  assert.deepEqual(clausesOf(1, 5).clauses, ['無名', '天地之始']);
  const light = align.passages[52].lines.findIndex((l, i) => l && /^Use the light/.test(plainLine(passage(52).rendering[i])));
  assert.deepEqual(clausesOf(52, light).clauses, ['用其光']);
  assert.deepEqual(clausesOf(25, 17).clauses, ['域中有四大'], 'an override');
  assert.deepEqual(clausesOf(1, 13).clauses, ['此兩者', '同出而異名']);
  assert.deepEqual(clausesOf(1, 14).clauses, ['同出而異名'], 'a clause serves two lines');
});

test('alignPassage: an override wins; null leaves the line out', () => {
  const p = passage(1);
  const segs = segmentsFor(text[0], p);
  const a = alignPassage(p, segs, {}, { 0: [3, 4], 1: null });
  assert.deepEqual(a.lines[0].c, [3, 4]);
  assert.equal(a.lines[1], null);
});

test('align: mirror-image clauses go to the right lines (checked by hand)', () => {
  assert.deepEqual(clausesOf(56, 0).clauses, ['知者不言']);
  assert.deepEqual(clausesOf(56, 1).clauses, ['言者不知']);
  assert.deepEqual(clausesOf(81, 0).clauses, ['信言不美']);
  assert.deepEqual(clausesOf(81, 1).clauses, ['美言不信']);
  assert.deepEqual(clausesOf(23, 12).clauses, ['同於德者', '德亦樂得之']);
  assert.deepEqual(clausesOf(16, 18).clauses, ['天乃道']);
});
