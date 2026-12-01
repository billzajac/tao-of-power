// Trail: keep the reader's place. A tapped link, note, or character blinks; a drawer or page that the tap opens
// shows a moment later; Back or Close brings the reader to the same place, and the tapped thing blinks again.
// This file is the same, byte for byte, in each reading app and in the Library site (a drift test in each
// sibling repo checks it). It imports nothing and names no text. The sheet and the router call it.

/** What blinks on a tap. */
export const TARGETS = 'a[href], button.mark, button.han, [data-trail]';
/** What a return can find again: also the other buttons that open a drawer (a "More about" button, a glossary term). */
export const RECORDS = 'a[href], button, [data-trail]';
const WAIT = 340; // ms between the tap and what it opens: the tap's two quick pulses finish first
const BLINK_MS = 1150, TAP_MS = 450, MARK_MS = 600; // the return blink (3 pulses), the tap blink (2), the static mark

let cfg = { view: '#view', bar: '.bar', sheetOrigin: () => null };
/** view: the page root selector. bar: the sticky top bar selector. sheetOrigin: () => { el, rec } | null. */
export function configureTrail(c) { cfg = { ...cfg, ...c }; }

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Milliseconds left of the wait (340) after a tap at `at`. None for a keyboard activation or reduced motion. Pure. */
export function waitLeft(at, kb = false, t = now(), reduced = reducedMotion()) {
  if (at == null || kb || reduced) return 0;
  return Math.max(0, Math.min(WAIT, WAIT - (t - at)));
}

/**
 * Where a page goes back to, from its history entry: the link the reader left by ({ rec, y }) when that was the
 * last thing noted, else the scroll noted when the page last hid or settled ({ rec: null, y }); else null. Pure.
 */
export function returnPlace(state) {
  const t = state?.trail, here = Number.isFinite(state?.here) ? state.here : null;
  if (t && !(here != null && (state.hereAt || 0) > (t.at || 0))) return { rec: t.rec, y: t.y };
  return here != null ? { rec: null, y: here } : null;
}

/**
 * The place a history move brought back, kept for the route that the move starts. pop(state, hash) on each
 * popstate; take(hash, real) at the start of each route: the place, only for a real hashchange (not one that code
 * dispatched) to the page the move landed on. A sheet's own history steps never reach a route. Pure.
 */
export function makeReturns() {
  let pending = null;
  return {
    pop(state, hash) { const place = returnPlace(state); pending = place ? { place, hash } : null; },
    take(hash, real) { const p = pending; pending = null; return real && p && p.hash === hash ? p.place : null; },
  };
}

// ---- Blink -------------------------------------------------------------------------------------------------------

const timers = new WeakMap();
/**
 * Blink el: three slow pulses where the reader arrives or comes back; with { tap: true }, two quick pulses on the
 * thing just tapped, done before what it opens shows (a small character: the reader sees it was the one meant).
 * A static mark under reduced motion.
 */
export function blink(el, { tap = false } = {}) {
  if (!el?.classList) return;
  const cls = reducedMotion() ? 'trail-mark' : tap ? 'trail-tap' : 'trail-blink';
  el.classList.remove('trail-blink', 'trail-tap', 'trail-mark');
  void el.offsetWidth; // restart the animation
  el.classList.add(cls);
  clearTimeout(timers.get(el));
  timers.set(el, setTimeout(() => el.classList.remove(cls), cls === 'trail-mark' ? MARK_MS : tap ? TAP_MS : BLINK_MS));
}

/** Focus el without scrolling, when it can take focus. */
export function focusQuiet(el) {
  if (el?.isConnected && typeof el.focus === 'function') el.focus({ preventScroll: true });
}

// ---- Records: find a tapped element again after its container is built again -------------------------------------

const label = (x) => (x?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60);
const hrefOf = (x) => x?.getAttribute?.('href') ?? null;
const targets = (root) => [...root.querySelectorAll(RECORDS)].filter((x) => !x.matches?.('[data-nav]'));
const shown = (x) => !x.getClientRects || x.getClientRects().length > 0;

/** The element's top on screen, inside `scroller` (window or an element). */
function topIn(el, scroller) {
  const r = el.getBoundingClientRect?.();
  if (!r) return null;
  if (!scroller || scroller === globalThis.window) return r.top;
  return r.top - scroller.getBoundingClientRect().top;
}

/** A record of el among root's targets: its index, text, href, its neighbors' texts, and its top on screen. */
export function recordOf(root, el, scroller = globalThis.window) {
  const list = targets(root);
  const idx = list.indexOf(el);
  const at = (i) => (idx >= 0 ? label(list[i]) : '');
  return { idx, text: label(el), href: hrefOf(el), before: at(idx - 1), after: at(idx + 1), top: topIn(el, scroller) };
}

/**
 * The element a record names, or null. Same index and text: that one. Else, among targets with the same text and
 * href: the only one; or the nearest one whose two neighbors match; or the only one with one matching neighbor.
 * Anything less sure gives null, so a return never jumps to another 道.
 */
export function findRecord(root, rec) {
  if (!root || !rec) return null;
  const list = targets(root);
  const texts = list.map(label);
  const same = (i) => texts[i] === rec.text && hrefOf(list[i]) === rec.href;
  if (rec.idx >= 0 && rec.idx < list.length && same(rec.idx) && shown(list[rec.idx])) return list[rec.idx];
  const cands = [];
  for (let i = 0; i < list.length; i++) if (same(i) && shown(list[i])) cands.push(i);
  if (cands.length === 1) return list[cands[0]];
  const near = (a, b) => Math.abs(a - rec.idx) - Math.abs(b - rec.idx);
  const prev = (i) => texts[i - 1] ?? '', next = (i) => texts[i + 1] ?? '';
  const both = cands.filter((i) => prev(i) === rec.before && next(i) === rec.after);
  if (both.length) return list[both.sort(near)[0]];
  const one = cands.filter((i) => prev(i) === rec.before || next(i) === rec.after);
  return one.length === 1 ? list[one[0]] : null;
}

/** Scroll so el's top is at `top` on screen (in `scroller`), kept below the top bar and inside the screen. */
export function alignTo(el, top, scroller = window) {
  if (!el?.isConnected || !shown(el)) return false;
  const r = el.getBoundingClientRect();
  if (scroller === window) {
    const min = (document.querySelector(cfg.bar)?.getBoundingClientRect().bottom ?? 0) + 8;
    const h = window.visualViewport?.height ?? innerHeight;
    const max = Math.max(min, h - r.height - 8);
    const want = Math.min(Math.max(top ?? min, min), max);
    window.scrollBy(0, r.top - want);
    reveal(el);
  } else {
    const rel = r.top - scroller.getBoundingClientRect().top;
    const max = Math.max(8, scroller.clientHeight - r.height - 8);
    const want = Math.min(Math.max(top ?? 8, 8), max);
    scroller.scrollTop += rel - want;
  }
  return true;
}

// A target inside a box that scrolls sideways (a column of Chinese) is brought into that box's view too.
function reveal(el) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (p.scrollWidth <= p.clientWidth + 1 || !/auto|scroll/.test(getComputedStyle(p).overflowX)) continue;
    const r = el.getBoundingClientRect(), b = p.getBoundingClientRect();
    if (r.left < b.left || r.right > b.right) p.scrollLeft += r.left + r.width / 2 - (b.left + b.width / 2);
    return;
  }
}

/** True when el is fully inside the screen (below the top bar). */
export function onScreen(el) {
  if (!el?.isConnected || !shown(el)) return false;
  const r = el.getBoundingClientRect();
  const min = document.querySelector(cfg.bar)?.getBoundingClientRect().bottom ?? 0;
  return r.top >= min && r.bottom <= (window.visualViewport?.height ?? innerHeight);
}

// ---- Restore: put the place back, and again while late content moves it ---------------------------------------

let stopActive = null;
/** True while a restore runs. Other code that scrolls on its own waits for it (scrollSoon). */
export const restoring = () => stopActive !== null;
/** Stop a running restore. */
export function stopRestore() { stopActive?.(); }

/**
 * Run fn now, then again whenever `root` changes or resizes, for `ms` at most. Any reader input, or a page
 * change, stops it: the page never moves away from where the reader went.
 */
export function restore(fn, { root = document.querySelector(cfg.view) || document.body, ms = 2000 } = {}) {
  stopRestore();
  const inputs = ['touchstart', 'wheel', 'keydown', 'pointerdown'];
  let done = false, mo = null, ro = null, timer = 0, queued = false;
  const stop = () => {
    if (done) return;
    done = true;
    mo?.disconnect(); ro?.disconnect(); clearTimeout(timer);
    for (const e of inputs) removeEventListener(e, stop, true);
    removeEventListener('hashchange', stop);
    if (stopActive === stop) stopActive = null;
  };
  stopActive = stop;
  const run = () => { queued = false; if (!done) fn(); };
  const later = () => { if (!queued && !done) { queued = true; requestAnimationFrame(run); } };
  for (const e of inputs) addEventListener(e, stop, { capture: true, passive: true });
  addEventListener('hashchange', stop);
  run();
  if (done) return;
  if (typeof MutationObserver === 'function') { mo = new MutationObserver(later); mo.observe(root, { childList: true, subtree: true }); }
  if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(later); ro.observe(root); }
  timer = setTimeout(stop, ms);
}

/**
 * Bring a record back on screen at its old height (falling back to scrolling `scroller` to y), blink it and
 * focus it once. Returns through restore(), so late content still lands in place.
 */
export function bringBack(rec, { root, y = null, scroller = window, ms } = {}) {
  let found = null;
  restore(() => {
    const el = findRecord(root, rec);
    if (!el) {
      if (!found && y != null) { if (scroller === window) window.scrollTo(0, y); else scroller.scrollTop = y; }
      return;
    }
    alignTo(el, rec.top, scroller);
    if (!found) blink(el);
    if (el !== found) focusQuiet(el); // late content built the list again: focus its new copy
    found = el;
  }, { root, ms });
}

// ---- Taps and leaving --------------------------------------------------------------------------------------------

let tap = null, tapTimer = 0, last = null;
/** The page a tap was on: the path and the route, without the address's query (search words, a section). */
export const pageOf = () => location.pathname + location.hash.split('?')[0];
/** The tap that is being handled now: { el, at, kb, page }, or null. Read it before any await. */
export const takeTap = () => tap;
/** The last tap, however long ago: for the wait before a page shows (waitLeft(last.at, last.kb)). */
export const lastTap = () => last;
let used = null;
/** A tap has opened its drawer: claimTap() does not give it again. */
export const useTap = (t) => { if (t) used = t; };
/**
 * For a drawer that opens after an await its caller did not carry the tap through: the last tap, when it is
 * recent (maxAge ms), not used by another drawer, and still on screen; else null.
 */
export function claimTap(maxAge = 2000) {
  const t = last;
  return t && t !== used && now() - t.at <= maxAge && t.el?.isConnected ? t : null;
}

const plain = (e) => e.isTrusted && !e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

function onTap(e) {
  if (!plain(e)) return;
  const el = e.target?.closest?.('a[href], button, [data-trail]');
  if (!el) return;
  tap = last = { el, at: now(), kb: e.detail === 0, page: pageOf() };
  clearTimeout(tapTimer);
  tapTimer = setTimeout(() => { tap = null; }, 0); // the tap belongs to this click's handlers only
  const t = el.closest(TARGETS);
  if (t) blink(t, { tap: true });
}

/** True when following this link leaves the page in this tab (here: the location). Pure. */
export function leaves(a, here = location) {
  const target = a.getAttribute('target'); // an SVG link's .target is not a string
  if (target && target !== '_self') return false;
  if (a.hasAttribute('download')) return false;
  const h = a.getAttribute('href') || '';
  const norm = (x) => (x === '' || x === '#' || x === '#/' ? '#/' : x);
  if (h.startsWith('#')) return h.startsWith('#/') && norm(h) !== norm(here.hash); // a second tap: already there
  if (!/^https?:$/.test(a.protocol)) return false;
  return !(a.origin === here.origin && a.pathname === here.pathname && a.search === here.search);
}

/**
 * Note in this history entry where the reader is, before a link or code moves to another page: the scroll and
 * the record of the tapped link in the page (or of the thing that opened the drawer, for a link in a drawer).
 */
export function leave(el) {
  try {
    const view = document.querySelector(cfg.view) || document.body;
    let rec = null;
    if (el && view.contains(el) && el.matches(TARGETS)) rec = recordOf(view, el);
    else if (el && !view.contains(el)) {
      const o = cfg.sheetOrigin();
      if (o?.el?.isConnected && view.contains(o.el)) rec = recordOf(view, o.el);
      else if (o?.rec) rec = o.rec;
    }
    clearTimeout(settle);
    const at = Date.now();
    history.replaceState({ ...(history.state || {}), trail: { y: scrollY, rec, at }, here: scrollY, hereAt: at }, '');
  } catch { /* a history entry we cannot write: nothing to restore later */ }
}

// After the page's own handlers: a link that still goes somewhere leaves this page.
function onLeave(e) {
  if (e.defaultPrevented || !plain(e)) return;
  const a = e.target?.closest?.('a[href]');
  if (a && leaves(a)) leave(a);
}

// When the page hides (another tab, the phone's home screen, a reload) or a scroll settles, note the scroll in
// this history entry:
// with scrollRestoration 'manual' the browser does not keep it, and a phone may reload a tab it put away.
let settle = 0;
function notePlace() {
  const s = history.state;
  if (Number.isFinite(s?.here) && Math.abs(s.here - scrollY) < 2) return; // no move since: the link left by stays newest
  try { history.replaceState({ ...(s || {}), here: scrollY, hereAt: Date.now() }, ''); } catch { /* nothing to restore later */ }
}
/** The scroll noted when this entry's page last hid, for the first route after a reload; else null. */
export const placeOnLoad = (state = globalThis.history?.state) => (Number.isFinite(state?.here) ? state.here : null);

let started = false;
/** Listen for taps (blink) and departures (record), and note the place when the page hides. Once per page. */
export function startTrail(c = {}) {
  configureTrail(c);
  if (started || typeof document === 'undefined') return;
  started = true;
  document.addEventListener('click', onTap, { capture: true, passive: true });
  addEventListener('click', onLeave);
  addEventListener('pagehide', notePlace);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') notePlace(); });
  // Also once a scroll settles: a write while the page unloads does not always last. A page change first
  // cancels it, so it never writes the old page's place into the new page's entry.
  addEventListener('scroll', () => { clearTimeout(settle); settle = setTimeout(notePlace, 400); }, { passive: true });
  addEventListener('hashchange', () => clearTimeout(settle));
}
