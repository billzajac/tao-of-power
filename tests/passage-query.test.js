import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passageQuery, passageItemQuery } from '../app/js/passage-query.js';

test('no query: no draw, no item', () => {
  assert.deepEqual(passageQuery(undefined), { d: null, item: null });
  assert.deepEqual(passageQuery(''), { d: null, item: null });
});

test('each item kind', () => {
  assert.deepEqual(passageQuery('n=zz-note').item, { kind: 'note', id: 'zz-note' });
  assert.deepEqual(passageQuery('s=cook-ding').item, { kind: 'story', id: 'cook-ding' });
  assert.deepEqual(passageQuery('a=bell-zhong').item, { kind: 'art', id: 'bell-zhong' });
  assert.deepEqual(passageQuery('e=zz-wheelwright').item, { kind: 'echo', id: 'zz-wheelwright' });
  assert.deepEqual(passageQuery('w=2').item, { kind: 'wing', id: '2' });
});

test('ids are decoded; a leading ? is allowed', () => {
  assert.deepEqual(passageQuery('?n=a%20b%2Fc').item, { kind: 'note', id: 'a b/c' });
  assert.deepEqual(passageQuery('n=%E9%81%93').item, { kind: 'note', id: '道' });
});

test('d= and an item together', () => {
  assert.deepEqual(passageQuery('d=abc-12&s=dragon'), { d: 'abc-12', item: { kind: 'story', id: 'dragon' } });
  assert.deepEqual(passageQuery('n=x&d=abc'), { d: 'abc', item: { kind: 'note', id: 'x' } });
});

test('junk gives no item; the first valid item wins', () => {
  assert.deepEqual(passageQuery('zzz'), { d: null, item: null });
  assert.equal(passageQuery('n=').item, null);
  assert.equal(passageQuery('w=abc').item, null);
  assert.equal(passageQuery('n=%E0%A4%A').item, null); // bad escape
  assert.equal(passageQuery('x=1&y=2').item, null);
  assert.deepEqual(passageQuery('d=a b').d, null);
  assert.deepEqual(passageQuery('s=one&n=two').item, { kind: 'story', id: 'one' });
});

test('passageItemQuery builds what passageQuery reads, encoded', () => {
  for (const item of [{ kind: 'note', id: 'a b/c' }, { kind: 'story', id: 'dragon' }, { kind: 'art', id: 'x' }, { kind: 'echo', id: 'y' }, { kind: 'wing', id: '3' }]) {
    assert.deepEqual(passageQuery(passageItemQuery(item)).item, item);
  }
  assert.equal(passageItemQuery({ kind: 'note', id: 'a b' }), 'n=a%20b');
});

test('hasItem: an id from the address opens only an item that the data holds itself', async () => {
  const { hasItem } = await import('../app/js/passage-query.js');
  const data = { a: { x: 1 }, list: [{}, {}] };
  for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'nope']) assert.equal(hasItem(data.a, id), false, id);
  assert.equal(hasItem(data.a, 'x'), true);
  for (const id of ['__proto__', 'constructor', 'length', '-1', '2', '1.5', '01', '']) assert.equal(hasItem(data.list, id), false, id);
  for (const id of ['0', '1']) assert.equal(hasItem(data.list, id), true, id);
  assert.equal(hasItem(null, 'x'), false);
});

test('isPassageHash: a zero-padded passage number still names the passage', async () => {
  const { isPassageHash } = await import('../app/js/passage-query.js');
  assert.equal(isPassageHash('#/p/8?n=x', 8), true);
  assert.equal(isPassageHash('#/p/08?n=x', 8), true);
  assert.equal(isPassageHash('#/p/008?n=x', 8), false);
  assert.equal(isPassageHash('#/p/18?n=x', 8), false);
  assert.equal(isPassageHash('#/p/8', 8), false);
});
