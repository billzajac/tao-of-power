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
