// The sheet's drag decision (sheet.js dragMode): swipe back, pull to close, or leave the move to the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dragMode } from '../app/js/sheet.js';

const base = { sideOk: true, inSide: false, fromBody: true, scrollTop: 0 };

test("dragMode: Safari's first 1-3 px of a swipe on a scrolled body wait; the swipe then goes back", () => {
  const s = { ...base, scrollTop: 240 };
  assert.equal(dragMode({ ...s, dx: 2, dy: 0.5 }), 'wait');
  assert.equal(dragMode({ ...s, dx: 6, dy: 1 }), 'wait');
  assert.equal(dragMode({ ...s, dx: 14, dy: 2 }), 'x');
});

test('dragMode: a scroll of the body is left to the page', () => {
  assert.equal(dragMode({ ...base, scrollTop: 240, dx: 1, dy: 12 }), 'drop', 'down, body scrolled');
  assert.equal(dragMode({ ...base, dx: 1, dy: -6 }), 'drop', 'up');
  assert.equal(dragMode({ ...base, dx: -14, dy: 2 }), 'drop', 'right to left');
});

test('dragMode: a pull down at the top closes; its first pixels hold the page still', () => {
  assert.equal(dragMode({ ...base, dx: 0, dy: 3 }), 'claim');
  assert.equal(dragMode({ ...base, dx: 1, dy: 9 }), 'y');
  assert.equal(dragMode({ ...base, inSide: true, dx: 0, dy: 3 }), 'wait', 'never claim on a sideways scroller');
});

test("dragMode: the left edge (sideOk false) is the browser's back", () => {
  assert.equal(dragMode({ ...base, sideOk: false, dx: 30, dy: 1 }), 'drop');
});

test('dragMode: edge cases pinned', () => {
  assert.equal(dragMode({ ...base, sideOk: false, dx: 0, dy: 3 }), 'claim', 'a pull at the left edge still holds the page');
  assert.equal(dragMode({ ...base, dx: 8, dy: -5 }), 'wait', 'an upward diagonal is not yet an upward scroll');
  assert.equal(dragMode({ ...base, dx: 9, dy: 8.5 }), 'drop', 'about 45 degrees: neither a swipe nor a pull');
});
