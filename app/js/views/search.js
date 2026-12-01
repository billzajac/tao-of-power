// Search by idea: static-embedding similarity plus exact-word matches, all in the browser.
import { LABEL } from '../search-labels.js';
import { h, s, fill } from '../ui.js';
import { MODEL, loadModel, searchResults, keywords, knowsAWord } from '../search-core.js';
import { makeIndexLoader, makeDeepLoader } from '../search-load.js';
import { searchDeep, DEEP_MB, DEEP_KEY, DEEP_WORDS } from '../search-deep.js';
import { routeDeep, deepSupported } from '../deep.js';
import { openGlossary } from '../notes.js';
import { openItem } from './passage.js';
import { libraryLinks } from './library.js';
import { track } from '../track.js';
import { makeSearchCounter } from '../search-count.js';

let modelP = null;

const loadIndex = makeIndexLoader();
const { fetchDeep, resetDeep, deepCached, deepFilesUsed } = makeDeepLoader({ loadIndex });
/** The passage-search files this page loaded: app.js fetches them again when the worker first takes control. */
export { deepFilesUsed };
const deepWanted = () => { try { return localStorage.getItem(DEEP_KEY) === 'on'; } catch { return false; } };
const wantDeep = () => { try { localStorage.setItem(DEEP_KEY, 'on'); } catch { /* private mode: this visit only */ } };

function loadSearchModel() {
  modelP ||= Promise.all([
    fetch(`model/${MODEL}.json`).then((r) => { if (!r.ok) throw new Error(`model ${r.status}`); return r.json(); }),
    fetch(`model/${MODEL}.bin`).then((r) => { if (!r.ok) throw new Error(`model ${r.status}`); return r.arrayBuffer(); }),
  ]).then(([meta, buf]) => loadModel(meta, buf)).catch((e) => { modelP = null; throw e; });
  return modelP;
}

const FILTERS = [
  ['all', 'All', null],
  ['passage', 'Passages', ['passage', 'question', 'plate']],
  ['note', 'Notes', ['note']],
  ['story', 'Stories', ['story']],
  ['art', 'Art', ['art']],
  ['culture', 'In our time', ['culture']],
  ['more', 'Echoes & more', ['echo', 'wing', 'glossary']],
];
const SUGGEST = ['letting go of control', 'fear of death', 'knowing when to stop', 'water', 'leading without force', 'a newborn child', 'emptiness', 'Cook Ding'];

async function openResult(d) {
  const k = d.key;
  if (d.type === 'note') await openItem('note', k[1], k[0]);
  else if (d.type === 'story' || d.type === 'art') await openItem(d.type, k);
  else if (d.type === 'echo' || d.type === 'wing') await openItem(d.type, k[1], k[0]);
  else if (d.type === 'glossary') openGlossary(k);
}

const opensSheet = (type) => !['passage', 'question', 'plate', 'culture'].includes(type);

function resultRow(d) {
  const main = [h('span', { class: 'kind', text: LABEL[d.type] || d.type }), h('span', { class: 'r-title', text: d.title }),
    d.snippet && d.type !== 'question' ? h('span', { class: 'r-snip', text: d.snippet }) : null];
  const target = opensSheet(d.type)
    ? h('button', { class: 'r-main', type: 'button', onclick: () => openResult(d) }, main)
    : h('a', { class: 'r-main', href: `#/p/${d.passages[0]}` }, main);
  // A culture item links to its passage, where the item sits with its Wikipedia link.
  const chips = opensSheet(d.type) && d.passages?.length
    ? h('span', { class: 'r-links' }, [...new Set(d.passages)].sort((a, b) => a - b).slice(0, 6).map((n) => h('a', { href: `#/p/${n}`, text: `№ ${n}` })))
    : null;
  return h('li', { class: 'result' }, target, chips);
}

export async function searchView(initial = '') {
  // The filter is kept in the history entry, so Back to Search shows the same results (trail.js finds the link).
  const kept = globalThis.history?.state?.searchFilter;
  let filter = FILTERS.some(([k]) => k === kept) ? kept : 'all';
  let index = null;
  let model = null;
  let timer;
  const input = h('input', {
    type: 'search', id: 'q', enterkeyhint: 'search', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    placeholder: 'An idea, a feeling, a name…', 'aria-label': 'Search by idea or word',
  });
  input.value = initial;
  const status = h('p', { class: 'muted small search-status', role: 'status', 'aria-live': 'polite' });
  const chips = h('div', { class: 'filters', role: 'group', 'aria-label': 'Show' });
  const results = h('ol', { class: 'results' });
  const suggest = h('p', { class: 'suggest' }, 'Try: ', SUGGEST.map((s) => h('button', { class: 'chip', type: 'button', text: s, onclick: () => { input.value = s; search(); } })));
  // Meaning-only results (no query word in them) come after the word matches, in their own list under a heading:
  // a label inside the first list would be read as one more result.
  const ideasLabel = h('h2', { class: 'results-label', text: 'Close in meaning', hidden: true });
  const ideasList = h('ol', { class: 'results', hidden: true });
  // Passage search (chapter search in deep.js). state: 'off' (not asked for, or asked on an earlier visit and no
  // longer cached), 'loading', 'ready', 'failed', 'declined' (Not now, this visit), 'unavailable' (the site turned
  // it off, or the browser cannot run it). The card offers it under a query it can answer. Its message is one live
  // region, kept for the whole page, so a screen reader hears each change; focus moves to it after the tap.
  const { name: deepName, many: deepMany } = DEEP_WORDS;
  let deep = null;
  let deepState = deepSupported() ? 'off' : 'unavailable';
  let again = false; // asked for on an earlier visit, and the browser no longer holds it
  let cardShown = false; // the last run: a query that passage search can answer, without its results
  const chaptersLabel = h('h2', { class: 'results-label chapters', text: `Closest ${deepMany}`, hidden: true });
  const cardMsg = h('p', { class: 'small', role: 'status', 'aria-live': 'polite', tabindex: '-1' });
  const cardProgress = h('span', { class: 'muted small', 'aria-hidden': 'true' });
  const cardButton = h('button', { type: 'button', class: 'btn', onclick: () => { wantDeep(); loadDeep({ focus: true }); } });
  const cardLater = h('button', { type: 'button', class: 'btn quiet', text: 'Not now', onclick: () => { deepState = 'declined'; cardShown = false; drawCard(); input.focus(); } });
  const cardActions = h('p', { class: 'deep-actions' }, cardButton, cardLater);
  const deepCard = h('div', { class: 'deep-card', hidden: true }, cardMsg, cardProgress, cardActions);
  const say = (text) => { if (cardMsg.textContent !== text) cardMsg.textContent = text; };
  const drawCard = () => {
    const show = cardShown && ['off', 'loading', 'failed'].includes(deepState);
    deepCard.hidden = !show;
    if (!show) return;
    cardProgress.hidden = deepState !== 'loading';
    cardActions.hidden = deepState === 'loading';
    if (deepState === 'loading') return;
    if (deepState === 'failed') {
      say(`${deepName} could not load. Showing word matches.`);
      cardButton.textContent = 'Try again';
      return;
    }
    say(again ? `${deepName} needs to download again (about ${DEEP_MB} MB; Wi-Fi is best).`
      : `${deepName} finds the ${deepMany} closest to your question. It downloads once (about ${DEEP_MB} MB; Wi-Fi is best), then works offline.`);
    cardButton.textContent = `Download (${DEEP_MB} MB)`;
  };
  const loadDeep = ({ focus = false } = {}) => {
    if (deepState === 'loading' || deepState === 'ready' || deepState === 'unavailable') return;
    deepState = 'loading';
    say(`Downloading ${deepName.toLowerCase()}…`);
    cardProgress.textContent = '';
    drawCard();
    if (focus) cardMsg.focus();
    fetchDeep({ onBytes: (n, total) => { cardProgress.textContent = ` ${Math.round((100 * n) / total)} %`; } })
      .then((ds) => { deep = ds; deepState = 'ready'; announced = false; setTimeout(run, 0); })
      .catch((e) => {
        deepState = e?.code === 'deep-off' ? 'unavailable' : 'failed';
        drawCard();
        if (deepState === 'failed' && focus) cardButton.focus();
        setTimeout(run, 0);
      });
  };
  let announced = false; // the status said once that passage search is on
  const clearBtn = h('button', {
    type: 'button', class: 'search-clear', 'aria-label': 'Clear the search', hidden: !initial,
    onpointerdown: (e) => e.preventDefault(), // keep the focus (and the phone keyboard) in the box
    onclick: () => { clearTimeout(timer); input.value = ''; search(); input.focus(); },
  }, crossGlyph());
  const form = h('form', { class: 'search-box', role: 'search', onsubmit: (e) => { e.preventDefault(); input.blur(); search(); } }, input, clearBtn);
  // The reader searched: when its results show, scroll the search box to the top of the screen. Only the first
  // run after the search may scroll: a model or index that arrives seconds later does not move the page.
  let reveal = false;

  const setStatus = () => {
    if (!index) status.textContent = 'Loading the index…';
    else if (!model) status.textContent = 'Loading meaning search (about 4 MB, once; then it works offline). Showing word matches for now.';
    else status.textContent = '';
  };
  let runs = 0; // each run takes the next number; a chapter search that comes back to an older one is dropped
  const run = async () => {
    const mine = ++runs;
    if (!input.isConnected || !location.hash.startsWith('#/search')) return; // the user has left Search
    const q = input.value.trim();
    history.replaceState(history.state, '', q ? `#/search?q=${encodeURIComponent(q)}` : '#/search'); // keeps the trail (trail.js)
    suggest.hidden = !!q;
    clearBtn.hidden = !input.value;
    const scroll = reveal;
    reveal = false;
    fill(ideasList);
    ideasList.hidden = ideasLabel.hidden = chaptersLabel.hidden = true;
    cardShown = false;
    drawCard();
    if (!q) { fill(results); setStatus(); return; } // no "2 results" over an empty list
    if (!index) { fill(results); return; }
    const types = FILTERS.find(([k]) => k === filter)[2];
    const routed = !types && routeDeep(q, index, { keywords, knowsAWord }, model);
    let found = null;
    if (routed && deep) {
      const used = deep;
      let broke = false;
      try { found = await searchDeep(model, q, index, used); } catch { broke = true; }
      if (mine !== runs || !input.isConnected) return; // a newer search ran meanwhile: it decides
      if (broke && deep === used) { deep = null; deepState = 'failed'; resetDeep(); } // word search answers; Try again loads it afresh
    }
    if (found) {
      const { rows } = found;
      chaptersLabel.hidden = !rows.length;
      fill(results, ...rows.map(([d]) => resultRow(index.docs[d])));
      if (!rows.length) results.append(h('li', { class: 'muted', text: 'Nothing close. Try other words, or fewer.' }));
      const count = `${rows.length} closest ${deepMany}`;
      // The first time, say why the list changed: these are passages now, not single notes.
      status.textContent = !rows.length ? 'No close matches.' : announced ? `The ${count}.` : `${deepName} is on: the ${count}.`;
      if (rows.length) announced = true;
      if (scroll && rows.length) boxToTop(form);
      return;
    }
    if (routed) {
      cardShown = true;
      if (deepState === 'off' && deepWanted()) {
        // Asked for on an earlier visit: load it when the browser still holds it; else ask again before 37 MB.
        deepCached().then((cached) => { if (cached && deepState === 'off') loadDeep(); else { again = true; drawCard(); } });
      }
      drawCard();
    }
    const shown = searchResults(model, q, index, { filter: types ? (d) => types.includes(index.docs[d].type) : null });
    const ideas = shown.filter(([, , exact]) => exact === false);
    fill(results, ...shown.filter(([, , exact]) => exact !== false).map(([d]) => resultRow(index.docs[d])));
    fill(ideasList, ...ideas.map(([d]) => resultRow(index.docs[d])));
    ideasList.hidden = ideasLabel.hidden = !ideas.length;
    if (scroll && shown.length) boxToTop(form);
    if (!shown.length) results.append(h('li', { class: 'muted', text: 'Nothing close. Try other words, or fewer.' }));
    if (model) status.textContent = shown.length ? `${shown.length} result${shown.length === 1 ? '' : 's'}` : 'No close matches.';
  };
  // Only the reader's actions count a search; the index or the model arriving just runs the results again.
  const counter = makeSearchCounter({ track, onPage: () => input.isConnected && location.hash.startsWith('#/search') });
  const search = () => { reveal = true; run(); counter.count(input.value.trim(), filter); };
  const drawChips = () => fill(chips, ...FILTERS.map(([k, label]) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(filter === k), text: label, onclick: () => { filter = k; history.replaceState({ ...(history.state || {}), searchFilter: k }, '', location.hash); drawChips(); search(); },
  })));
  drawChips();
  input.addEventListener('input', () => {
    clearBtn.hidden = !input.value;
    clearTimeout(timer);
    if (!input.value.trim()) counter.cancel(); // cleared: a pending count stops now, not after the debounce
    timer = setTimeout(search, 160);
  });
  // Enter: close the keyboard first, so the scroll to the results is measured on the screen that stays.
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); input.blur(); search(); } });

  setStatus();
  // setTimeout: when the files are already loaded, these resolve before route() attaches the view.
  loadIndex().then((ix) => { index = ix; setTimeout(() => { setStatus(); run(); }, 0); })
    .catch(() => { status.textContent = 'The search index could not load. If you are offline, open Search once while online.'; });
  loadSearchModel().then((m) => { model = m; setTimeout(() => { setStatus(); run(); }, 0); })
    .catch(() => { if (index) status.textContent = 'Meaning search could not load; showing word matches only.'; });

  // After route() has put the view on the page and focused it.
  setTimeout(() => {
    if (initial || !input.isConnected) return;
    // The update listener distinguishes this initial focus from a reader moving to the field.
    input.setAttribute('data-startup-focus', '');
    input.focus({ preventScroll: true });
    input.removeAttribute('data-startup-focus');
  }, 0);
  return h('section', { class: 'library search' },
    libraryLinks('search'),
    h('h1', { text: 'Search' }),
    h('p', { class: 'muted', text: 'Search by idea, not only by word: “letting go”, “grief”, “a ruler who taxes too much”. It looks through the passages, notes, questions, stories, art, and echoes. Everything runs on this device.' }),
    form,
    chips, status, suggest, deepCard, chaptersLabel, results, ideasLabel, ideasList);
}

/** The clear button's glyph: a thin ×. */
function crossGlyph() {
  return s('svg', { viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': 'true' },
    s('path', { d: 'M6 6l12 12M18 6L6 18', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' }));
}

/**
 * Scroll the search box up to just under the sticky top bar, so the results show under it (on a phone the
 * heading, intro, and keyboard leave no room for them). Only down: a box already at the top, or above it, stays.
 */
function boxToTop(form) {
  // On iPhone an open keyboard can pan the visible part of the page down (visualViewport.offsetTop), as in
  // keepAboveKeyboard() in ui.js.
  const bar = document.querySelector('.bar');
  const top = Math.max(globalThis.visualViewport?.offsetTop ?? 0, bar ? bar.getBoundingClientRect().bottom : 0);
  const y = form.getBoundingClientRect().top - top - 8;
  if (y < 4) return;
  scrollBy({ top: y, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
