// Bottom sheet with a back stack. openSheet() pushes; chained notes push again.
// Each level also pushes a browser history entry, so the phone's back gesture
// steps back through the notes and then closes the sheet, and never leaves the page.
import { h, clear } from './ui.js';
import { TARGETS, pageOf, takeTap, claimTap, useTap, recordOf, findRecord, alignTo, onScreen, blink, focusQuiet, waitLeft, reducedMotion, configureTrail } from './trail.js';

let stack = [];
let shown = null; // the stack level whose body is on screen
let root, scrim, panel, titleEl, kindEl, ttlEl, crumbsEl, bodyEl, backBtn, lastFocus, closeTimer;
// Trail: the page element that opened the sheet ({ el, rec, top }), the timers that show what a tap opened
// after its blink, and whether the last back came from a finger swipe (the finger already moved the panel).
let origin = null, inTimer = 0, fwdTimer = 0, gestureBack = false, closes = 0, firstFocus = null;

// True when the current history entry is the one we pushed for the top level.
const ownsHistory = () => stack.length > 0 && history.state?.sheet === stack.length;
const stateDepth = () => history.state?.sheet || 0;

// History steps we started with history.go() and whose popstate has not come yet,
// and note levels opened meanwhile (their pushState waits until the step lands).
let pending = 0, queued = 0;

function go(n) { pending++; history.go(n); }

// Keep the note stack and browser history in step after any history move.
function onPopState() {
  const depth = stateDepth();
  if (pending) {
    pending--;
    if (pending) return;
    const base = stack.length - queued; // levels that history should show now
    if (depth > base) { go(base - depth); return; } // landed on stale entries: keep going back
    const trimmed = depth < base;
    if (trimmed) stack.splice(depth, base - depth); // the step we started removed levels
    for (let i = 1; i <= queued; i++) history.pushState({ sheet: depth + i }, '');
    queued = 0;
    if (trimmed) { if (stack.length) render('back'); else hide(); }
    return;
  }
  // A move by the reader (back or forward gesture, browser buttons).
  if (depth < stack.length) popTo(depth);
  else if (depth > stack.length) go(stack.length - depth); // stale entries (after a link or a forward move)
}

if (typeof window !== 'undefined') {
  // A reload keeps history.state; a sheet entry with no sheet on screen is stale.
  if (history.state?.sheet) { const { sheet, ...rest } = history.state; history.replaceState(Object.keys(rest).length ? rest : null, ''); }
  addEventListener('popstate', onPopState);
  configureTrail({ sheetOrigin: () => origin });
}

function ensure() {
  if (panel) return;
  root = document.getElementById('sheet-root');
  scrim = h('div', { class: 'scrim', onclick: closeAll });
  backBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Back', text: '‹', onclick: back });
  kindEl = h('span', { class: 'kind' });
  titleEl = h('h2', { id: 'sheet-title' });
  crumbsEl = h('nav', { class: 'crumbs', 'aria-label': 'Notes you opened' });
  bodyEl = h('div', { class: 'body', onclick: onBodyClick });
  panel = h('section', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title' },
    h('div', { class: 'grab', 'aria-hidden': 'true' }),
    h('header', {}, backBtn, ttlEl = h('div', { class: 'ttl' }, kindEl, titleEl),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', text: '×', onclick: closeAll })),
    crumbsEl,
    bodyEl);
  hintEl = h('p', { class: 'here-hint', role: 'status', 'aria-live': 'polite', hidden: true });
  panel.querySelector('header').after(hintEl);
  enableDrag();
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && stack.length) closeAll(); });
}

/**
 * True when a click on this link in the sheet would go nowhere: an in-app link to the page already open
 * (the browser fires no hashchange then, so the page's route would never close the sheet). Pure.
 */
export function staysOnPage(href, hash) {
  if (!href || !href.startsWith('#')) return false;
  const norm = (x) => (x === '' || x === '#' || x === '#/' ? '#/' : x);
  return norm(href) === norm(hash || '');
}

// A link to another page closes the sheet through the router (hashchange). A link to this very page does
// that here, so the tap always shows the page. Modified clicks and links to other sites keep the browser's way.
function onBodyClick(e) {
  const a = e.target.closest?.('a[href]');
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (!staysOnPage(a.getAttribute('href'), location.hash)) return;
  e.preventDefault();
  closeAll();
}

// An element between the touch and the panel that scrolls sideways keeps its swipe.
function inSideScroller(el) {
  for (; el && el !== panel; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)) return true;
  }
  return false;
}

/**
 * What a touch that has moved (dx, dy) from its start is, before it is decided. Pure.
 * 'x': a swipe back (left to right). 'y': a pull down to close. 'drop': a move the page or a scroller owns.
 * 'wait': too small to tell yet. 'claim': too small, but downward on a body at its top: hold the page still, so
 * pull-to-refresh never starts (never a sideways start or a sideways scroller: iOS decides native panning on the
 * first move, and claiming it would freeze that scroller). Safari sends moves of 1 px: a scrolled body must not
 * drop a swipe before it is wide enough to tell (Chrome waits about 15 px before its first move).
 */
export function dragMode({ dx, dy, sideOk, inSide, fromBody, scrollTop }) {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (dy < -4 && ay > ax) return 'drop'; // upward: a scroll
  if (ax < 10 && ay < 8) {
    if (dy > 0 && ay > ax && !inSide && !(fromBody && scrollTop > 0)) return 'claim';
    return 'wait';
  }
  if (sideOk && dx > 0 && ax > ay * 1.5) return 'x';
  if (ax > ay) return 'drop'; // a sideways move we do not own
  if (dy < 0 || (fromBody && scrollTop > 0)) return 'drop'; // a scroll of the body
  return 'y';
}

// Pull down to close, or swipe left to right to go back one note (close on the first).
// The sheet follows the finger; a long or fast move acts, a short one springs back.
// A pull that starts in the scrolled body only counts when the body is at its top,
// so reading still scrolls normally.
function enableDrag() {
  let x0 = null, y0 = null, t0 = 0, dx = 0, dy = 0, mode = null, fromBody = false, sideOk = false, inSide = false, top0 = 0;
  // Clear the gesture and any half-moved position, so the sheet is never stuck.
  const reset = () => {
    x0 = y0 = null; dx = dy = 0; mode = null;
    panel.classList.remove('dragging');
    panel.style.transform = '';
    scrim.style.opacity = '';
  };
  panel.addEventListener('touchstart', (e) => {
    if (!stack.length || e.touches.length !== 1) { reset(); return; } // closing, or a second finger
    const t = e.touches[0];
    fromBody = bodyEl.contains(e.target);
    top0 = bodyEl.scrollTop; // a pull counts only when the body was at its top when the touch began
    // The left screen edge belongs to the browser's own back gesture.
    inSide = inSideScroller(e.target);
    sideOk = t.clientX > 24 && !inSide;
    x0 = t.clientX; y0 = t.clientY; t0 = e.timeStamp; dx = dy = 0; mode = null;
  }, { passive: true });
  panel.addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    dx = e.touches[0].clientX - x0;
    dy = e.touches[0].clientY - y0;
    if (!mode) {
      const m = dragMode({ dx, dy, sideOk, inSide, fromBody, scrollTop: top0 });
      if (m === 'drop') { reset(); return; }
      if (m === 'claim' && e.cancelable) e.preventDefault();
      if (m === 'claim' || m === 'wait') return;
      mode = m;
      panel.classList.add('dragging');
    }
    if (e.cancelable) e.preventDefault();
    if (mode === 'x') {
      const d = Math.max(0, dx);
      panel.style.transform = `translateX(${d}px)`;
      if (stack.length === 1) scrim.style.opacity = String(Math.max(0, 1 - d / (panel.offsetWidth || 1)));
    } else {
      const d = Math.max(0, dy);
      panel.style.transform = `translateY(${d}px)`;
      scrim.style.opacity = String(Math.max(0, 1 - d / (panel.offsetHeight || 1)));
    }
  }, { passive: false });
  panel.addEventListener('touchend', (e) => {
    const ms = Math.max(1, e.timeStamp - t0);
    const m = mode;
    const goBack = m === 'x' && (dx > Math.min(110, panel.offsetWidth * 0.3) || (dx / ms > 0.5 && dx > 40));
    const close = m === 'y' && (dy > Math.min(140, panel.offsetHeight * 0.3) || (dy / ms > 0.6 && dy > 30));
    reset();
    if (goBack) { gestureBack = true; back(); }
    else if (close) closeAll();
  }, { passive: true });
  // An interrupted gesture springs back; it never closes the sheet.
  panel.addEventListener('touchcancel', reset, { passive: true });
}

const crumbLabel = (s) => s.title || s.kind || 'Note';

// The trail of notes above the current one. Tap a step to jump back to it.
function renderCrumbs() {
  clear(crumbsEl);
  crumbsEl.hidden = stack.length < 2;
  if (crumbsEl.hidden) return;
  stack.forEach((s, i) => {
    const last = i === stack.length - 1;
    if (i) crumbsEl.append(h('span', { class: 'sep', 'aria-hidden': 'true', text: '›' }));
    crumbsEl.append(last
      ? h('span', { class: 'crumb here', 'aria-current': 'page', text: crumbLabel(s) })
      : h('button', { class: 'crumb', type: 'button', text: crumbLabel(s), onclick: () => jumpTo(i + 1) }));
  });
  crumbsEl.scrollLeft = crumbsEl.scrollWidth; // show the newest steps
}

// dir: 'fwd' (a new level: it slides in from the right), 'back' (an earlier level: it slides in from the left,
// at its old scroll, and the thing tapped there blinks), or none (the first level).
function render(dir) {
  clearHint();
  clearTimeout(fwdTimer); fwdTimer = 0;
  const top = stack.at(-1);
  kindEl.textContent = top.kind || '';
  titleEl.textContent = top.title || '';
  backBtn.hidden = stack.length < 2;
  renderCrumbs();
  leave();
  shown = top;
  clear(bodyEl).append(top.build());
  bodyEl.scrollTop = 0;
  const slide = dir === 'fwd' ? 'slide-from-right' : dir === 'back' && !gestureBack ? 'slide-from-left' : null;
  gestureBack = false;
  for (const el of [bodyEl, ttlEl]) {
    el.classList.remove('slide-from-right', 'slide-from-left');
    if (slide) { void el.offsetWidth; el.classList.add(slide); }
  }
  // Deeper: the crumb of the level just left blinks once the new level has slid in: Back goes there.
  if (dir === 'fwd') {
    const crumb = [...crumbsEl.querySelectorAll('button.crumb')].at(-1);
    if (crumb) setTimeout(() => { if (crumb.isConnected) blink(crumb); }, reducedMotion() ? 0 : 220);
  }
  const ret = dir === 'back' ? top.ret : null;
  if (ret) {
    bodyEl.scrollTop = ret.scrollTop;
    const el = findRecord(bodyEl, ret);
    if (el) { alignTo(el, ret.top, bodyEl); blink(el); focusQuiet(el); }
  }
}

// Blink the title and show a short line in the sheet: the thing tapped is the one already open.
let hintEl, hintTimer;
function clearHint() { clearTimeout(hintTimer); if (hintEl) { hintEl.textContent = ''; hintEl.hidden = true; } titleEl?.classList.remove('pulse'); }
function pulse(msg) {
  hintEl.hidden = false;
  hintEl.textContent = msg;
  titleEl.classList.remove('pulse'); void titleEl.offsetWidth; titleEl.classList.add('pulse');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(clearHint, 1800);
}

/**
 * build: () => Node. Pushes onto the stack (so chained notes can go back).
 * onClose: () => void, optional. Runs each time this level's body leaves the screen (the sheet closes, or
 * another level or a new build replaces it). A level shown again runs build() again.
 * key: names what the sheet shows (e.g. "char:道"). Opening a key that is already open does not nest:
 * the current sheet blinks and says so; a key deeper in the trail jumps back to that level.
 */
export function openSheet({ title, kind, build, key, onClose, origin: from, focus }) {
  ensure();
  clearTimeout(closeTimer);
  // from: the tap that opened this ({ el, at, kb }, read before any await), an element, or null. Default: this click's tap.
  const tap = from === undefined ? takeTap() || claimTap() : from;
  // Opened late (after an await) for a tap on another page: the reader has moved on. On the same page the
  // tapped element may have been built again (search results): the drawer opens, with no origin.
  if (from?.page && from.page !== pageOf()) return;
  const el0 = tap?.nodeType ? tap : tap?.el || null;
  const el = el0?.isConnected ? el0 : null;
  useTap(tap);
  if (el && !el.closest(TARGETS)) blink(el); // a button that opens a drawer blinks too, while the drawer waits
  // A second tap in the drawer while the level its first tap opened still waits to show: that level is
  // replaced, so Back from it goes to the drawer both taps came from.
  if (fwdTimer && el && bodyEl.contains(el)) {
    clearTimeout(fwdTimer);
    const lvl = stack.at(-1);
    stack[stack.length - 1] = { ...lvl, title, kind, build, key, onClose };
    stack.at(-2).ret = { ...recordOf(bodyEl, el, bodyEl), scrollTop: bodyEl.scrollTop };
    const top = stack.at(-1);
    fwdTimer = setTimeout(() => { fwdTimer = 0; if (stack.at(-1) === top) render('fwd'); }, waitLeft(tap?.at, tap?.kb));
    return;
  }
  // A second tap on the page while the sheet its first tap opened still waits to show: that sheet is replaced.
  if (inTimer && stack.length === 1 && el && !panel.contains(el)) {
    stack[0] = { title, kind, build, key, onClose };
    const view = document.getElementById('view');
    origin = { el, rec: view?.contains(el) ? recordOf(view, el) : null, top: el.getBoundingClientRect().top };
    firstFocus = focus || null;
    render();
    return; // the waiting timer shows it
  }
  // A level that waits to show (after its tap's blink) shows now: the reader moved on.
  if (fwdTimer) { clearTimeout(fwdTimer); fwdTimer = 0; render('fwd'); }
  const opening = stack.length === 0 || !panel.isConnected;
  if (key && !opening) {
    const at = stack.findIndex((x) => x.key === key);
    if (at === stack.length - 1) { pulse('You are already here.'); return; }
    if (at >= 0) { jumpTo(at + 1); setTimeout(() => pulse('Back to this one.'), 120); return; }
  }
  if (!opening && el && bodyEl.contains(el)) stack.at(-1).ret = { ...recordOf(bodyEl, el, bodyEl), scrollTop: bodyEl.scrollTop };
  closes++; // an open cancels the return of a close still under way
  stack.push({ title, kind, build, key, onClose });
  if (pending) queued++; else history.pushState({ sheet: stack.length }, '');
  const wait = waitLeft(tap?.at, tap?.kb);
  if (opening) {
    const view = document.getElementById('view');
    origin = el && !panel.contains(el)
      ? { el, rec: view?.contains(el) ? recordOf(view, el) : null, top: el.getBoundingClientRect().top }
      : null;
    render();
    lastFocus = document.activeElement;
    root.append(scrim, panel);
    // Focus moves into the sheet when it shows, so a screen reader does not announce it early.
    firstFocus = focus || null;
    const show = () => requestAnimationFrame(() => {
      inTimer = 0;
      if (!stack.length) return; // closed meanwhile
      scrim.classList.add('in'); panel.classList.add('in');
      const f = typeof firstFocus === 'function' ? firstFocus() : firstFocus;
      (f?.isConnected ? f : panel.querySelector('.icon-btn[aria-label="Close"]')).focus({ preventScroll: true });
    });
    clearTimeout(inTimer);
    if (wait) inTimer = setTimeout(show, wait); else show();
  } else if (wait) {
    const top = stack.at(-1);
    fwdTimer = setTimeout(() => { fwdTimer = 0; if (stack.at(-1) === top) render('fwd'); }, wait);
  } else render('fwd');
}

// Show level `depth` (1 = the first note); 0 closes. Does not touch history.
function popTo(depth) {
  stack.length = Math.min(stack.length, depth);
  if (stack.length) render('back'); else hide();
}

// Go to level `depth` through history, so the browser's back and forward stay in step.
function jumpTo(depth) {
  if (depth >= stack.length) return;
  if (ownsHistory() && !pending) go(depth - stack.length); // popstate trims the stack
  else popTo(depth);
}

function back() { jumpTo(stack.length - 1); }

// The body on screen goes away (another level replaces it, or the sheet closes): tell its level.
function leave() {
  const was = shown;
  shown = null;
  was?.onClose?.();
}

// leaving: the page is changing (a route, or code that scrolls elsewhere): do not bring the origin back.
function hide({ leaving = false } = {}) {
  clearHint();
  leave();
  clearTimeout(inTimer); inTimer = 0; clearTimeout(fwdTimer); fwdTimer = 0;
  const from = origin;
  origin = null;
  stack = []; queued = 0;
  scrim.classList.remove('in');
  panel.classList.remove('in');
  closeTimer = setTimeout(() => { if (!stack.length) { scrim.remove(); panel.remove(); } }, 280);
  lastFocus?.focus?.({ preventScroll: true });
  if (from && !leaving) comeBack(from);
}

// Once the sheet has slid away: the thing that opened it is on screen (moved only when it is not), blinks, and
// has focus. A page change or the reader's own touch first cancels it.
function comeBack(from) {
  const stops = ['hashchange', 'touchstart', 'wheel', 'keydown', 'pointerdown'];
  const mine = ++closes; // a later close or open wins
  let timer = 0;
  const cancel = () => { clearTimeout(timer); for (const e of stops) removeEventListener(e, cancel, true); };
  for (const e of stops) addEventListener(e, cancel, { capture: true, passive: true });
  timer = setTimeout(() => {
    cancel();
    if (stack.length || mine !== closes) return;
    const view = document.getElementById('view');
    const el = from.el?.isConnected ? from.el : from.rec && view ? findRecord(view, from.rec) : null;
    if (!el) return;
    if (!onScreen(el)) alignTo(el, from.top);
    blink(el);
    focusQuiet(el);
  }, reducedMotion() ? 0 : 280);
}

/** Close the sheet. { leaving: true } when the page changes or scrolls elsewhere: the origin does not come back. */
export function closeAll({ leaving = false } = {}) {
  if (!panel || !stack.length) return;
  // Remove our history entries too, so a later back gesture leaves the page as expected.
  // After a route change the current entry is the new page, not ours: just hide.
  const steps = ownsHistory() && !pending ? stack.length : 0;
  hide({ leaving: leaving === true });
  if (steps) go(-steps);
}

export const sheetOpen = () => stack.length > 0;
