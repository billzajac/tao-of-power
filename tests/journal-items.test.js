// The journal as the journal browser's items (app/js/journal-items.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toItems, passageUnits, KINDS } from '../app/js/journal-items.js';

const t0 = '2026-12-06T10:00:00.000Z';
const journal = { entries: [
  { id: 'a', createdAt: t0, updatedAt: t0, passage: 19, text: 'Undyed silk.' },
  { id: 'b', createdAt: t0, updatedAt: '2026-12-06T11:00:00.000Z', passage: 42, text: 'Beside the line.', at: { key: 'line:3', snip: 'One gives birth to two' }, q: { id: 'q1', claim: 'What is the one?' }, drawId: 'd1' },
] };
const idx = { passages: { 19: { title: 'Undyed Silk, Uncarved Wood' }, 42: { title: 'One Gives Birth to Two' } } };

test('toItems: ids, times, units, and the kinds an entry has', () => {
  const [a, b] = toItems(journal, idx);
  assert.deepEqual([a.id, a.time, a.units, a.tags], ['a', t0, [19], []]);
  assert.ok(a.rev.startsWith(`${t0}|`));
  assert.deepEqual(b.tags, ['margin', 'question', 'draw']);
  assert.ok(b.rev.startsWith('2026-12-06T11:00:00.000Z|'));
  assert.equal(b.src, journal.entries[1]);
  assert.deepEqual(KINDS.map((k) => k.id), ['margin', 'question', 'draw']);
});

test('toItems: words search reads the question, the snip, and the title; meaning reads the reader\'s words only', () => {
  const [a, b] = toItems(journal, idx);
  assert.match(a.text, /Uncarved Wood/);
  for (const s of ['Beside the line.', 'What is the one?', 'One gives birth to two', 'One Gives Birth to Two']) assert.ok(b.text.includes(s), s);
  assert.equal(b.meaningText, 'Beside the line.');
  assert.equal(toItems(journal).at(0).text, 'Undyed silk.'); // no index: no title
});

test('passageUnits: 81 units, labelled with titles when the index has them', () => {
  const u = passageUnits(idx);
  assert.equal(u.length, 81);
  assert.deepEqual(u[18], { id: 19, short: '19', label: '19 · Undyed Silk, Uncarved Wood' });
  assert.equal(u[0].label, 'Passage 1');
});

test('toItems: the revision changes with the text even when the time is the same (a same-time merge)', () => {
  const one = toItems({ entries: [{ id: 'a', createdAt: t0, updatedAt: t0, passage: 1, text: 'first' }] })[0];
  const two = toItems({ entries: [{ id: 'a', createdAt: t0, updatedAt: t0, passage: 1, text: 'second' }] })[0];
  const same = toItems({ entries: [{ id: 'a', createdAt: t0, updatedAt: t0, passage: 1, text: 'first' }] })[0];
  assert.notEqual(one.rev, two.rev);
  assert.equal(one.rev, same.rev);
});
