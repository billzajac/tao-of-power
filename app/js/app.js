// Router, service worker, and app-wide state.
import { h, clear, toast } from './ui.js';
import { closeAll } from './sheet.js';
import { showBuild } from './build-stamp.js';
import { startTrail, makeReturns, lastTap, waitLeft, bringBack, placeOnLoad, returnPlace, findRecord, blink, focusQuiet } from './trail.js';
import * as journalStore from './journal.js';
import { makeSyncer, available as passkeysAvailable, REC, WIPED, BLOCKED } from './sync.js';
import { setDraftGate, typedText } from './drafts.js';
import { makeState } from './store.js';
import { drawView } from './views/draw.js';
import { passageView } from './views/passage.js';
import { journalView, refreshJournal } from './views/journal.js';
import { browseView } from './views/browse.js';
import { aboutView } from './views/about.js';
import { howView } from './views/how.js';
import { searchView, deepFilesUsed } from './views/search.js';
import { galleryView, storiesView, cultureView } from './views/library.js';
import { setGlossary, setRareGlyphs } from './notes.js';
import { trackView } from './track.js';
import { passageQuery } from './passage-query.js';
import { getGlossary, getRareGlyphs } from './data.js';
import { initShare } from './share.js';

if (location.protocol === 'https:' && navigator.serviceWorker) {
  // During a release, the previous HTML can load this entry without the head script.
  if (!document.querySelector('script[src="js/start-sw-update.js"]')) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  }
  // A first visit may download passage search before the worker controls the page. Fetch those files again on
  // the first claim, so the worker stores them for offline search.
  if (!navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener('controllerchange', () => {
    for (const f of deepFilesUsed()) fetch(new URL(f, document.baseURI).href).catch(() => {});
  }, { once: true });
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data === 'incomplete') toast('Offline copy incomplete. It will retry next time.', { warn: true });
  });
}

initShare(); // before any await, so the browser's install offer is caught

// state.change(fn, after) is the one way to change and save the journal (store.js). Every save, every draft
// write, and every snapshot write goes through syncer.gate(): while a tab removes the journal, it waits.
export const state = makeState({
  load: () => journalStore.load(),
  save: (j) => journalStore.save(j),
  gate: (fn, st) => syncer.gate(fn, st),
  stamp: () => syncer.stamp(), // an editor's saves carry it: another account never receives them (sync.js)
  toast,
  onSaved: () => { askPersistentStorage(); syncer.syncNow(); },
});

// Optional passkey sync. A sync saves straight to storage (not persist), so it never triggers itself.
const lsProxy = {
  getItem: (k) => localStorage.getItem(k),
  setItem: (k, v) => localStorage.setItem(k, v),
  removeItem: (k) => localStorage.removeItem(k),
};
export const syncer = makeSyncer({
  fetch: (...a) => fetch(...a),
  storage: lsProxy,
  getJournal: () => state.journal,
  setJournal: (j, { replace = false } = {}) => {
    // A sync result merges with storage (another tab may have saved); only the
    // reader's explicit "use only the account's journal" / "remove it" replace it.
    const next = replace ? j : journalStore.merge(j, journalStore.load());
    const r = journalStore.save(next);
    // A merge result stays in memory even when storage is full (sync.js checks storage, not memory, before a
    // delete). A replace that could not be saved changes nothing: "Nothing changed" must be true.
    if (r.ok || !replace) state.journal = next;
    if (!r.ok) toast(`Could not save: ${r.error}. Export your journal now.`, { warn: true, ms: 8000 });
    return r.ok; // false: "Delete synced copy" and "Remove it from this browser" must not go on
  },
  snapshot: (j) => journalStore.snapshot(j),
  wipe: wipeLocal,
  reload: () => { state.journal = journalStore.load(); },
  onDefer: () => toast('Another tab is removing the journal from this browser. This will be saved when it is done.', { warn: true, ms: 8000 }),
  // While a save waits, closing or reloading the tab would lose it: the browser asks first.
  onWaiting: (on) => { if (on) addEventListener('beforeunload', askFirst); else removeEventListener('beforeunload', askFirst); },
  onBlocked: () => toast(BLOCKED, { warn: true, ms: 12000 }),
  locks: navigator.locks, // one sign-out or delete at a time across tabs
  onChange: (detail) => {
    if (detail.expired) toast('Signed out of sync. Sign in again on the Journal page.', { warn: true, ms: 6000 });
    if (detail.wiped) afterWipe();
    dispatchEvent(new CustomEvent('tao:sync', { detail }));
  },
});

function askFirst(e) { e.preventDefault(); e.returnValue = ''; }

/** "Remove it from this browser" also removes the Replace snapshot and unsent drafts. Only the tab that runs it calls this (sync.js). */
function wipeLocal() {
  try {
    localStorage.removeItem(journalStore.SNAPSHOT_KEY);
    const drafts = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith('tao.draft')) drafts.push(k); }
    for (const k of drafts) localStorage.removeItem(k); // passage drafts, question drafts, margin-note drafts
  } catch { /* storage blocked: nothing to remove */ }
}

/**
 * "Remove it from this browser", in this tab or another. The journal in memory was read again already (the
 * syncer did it). A text box that holds typed text keeps it: the page is not built again, and the reader is
 * told. Its draft writer writes the draft again only after the reader types again (drafts.js). With no typed text, the router builds
 * the page from the emptied journal (the hashchange event also stops a playing Listen row). Storage is never
 * removed here: only the tab that ran the wipe removes it (sync.js calls wipeLocal).
 */
function afterWipe() {
  if (typedText()) {
    toast('The journal was removed from this browser in another tab. Your unsaved text is still here; Save keeps it.', { warn: true, ms: 10000 });
    return;
  }
  dispatchEvent(new HashChangeEvent('hashchange'));
}
syncer.onWipedElsewhere(afterWipe);
setDraftGate((fn) => syncer.gate(fn), () => { try { return localStorage.getItem(WIPED); } catch { return null; } });

// While a passkey sign-in or sign-up runs, the Journal page is not built again from another tab's change (its
// account prompt must stay on screen). A change skipped meanwhile builds the page when the ceremony ends.
let signingIn = 0;
let skipped = false;
export async function duringSignIn(fn) {
  signingIn++;
  try { return await fn(); } finally {
    if (!--signingIn && skipped) { skipped = false; rebuildJournal(); }
  }
}
// Another tab changed the journal or the account: the Journal page draws itself again (refreshJournal), keeping
// the reader's search and filters; its rows keep an open edit or confirm box. If the page is not built yet,
// build it, but never over typed text (an open entry edit has no draft).
function rebuildJournal() {
  if (location.hash !== '#/journal') return;
  if (signingIn) skipped = true;
  else if (!refreshJournal() && !typedText()) route();
}

let asked = false;
function askPersistentStorage() {
  if (asked || !navigator.storage?.persist) return;
  asked = true;
  navigator.storage.persisted().then((p) => p || navigator.storage.persist()).catch(() => {});
}

const routes = [
  [/^#?\/?$/, () => drawView()],
  [/^#\/p\/(\d{1,2})(?:\?([^#]*))?$/, (m) => { const q = passageQuery(m[2]); return passageView(Number(m[1]), q.d, q.item); }],
  [/^#\/journal$/, (m, { back }) => journalView({ restore: back })], // Back brings back the search and filters
  [/^#\/browse$/, () => browseView()],
  [/^#\/about(?:\?s=([\w-]+))?$/, (m) => aboutView(m[1])],
  [/^#\/how$/, () => howView()],
  [/^#\/search(?:\?q=([^&]*))?$/, (m) => searchView(m[1] ? safeDecode(m[1]) : '')],
  [/^#\/art$/, () => galleryView()],
  [/^#\/stories$/, () => storiesView()],
  [/^#\/culture$/, () => cultureView()],
];

const accountOf = (v) => { try { return JSON.parse(v || 'null')?.account ?? null; } catch { return null; } };
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

let shownPassage = null; // the passage number on screen, or null

// Trail: taps blink, and Back or Forward to a page brings back the place the reader left it at (trail.js).
// The router scrolls on a return, so the browser does not.
startTrail();
showBuild(); // the commit in the footer
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
const returns = makeReturns();
addEventListener('popstate', (e) => returns.pop(e.state, location.hash));
let seq = 0, filled = 0; // routes in the order they started; the newest one shown
// The first route: Back from another site brings the link left by (or the noted place); a reload, the place.
const navType = globalThis.performance?.getEntriesByType?.('navigation')?.[0]?.type;
let firstPlace = navType === 'back_forward' ? returnPlace(history.state) : placeOnLoad() != null ? { rec: null, y: placeOnLoad() } : null;
// Back to a page the browser kept whole (back-forward cache): its scroll is kept; the link left by blinks.
addEventListener('pageshow', (e) => {
  const p = e.persisted ? returnPlace(history.state) : null;
  const el = p?.rec ? findRecord(document.getElementById('view'), p.rec) : null;
  if (el) { blink(el); focusQuiet(el); }
});

async function route(e) {
  closeAll({ leaving: true });
  const mine = ++seq;
  const first = firstPlace; firstPlace = null;
  const back = returns.take(location.hash, Boolean(e?.oldURL)); // code that dispatches hashchange sends no oldURL
  // The old page stays a moment, so the link just tapped is seen to blink. Before the view runs, so the view's
  // own scrolling finds the new page in place.
  const t = lastTap();
  const wait = back ? 0 : waitLeft(t?.at, t?.kb);
  if (wait) await new Promise((r) => setTimeout(r, wait));
  if (mine !== seq) return;
  if (wait) closeAll({ leaving: true }); // a note tapped on the old page during the wait
  const view = document.getElementById('view');
  const hash = location.hash || '#/';
  let node;
  try {
    for (const [re, fn] of routes) {
      const m = hash.match(re);
      if (m) { node = await fn(m, { back: !!back }); break; }
    }
    if (!node) node = h('p', {}, 'Nothing here. ', h('a', { href: '#/', text: 'Return to the draw.' }));
  } catch (err) {
    console.error(err);
    node = h('div', { class: 'pending' }, h('p', { text: 'This page could not load. If you are offline, the offline copy may be incomplete.' }), h('p', { class: 'small', text: String(err.message || err) }));
  }
  // A route that ends after a newer one was shown: its view took the page's editors (journal drafts) as it was
  // built, so the newest page is built again (and gets them back) in place of showing this one.
  if (mine < filled) { route(); return; }
  filled = mine;
  clear(view).append(node);
  const section = (hash.split('/')[1] || 'draw').split('?')[0];
  const navKey = { art: 'browse', stories: 'browse', culture: 'browse' }[section] || section;
  for (const a of document.querySelectorAll('[data-nav]')) {
    const on = a.dataset.nav === (section === 'p' ? '' : navKey || 'draw');
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  // A passage page keeps its place while the same passage builds again; another passage starts at the top
  // (a link in a note or a sheet can go there from far down the page). Other pages always start at the top.
  const passageNo = hash.match(/^#\/p\/(\d+)/)?.[1] || null;
  if (back || first) { /* bringBack below */ } else if (!passageNo || (shownPassage && passageNo !== shownPassage)) window.scrollTo(0, 0);
  shownPassage = passageNo;
  trackView(hash, routes.map(([re]) => re));
  view.focus({ preventScroll: true });
  if (back) bringBack(back.rec, { root: view, y: back.y }); // scroll, then the tapped link blinks and has focus
  else if (first) bringBack(first.rec, { root: view, y: first.y }); // a reload or a return from another site
  node.afterShow?.(); // a passage link to an item opens it now: the page is in place, so the sheet keeps focus
}

addEventListener('hashchange', route);
// Another tab changed the journal. Installed before the first await: during that wait another tab can switch
// the sync account and replace the journal, and a sync from this tab must not send the old account's journal.
addEventListener('storage', (e) => {
  if (e.key === journalStore.KEY) {
    syncer.reloadJournal(); // memory now belongs to the account signed in now
    rebuildJournal();
  } else if (e.key === REC && accountOf(e.oldValue) !== accountOf(e.newValue)) {
    rebuildJournal(); // signed in or out in another tab: Export, the backup note and the Sync section all change
  }
});
// Back from the back-forward cache: storage events were missed. Read the journal again if another tab removed
// it or changed the account, before any sync sends it.
addEventListener('pageshow', (e) => { if (e.persisted) syncer.catchUp(); });
await Promise.all([getGlossary().then(setGlossary), getRareGlyphs().then(setRareGlyphs)]);
route();

if (passkeysAvailable() || syncer.record()) {
  syncer.check();
  document.addEventListener('visibilitychange', () => syncer.syncNow({ keepalive: document.visibilityState === 'hidden' }));
  addEventListener('online', () => syncer.syncNow());
}
