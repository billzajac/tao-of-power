// The journal browser: one search box, filters (units, dates, kinds), sort, month groups, and a second group
// "Close in meaning" ranked by the app's static-embedding model. One file, no imports: the core of every text
// app holds it, and apps outside the core (a classic-script app) load a byte copy with import().
// The app passes an adapter (see journalBrowser below); rows stay the app's own markup.
// No innerHTML and no style attributes: text goes in through textContent, looks come from journal-browser.css.

// ---------------------------------------------------------------------------------------------------------------
// The pure part (tested in node): folding, terms, dates, filters, counts, sort, groups, the meaning cut.

/** Lower case, accents removed: the folding of the query and of every searchable text. */
// ς → σ: whole-text and per-character lower-casing then agree (the highlight folds one character at a time).
// Curly apostrophes fold to the straight one: "it's" finds "It’s".
export const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '').normalize('NFC').replace(/ς/gu, 'σ').replace(/[\u2018\u2019\u02BC]/gu, "'");

/** The query's terms: folded, split on spaces, each once. */
export function terms(q) {
  return [...new Set(fold(q).split(/\s+/u).filter(Boolean))];
}

/** True when every term is in the text (a substring, so Han characters, dates, and word parts match). */
export function matchesTerms(text, ts) {
  if (!ts.length) return true;
  const f = fold(text);
  return ts.every((t) => f.includes(t));
}

const ms = (iso) => Date.parse(iso);

/** The start of the local day of d, in ms. */
export const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** YYYY-MM of the local month an ISO time falls in. */
export function monthKey(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** "December 2026" for a month key, in the reader's language. */
export function monthLabel(key, locale = undefined) {
  const [y, m] = key.split('-').map(Number);
  try { return new Date(y, m - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' }); } catch { return key; }
}

/** The range of a date preset, in local days: { from, to } in ms, null for open. */
export function presetRange(name, now = new Date()) {
  const d = (back) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).getTime();
  if (name === '7d') return { from: d(6), to: null };
  if (name === '30d') return { from: d(29), to: null };
  if (name === 'year') return { from: new Date(now.getFullYear(), 0, 1).getTime(), to: null };
  return { from: null, to: null };
}

/** The months that hold items, with counts, newest first. */
export function monthsOf(items) {
  const c = new Map();
  for (const x of items) { const k = monthKey(x.time); c.set(k, (c.get(k) || 0) + 1); }
  return [...c].sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([key, count]) => ({ key, count }));
}

/** The state of a fresh view: no query, no filter, newest first. */
export const emptyState = () => ({ q: '', units: new Set(), tags: new Set(), range: { kind: 'preset', name: 'any' }, sort: 'new' });

function inRange(x, range, now) {
  if (!range || (range.kind === 'preset' && range.name === 'any')) return true;
  if (range.kind === 'month') return monthKey(x.time) === range.key;
  const { from, to } = presetRange(range.name, now);
  const t = ms(x.time);
  return (from == null || t >= from) && (to == null || t < to);
}

/**
 * The items the state lets through: OR inside a facet (any picked unit, any picked kind), AND across facets
 * (query, units, dates, kinds). skip: 'units' leaves the unit facet out (the counts in the unit picker).
 */
export function applyFilters(items, st, now = new Date(), { skip = null } = {}) {
  const ts = terms(st.q || '');
  return items.filter((x) => (skip === 'units' || !st.units.size || x.units.some((u) => st.units.has(u)))
    && (!st.tags.size || x.tags.some((g) => st.tags.has(g)))
    && inRange(x, st.range, now)
    && matchesTerms(x.text, ts));
}

/** How many items each unit holds under every facet but the units: an item counts once per distinct unit. */
export function unitCounts(items, st, now = new Date()) {
  const c = new Map();
  for (const x of applyFilters(items, st, now, { skip: 'units' })) for (const u of new Set(x.units)) c.set(u, (c.get(u) || 0) + 1);
  return c;
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** Sort: 'new' (newest first), 'old', or 'unit' (unitOrder: unit id → position; then newest first). */
export function sortItems(items, sort = 'new', unitOrder = new Map()) {
  const pos = (x) => (x.units.length ? Math.min(...x.units.map((u) => unitOrder.get(u) ?? Infinity)) : Infinity);
  const out = [...items];
  if (sort === 'old') out.sort((a, b) => ms(a.time) - ms(b.time) || byId(a, b));
  else if (sort === 'unit') out.sort((a, b) => pos(a) - pos(b) || ms(b.time) - ms(a.time) || byId(a, b));
  else out.sort((a, b) => ms(b.time) - ms(a.time) || byId(a, b));
  return out;
}

/** Consecutive items of one local month, in the order given. */
export function groupByMonth(items) {
  const out = [];
  for (const x of items) {
    const key = monthKey(x.time);
    if (out.at(-1)?.key !== key) out.push({ key, label: monthLabel(key), items: [] });
    out.at(-1).items.push(x);
  }
  return out;
}

/** Consecutive items of one (first) unit, in the order given. */
export function groupByUnit(items, unitLabel) {
  const out = [];
  for (const x of items) {
    const key = x.units.length ? String(x.units[0]) : '';
    if (out.at(-1)?.key !== key) out.push({ key, label: key ? unitLabel(x.units[0]) : '', items: [] });
    out.at(-1).items.push(x);
  }
  return out;
}

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/**
 * The meaning group: items whose vector is close to the query's. A relative cut, tuned on short personal
 * writing with the apps' static model (tests/core/journal-browser.test.js): idea queries top out near 0.15,
 * unrelated text stays under 0.07. score ≥ min and ≥ rel × the best; at most max. Null vectors are skipped.
 */
export function rankMeaning(qVec, items, vecOf, { min = 0.10, rel = 0.6, max = 12 } = {}) {
  if (!qVec) return [];
  const scored = [];
  for (const item of items) {
    const v = vecOf(item);
    if (v) scored.push({ item, score: dot(qVec, v) });
  }
  scored.sort((a, b) => b.score - a.score || byId(a.item, b.item));
  const top = scored[0]?.score ?? 0;
  return scored.filter((r) => r.score >= min && r.score >= rel * top).slice(0, max);
}

/** Items whose id was not in the last update and that the view does not show now (null prev: the first draw). */
export function hiddenNew(prevIds, items, shownIds) {
  if (!prevIds) return [];
  return items.filter((x) => !prevIds.has(x.id) && !shownIds.has(x.id));
}

// ---------------------------------------------------------------------------------------------------------------
// The component.

const PAGE = 30;
const KEEP_MS = 30 * 60 * 1000; // a saved view older than this starts fresh

/** This journal visit's id, from the history entry (Back returns to the entry, so to the id). A new visit gets a new
 * id, added to the entry's state beside the fields other code keeps there; the URL does not change. Null: none.
 * Call it when the journal route starts, before any await, and pass it as `visit`: after an await the reader may
 * be on another page, and the id would go on that page's entry. */
export function journalVisit() {
  const h = globalThis.history;
  if (!h) return { had: null, id: null };
  try {
    const s = h.state;
    if (s && typeof s.jbVisit === 'string') return { had: s.jbVisit, id: s.jbVisit };
    const id = Math.random().toString(36).slice(2, 10);
    h.replaceState({ ...(s && typeof s === 'object' ? s : {}), jbVisit: id }, '');
    return { had: null, id };
  } catch { return { had: null, id: null }; }
}
const memory = new Map(); // app, and app#visit → { st, panel, pages, at, key, seen, pending, meaningOk }: the view a Back returns to (never storage: the query is typed text)
const visits = new Map(); // app → visit ids with a saved view, oldest first (at most VISITS)
const VISITS = 8;
const owner = new Map(); // app → the newest browser of that app: only it writes the memory (an older one, off the page, may still get a blur or a late result)
let uid = 0;

const SVG = 'http://www.w3.org/2000/svg';
function icon(paths) {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', 'jb-icon');
  for (const d of paths) {
    const p = document.createElementNS(SVG, 'path');
    p.setAttribute('d', d);
    s.append(p);
  }
  return s;
}
const ICON = {
  search: ['M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Z', 'M15.5 15.5 20 20'],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  filter: ['M4 7h10', 'M18 7h2', 'M4 17h4', 'M12 17h8', 'M16 5v4', 'M10 15v4'],
};

/** A node: attributes (on* are listeners), then children (strings become text; null and false are skipped). */
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'text') n.textContent = v;
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
  return n;
}
// Every control of the browser carries data-jb: an app's "the reader is typing" guard leaves them out.
const ctl = (tag, attrs, ...kids) => el(tag, { 'data-jb': '', ...attrs }, ...kids);
const pressed = (b, on) => b.setAttribute('aria-pressed', String(!!on));

const copyState = (s) => ({ ...s, units: new Set(s.units), tags: new Set(s.tags), range: { ...s.range } });
const isActive = (s) => !!(s.q.trim() || s.units.size || s.tags.size || !(s.range.kind === 'preset' && s.range.name === 'any') || s.sort !== 'new');
const PRESETS = [['any', 'Any time'], ['7d', 'Past 7 days'], ['30d', 'Past 30 days'], ['year', 'This year']];

/**
 * The journal browser.
 * @param {object} o
 * @param {string} o.app  key of the remembered view
 * @param {{one:string, many:string}} o.noun  "entry"/"entries"
 * @param {object} [o.units]  { one, many, layout: 'grid'|'groups', sortable, list: [{ id, short, label, group }],
 *   render?: (u) => Node }  render: the button's content (a figure, say) in place of `short`. In 'groups', only units
 *   with entries show, with a button to show them all.
 * @param {{id:string,label:string}[]} [o.kinds]
 * @param {object} [o.meaning]  { load: () => Promise<{ embed(text), knows(q) }>, cached: () => Promise<boolean>, size }
 * @param {(li:Element)=>boolean} [o.busy]  the row holds typed text or a confirm box: it is never rebuilt or removed
 * @param {()=>Node} [o.empty]  shown when the journal holds nothing
 * @param {(s:{active:boolean, shown:number, total:number})=>void} [o.onState]
 * @param {(name:string, detail:string)=>void} [o.onEvent]  'search' (words|meaning), 'filter' (unit|date|kind|sort)
 * @param {boolean} [o.restore]  bring back the view this app left (Back to the journal page)
 * @param {{had:string|null, id:string|null}} [o.visit]  from journalVisit(), read when the route started
 * @returns {{ el: HTMLElement, update(items:object[], o:{ renderItem:(item:object)=>Node, key?:string }): void, reset(): void, state(): object }}
 */
export function journalBrowser(o) {
  const { app, noun, units = null, kinds = [], meaning = null, busy = () => false, empty = null, onState = () => {}, onEvent = () => {} } = o;
  const id = `jb${++uid}`;
  // Back to a visit brings that visit's view. An entry with no id (another script replaced its state) gets the
  // app's latest view.
  const visit = o.visit || journalVisit();
  const latest = memory.get(app);
  const saved = visit.had ? memory.get(`${app}#${visit.had}`) : latest;
  const fresh = !(o.restore && saved && Date.now() - saved.at < KEEP_MS);
  let st = fresh ? emptyState() : copyState(saved.st);
  let panelOpen = fresh ? false : saved.panel;
  let pages = fresh ? 1 : saved.pages;
  let key = fresh ? undefined : saved.key; // undefined: no update yet
  let meaningOk = !!(saved?.meaningOk || latest?.meaningOk); // the reader said yes to the download once (this visit)
  let items = [];
  // The ids of the last update (null: none yet, so the first update sets the baseline and reports nothing as new).
  // A restored view starts from the ids it saw before: an entry saved on another page then shows as new.
  let seen = fresh ? null : new Set(saved.seen || []);
  let prevIds = null;
  let pendingNew = new Set(fresh ? [] : saved.pending || []);
  let renderItem = () => el('li');
  const rows = new Map(); // id → li (li.dataset.jbRev: the revision the row shows)
  const lastItem = new Map(); // id → item, for rows kept while busy
  const sent = new Set(); // analytics: each search mode once per view
  const unitOrder = new Map((units?.list || []).map((u, i) => [u.id, i]));
  const unitById = new Map((units?.list || []).map((u) => [u.id, u]));
  const kindById = new Map(kinds.map((k) => [k.id, k]));
  const plural = (n) => `${n} ${n === 1 ? noun.one : noun.many}`;

  const me = {};
  owner.set(app, me);
  const remember = () => {
    if (owner.get(app) !== me) return;
    const rec = { st: copyState(st), panel: panelOpen, pages, at: Date.now(), key, seen: seen ? [...seen] : null, pending: [...pendingNew], meaningOk };
    memory.set(app, rec);
    if (!visit.id) return;
    memory.set(`${app}#${visit.id}`, rec);
    const ids = (visits.get(app) || []).filter((v) => v !== visit.id).concat(visit.id);
    for (const old of ids.splice(0, Math.max(0, ids.length - VISITS))) memory.delete(`${app}#${old}`);
    visits.set(app, ids);
  };

  // --- the toolbar
  const input = ctl('input', {
    type: 'search', id: `${id}-q`, class: 'jb-input', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', enterkeyhint: 'search', spellcheck: 'false',
    'aria-label': `Search your ${noun.many}`, placeholder: `Search your ${noun.many}`,
  });
  input.value = st.q;
  const clearQ = ctl('button', { type: 'button', class: 'jb-clear', 'aria-label': 'Clear the search', hidden: !st.q,
    onclick: () => { input.value = ''; setQuery(''); input.focus(); } }, icon(ICON.close));
  let typing = 0;
  input.addEventListener('input', () => {
    clearQ.hidden = !input.value;
    clearTimeout(typing);
    typing = setTimeout(() => setQuery(input.value), 150);
  });
  // Leaving the box (a tap on a row link) saves the query now, so Back finds the words as typed.
  input.addEventListener('blur', () => { clearTimeout(typing); if (input.value !== st.q) setQuery(input.value); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && input.value) { e.preventDefault(); input.value = ''; clearQ.hidden = true; setQuery(''); }
    // Enter: search now and put the phone's keyboard away, so the results are in view.
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(typing); setQuery(input.value); input.blur(); }
  });
  const badge = el('span', { class: 'jb-badge', hidden: true });
  const filtersBtn = ctl('button', { type: 'button', class: 'jb-filters', 'aria-expanded': 'false', 'aria-controls': `${id}-panel`,
    onclick: () => { panelOpen = !panelOpen; remember(); drawPanelOpen(); if (panelOpen) panel.querySelector('button:not(:disabled)')?.focus(); } },
  icon(ICON.filter), el('span', { text: 'Filters' }), badge);
  // New writing this view leaves out: said in the bar, which stays in view.
  const newLine = el('p', { class: 'jb-new', role: 'status', hidden: true });
  const bar = el('div', { class: 'jb-bar' },
    el('div', { class: 'jb-barrow' }, el('div', { class: 'jb-search' }, icon(ICON.search), input, clearQ), filtersBtn),
    newLine);

  // --- the panel
  const sortBtns = new Map();
  const sortRow = el('div', { class: 'jb-seg', role: 'group', 'aria-label': 'Sort' },
    [['new', 'Newest'], ['old', 'Oldest'], ...(units?.sortable ? [['unit', `By ${units.one}`]] : [])].map(([k, label]) => {
      const b = ctl('button', { type: 'button', class: 'jb-seg-btn', text: label, onclick: () => { st.sort = k; pages = 1; onEvent('filter', 'sort'); changed(); } });
      sortBtns.set(k, b);
      return b;
    }));
  const unitBtns = new Map();
  let unitWrap = null;
  // 'groups' (a long list of named units): only the units with entries show, until the reader asks for all.
  let allUnits = false;
  const allUnitsBtn = ctl('button', { type: 'button', class: 'jb-link jb-all', onclick: () => { allUnits = !allUnits; drawControls(new Date(), lastCount.shown); } });
  if (units) {
    const mk = (u) => {
      const b = ctl('button', { type: 'button', class: 'jb-unit', 'data-heat': '0', tabindex: '-1',
        onclick: () => { st.units.has(u.id) ? st.units.delete(u.id) : st.units.add(u.id); pages = 1; onEvent('filter', 'unit'); changed(); } },
        units.render ? units.render(u) : u.short);
      unitBtns.set(u.id, b);
      return b;
    };
    if (units.layout === 'groups') {
      const groups = [];
      for (const u of units.list) {
        if (groups.at(-1)?.name !== (u.group || '')) groups.push({ name: u.group || '', list: [] });
        groups.at(-1).list.push(u);
      }
      unitWrap = el('div', { class: 'jb-unit-groups', role: 'group', 'aria-label': `Pick ${units.many}` },
        groups.map((g) => el('div', { class: 'jb-unit-group' }, g.name ? el('p', { class: 'jb-sub', text: g.name }) : null, el('div', { class: 'jb-chipset' }, g.list.map(mk)))),
        allUnitsBtn);
    } else {
      unitWrap = el('div', { class: 'jb-grid', role: 'group', 'aria-label': `Pick ${units.many}` }, units.list.map(mk));
    }
    unitWrap.addEventListener('keydown', (e) => roving(e, [...unitBtns.values()]));
  }
  const presetBtns = new Map(PRESETS.map(([k, label]) => [k, ctl('button', { type: 'button', class: 'jb-chip', text: label,
    onclick: () => { st.range = { kind: 'preset', name: k }; pages = 1; onEvent('filter', 'date'); changed(); } })]));
  const monthStrip = el('div', { class: 'jb-months', role: 'group', 'aria-label': 'Months' });
  const monthBtns = new Map(); // month key → button
  const kindBtns = new Map(kinds.map((k) => [k.id, ctl('button', { type: 'button', class: 'jb-chip', text: k.label,
    onclick: () => { st.tags.has(k.id) ? st.tags.delete(k.id) : st.tags.add(k.id); pages = 1; onEvent('filter', 'kind'); changed(); } })]));
  const doneBtn = ctl('button', { type: 'button', class: 'jb-done', onclick: () => { panelOpen = false; remember(); drawPanelOpen(); filtersBtn.focus(); } });
  const section = (title, ...kids) => el('section', { class: 'jb-sec' }, el('h3', { class: 'jb-sub', text: title }), ...kids);
  const panel = el('div', { class: 'jb-panel', id: `${id}-panel`, hidden: true },
    section('Sort', sortRow),
    units ? section(units.many[0].toUpperCase() + units.many.slice(1), unitWrap) : null,
    section('When', el('div', { class: 'jb-chipset' }, [...presetBtns.values()]), monthStrip),
    kinds.length ? section('Kind', el('div', { class: 'jb-chipset' }, [...kindBtns.values()])) : null,
    doneBtn);

  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); panelOpen = false; remember(); drawPanelOpen(); filtersBtn.focus(); } });

  // --- above the results
  const chips = el('div', { class: 'jb-active', hidden: true });
  const count = el('p', { class: 'jb-count' });
  const spoken = el('p', { class: 'jb-sr', 'aria-live': 'polite', 'aria-atomic': 'true' }); // the count, said once typing settles
  const results = el('div', { class: 'jb-results' });
  const meaningWrap = el('div', { class: 'jb-meaning', hidden: true });
  const meaningHead = el('h2', { class: 'jb-group', text: 'Close in meaning' });
  const meaningList = el('ol', { class: 'jb-list' });
  meaningWrap.append(meaningHead, meaningList);
  const status = el('p', { class: 'jb-status', role: 'status', hidden: true });
  const askBtn = ctl('button', { type: 'button', class: 'jb-ask', hidden: true, text: `Also search by meaning${meaning?.size ? ` (${meaning.size}, once)` : ''}`,
    onclick: () => { meaningOk = true; remember(); askBtn.hidden = true; startModel(); } });
  const none = el('div', { class: 'jb-none', hidden: true });
  const more = ctl('button', { type: 'button', class: 'jb-more', hidden: true, onclick: () => { pages++; remember(); draw(); } });
  const emptyBox = el('div', { class: 'jb-empty', hidden: true });
  const tools = el('div', { class: 'jb-tools' }, panel, chips, count, spoken);
  // The bar is a child of the whole browser, so it stays in view (sticky) while the reader scrolls the entries.
  const root = el('section', { class: 'jb', 'aria-label': `Your ${noun.many}` }, bar, tools, none, results, more, status, askBtn, meaningWrap, emptyBox);
  // An edit or a confirm box that closes may leave a row showing an older revision (it changed meanwhile): draw again.
  root.addEventListener('click', () => setTimeout(() => { if (stale()) draw(); }));

  // --- the model (meaning)
  let model = null; // null | 'loading' | 'failed' | { embed, knows }
  const vecs = new Map(); // meaningText → vector (null when the model knows no word of it)
  let gen = 0;
  function startModel() {
    if (!meaning || model) return;
    model = 'loading';
    drawMeaning();
    meaning.load().then((m) => { model = m; drawMeaning(); }, () => { model = 'failed'; drawMeaning(); });
  }
  /** Hide the meaning group, and drop its rows, except rows that hold typed text or a confirm box. */
  function hideMeaning() {
    for (const li of [...meaningList.children]) if (!busy(li)) li.remove(); else li.classList.add('jb-kept');
    meaningWrap.hidden = !meaningList.children.length;
  }
  let meaningQ = ''; // the query the meaning group now shows
  async function drawMeaning(shownIds = new Set(currentWordIds)) {
    const my = ++gen;
    const q = st.q.trim();
    askBtn.hidden = true;
    if (q !== meaningQ) { hideMeaning(); meaningQ = ''; } // the group of an older query goes at once
    status.hidden = true;
    if (meaningCount) { meaningCount = 0; drawCount(lastCount.shown, lastCount.total, lastCount.active); }
    if (!meaning || !q) { hideMeaning(); return; }
    if (model === null) {
      const cached = meaningOk || await meaning.cached().catch(() => false);
      if (my !== gen) return;
      if (cached) startModel(); else askBtn.hidden = false;
      hideMeaning();
      return;
    }
    if (model === 'loading') { status.textContent = 'Loading meaning search…'; status.hidden = false; hideMeaning(); return; }
    // A failed load stays failed for this visit (no new 4 MB fetch at each keystroke while offline).
    if (model === 'failed') { status.textContent = 'Meaning search could not load. Words search still works.'; status.hidden = false; hideMeaning(); return; }
    if (!model.knows(q)) { hideMeaning(); return; }
    const pool = applyFilters(items, { ...st, q: '' }).filter((x) => !shownIds.has(x.id));
    for (let i = 0; i < pool.length; i += 50) { // embed in batches that let the reader type
      for (const x of pool.slice(i, i + 50)) if (!vecs.has(x.meaningText)) vecs.set(x.meaningText, x.meaningText ? model.embed(x.meaningText) : null);
      if (i + 50 < pool.length) { await new Promise((r) => setTimeout(r)); if (my !== gen) return; }
    }
    const qv = model.embed(q);
    const ranked = rankMeaning(qv, pool, (x) => vecs.get(x.meaningText));
    if (my !== gen) return;
    if (ranked.length && !sent.has('meaning')) { sent.add('meaning'); onEvent('search', 'meaning'); }
    // A busy row of this group stays in it, in place, even when the ranking leaves it out.
    const list = ranked.map((r) => r.item);
    [...meaningList.children].forEach((li, i) => {
      if (!busy(li) || list.some((x) => x.id === li.dataset.jbId)) return;
      const x = items.find((y) => y.id === li.dataset.jbId) || lastItem.get(li.dataset.jbId);
      if (x) list.splice(Math.min(i, list.length), 0, x);
    });
    placeRows(meaningList, list);
    for (const li of meaningList.children) li.classList.toggle('jb-kept', !ranked.some((r) => r.item.id === li.dataset.jbId));
    meaningWrap.hidden = !meaningList.children.length;
    meaningQ = q;
    meaningCount = ranked.length;
    drawCount(lastCount.shown, lastCount.total, lastCount.active);
    highlight();
    if (!currentWordIds.length && ranked.length) none.hidden = true;
  }

  // --- rows
  const revOf = (x) => String(x.rev ?? '');
  function rowFor(x) {
    let li = rows.get(x.id);
    // A row is built again when its item changed, unless it is busy: then it keeps its node (and the revision it
    // shows) until the edit or confirm box closes (see stale()). After a change of account cleared the cache, a
    // busy row is found on the page, in either group.
    if (!li || (li.dataset.jbRev !== revOf(x) && !busy(li))) {
      const kept = li ? null : busyRows().find((n) => n.dataset.jbId === x.id);
      if (kept) li = kept; else {
        let n = renderItem(x);
        if (!(n instanceof Element) || n.tagName !== 'LI') n = el('li', {}, n);
        li = n;
        li.dataset.jbRev = revOf(x);
      }
      rows.set(x.id, li);
    }
    li.dataset.jbId = x.id;
    lastItem.set(x.id, x);
    return li;
  }
  /** True when a row on the page shows an older revision than its item and is no longer busy. */
  function stale() {
    const byId = new Map(items.map((x) => [x.id, x]));
    return [...root.querySelectorAll('li[data-jb-id]')].some((li) => {
      const x = byId.get(li.dataset.jbId);
      // An older revision, an item gone, or a row kept only while it was busy: draw again once it is not busy.
      return (!x || li.dataset.jbRev !== revOf(x) || li.classList.contains('jb-kept')) && !busy(li);
    });
  }
  /** The rows on the page (results and the meaning group) that hold typed text or a confirm box. */
  const busyRows = () => [...root.querySelectorAll('li[data-jb-id]')].filter((n) => busy(n));
  /** Put the rows of these items in ol, moving only nodes that are out of place (a focused field keeps focus). */
  function placeRows(ol, list) {
    const want = list.map(rowFor);
    // Rows not wanted go first (a busy one stays), so a row that stays is not moved: moving a node blurs its
    // text box, and on a phone that closes the keyboard.
    const keep = new Set(want);
    for (const li of [...ol.children]) if (!keep.has(li) && !busy(li)) li.remove();
    want.forEach((li, i) => { if (ol.children[i] !== li) ol.insertBefore(li, ol.children[i] || null); });
  }

  // --- drawing
  let currentWordIds = [];
  const groupNodes = new Map(); // group key → { wrap, list }
  function draw() {
    const total = items.length;
    root.classList.toggle('jb-is-empty', !total);
    emptyBox.hidden = !!total;
    tools.hidden = !total;
    bar.hidden = !total;
    if (!total) {
      if (empty && !emptyBox.firstChild) emptyBox.append(empty());
      // The journal went empty (a removal in another tab): rows that hold typed text or a confirm box stay.
      const keep = busyRows();
      for (const li of keep) li.classList.add('jb-kept');
      for (const li of root.querySelectorAll('li[data-jb-id]')) if (!keep.includes(li)) li.remove();
      for (const n of [...results.children]) if (!n.querySelector('li')) n.remove();
      for (const [k, g] of [...groupNodes]) if (!g.wrap.isConnected) groupNodes.delete(k);
      meaningWrap.hidden = !meaningList.children.length; meaningCount = 0;
      more.hidden = true; none.hidden = true; askBtn.hidden = true; status.hidden = true;
      globalThis.CSS?.highlights?.delete('jb-hit');
      onState({ active: false, shown: 0, total: 0 });
      return;
    }
    const now = new Date();
    const word = sortItems(applyFilters(items, st, now), st.sort, unitOrder);
    const limit = pages * PAGE;
    let page = word.slice(0, limit);
    // Rows that hold typed text or a confirm box stay, in their place, even when the view leaves them out. (The
    // meaning group keeps its own busy rows: see drawMeaning.)
    const pageIds = new Set(page.map((x) => x.id));
    const keptBusy = [];
    for (const li of results.querySelectorAll('li[data-jb-id]')) li.classList.remove('jb-kept');
    for (const li of busyRows().filter((n) => results.contains(n))) {
      const xid = li.dataset.jbId;
      if (!pageIds.has(xid) && !keptBusy.some((x) => x?.id === xid)) keptBusy.push(items.find((x) => x.id === xid) || lastItem.get(xid));
    }
    if (keptBusy.length) page = sortItems([...page, ...keptBusy.filter(Boolean)], st.sort, unitOrder);
    currentWordIds = page.map((x) => x.id);
    const groups = st.sort === 'unit' && units ? groupByUnit(page, (u) => unitById.get(u)?.label ?? String(u)) : groupByMonth(page);
    const seen = new Set();
    groups.forEach((g, i) => {
      let node = groupNodes.get(g.key);
      if (!node) {
        node = { wrap: el('div', { class: 'jb-sect' }), head: el('h2', { class: 'jb-group' }), list: el('ol', { class: 'jb-list' }) };
        node.wrap.append(node.head, node.list);
        groupNodes.set(g.key, node);
      }
      node.head.textContent = g.label;
      node.head.hidden = !g.label;
      placeRows(node.list, g.items);
      if (results.children[i] !== node.wrap) results.insertBefore(node.wrap, results.children[i] || null);
      seen.add(g.key);
    });
    while (results.children.length > groups.length) results.lastElementChild.remove();
    for (const k of [...groupNodes.keys()]) if (!seen.has(k)) groupNodes.delete(k);
    for (const li of results.querySelectorAll('li[data-jb-id]')) if (keptBusy.some((x) => x?.id === li.dataset.jbId)) li.classList.add('jb-kept');

    more.hidden = word.length <= limit;
    more.textContent = `Show more (${word.length - limit} more)`;
    const active = isActive(st);
    fill(none, !word.length ? [
      el('p', { text: st.q.trim() ? `No ${noun.many} contain “${st.q.trim()}”${st.units.size || st.tags.size || st.range.name !== 'any' ? ' with these filters' : ''}.` : `No ${noun.many} match these filters.` }),
      // Filters on: clear them (the search stays); only a search: clear the search.
      isActive({ ...st, q: '' }) ? ctl('button', { type: 'button', class: 'jb-chip', text: 'Clear filters', onclick: () => { clearAll(); input.focus(); } })
        : st.q.trim() ? ctl('button', { type: 'button', class: 'jb-chip', text: 'Clear the search', onclick: () => { input.value = ''; clearQ.hidden = true; setQuery(''); input.focus(); } }) : null,
    ] : []);
    none.hidden = !!word.length || keptBusy.length > 0;
    // New writing that this view leaves out: say so, with a way to see it.
    const shown = new Set(currentWordIds);
    pendingNew = new Set([...pendingNew, ...hiddenNew(prevIds, items, shown).map((x) => x.id)].filter((x) => !shown.has(x) && items.some((y) => y.id === x)));
    prevIds = null;
    fill(newLine, pendingNew.size ? [
      el('span', { text: `${plural(pendingNew.size).replace(/^1 /, '1 new ').replace(/^(\d+) /, (m, n) => (n === '1' ? m : `${n} new `))} ${pendingNew.size === 1 ? 'is' : 'are'} outside this view. ` }),
      ctl('button', { type: 'button', class: 'jb-link', text: pendingNew.size === 1 ? 'Show it' : 'Show them', onclick: showNew }),
    ] : []);
    newLine.hidden = !pendingNew.size;
    drawControls(now, word.length);
    drawCount(word.length, total, active);
    if (st.q.trim() && !sent.has('words')) { sent.add('words'); onEvent('search', 'words'); }
    drawMeaning(new Set([...word.map((x) => x.id), ...shown])); // every word match stays out of the meaning group
    highlight();
    onState({ active, shown: word.length, total });
  }
  let countTimer = 0;
  let meaningCount = 0; // rows in the meaning group now
  let lastCount = { shown: 0, total: 0, active: false };
  function drawCount(shown, total, active) {
    clearTimeout(countTimer);
    lastCount = { shown, total, active };
    const close = st.q.trim() && !meaningWrap.hidden && meaningCount ? ` · ${meaningCount} close in meaning` : '';
    const text = active ? `${shown} of ${plural(total)}${close}` : '';
    count.textContent = text;
    count.hidden = !active;
    const say = () => { spoken.textContent = text; };
    if (document.activeElement === input) countTimer = setTimeout(say, 400); else say();
  }
  function drawControls(now, shown) {
    for (const [k, b] of sortBtns) pressed(b, st.sort === k);
    if (units) {
      const counts = unitCounts(items, st, now);
      const max = Math.max(1, ...counts.values());
      let first = null;
      for (const [uid2, b] of unitBtns) {
        const c = counts.get(uid2) || 0;
        const on = st.units.has(uid2);
        const u = unitById.get(uid2);
        pressed(b, on);
        b.disabled = !c && !on;
        b.dataset.heat = String(c ? Math.min(4, Math.max(1, Math.ceil((4 * c) / max))) : 0);
        b.setAttribute('aria-label', `${u.label}: ${c ? plural(c) : `no ${noun.many}`}`);
        b.title = `${u.label} · ${c ? plural(c) : `no ${noun.many}`}`;
        b.hidden = units.layout === 'groups' && !allUnits && b.disabled;
        if (!first && !b.disabled && (on || !st.units.size)) first = b;
      }
      if (units.layout === 'groups') {
        for (const g of unitWrap.querySelectorAll('.jb-unit-group')) g.hidden = [...g.querySelectorAll('.jb-unit')].every((b) => b.hidden);
        const none = [...unitBtns.values()].filter((b) => b.disabled).length;
        allUnitsBtn.textContent = allUnits ? `Show only ${units.many} with ${noun.many}` : `Show all ${unitBtns.size} ${units.many}`;
        allUnitsBtn.hidden = !none;
      }
      const focused = [...unitBtns.values()].find((b) => b === document.activeElement && !b.disabled) || [...unitBtns.values()].find((b) => b.tabIndex === 0 && !b.disabled);
      for (const b of unitBtns.values()) b.tabIndex = -1;
      (focused || first || [...unitBtns.values()].find((b) => !b.disabled))?.setAttribute('tabindex', '0');
    }
    for (const [k, b] of presetBtns) pressed(b, st.range.kind === 'preset' && st.range.name === k);
    const months = monthsOf(applyFilters(items, { ...st, range: { kind: 'preset', name: 'any' } }, now));
    // Month buttons are made once per month and updated in place, so a focused one keeps focus.
    const mKey = months.map((m) => `${m.key}:${m.count}`).join(',');
    if (monthStrip.dataset.k !== mKey) {
      monthStrip.dataset.k = mKey;
      fill(monthStrip, months.map((m) => {
        let b = monthBtns.get(m.key);
        if (!b) {
          b = ctl('button', { type: 'button', class: 'jb-chip jb-month', onclick: () => { st.range = st.range.kind === 'month' && st.range.key === m.key ? { kind: 'preset', name: 'any' } : { kind: 'month', key: m.key }; pages = 1; onEvent('filter', 'date'); changed(); } },
            el('span', { text: monthLabel(m.key) }), el('span', { class: 'jb-n' }));
          monthBtns.set(m.key, b);
        }
        b.querySelector('.jb-n').textContent = String(m.count);
        return b;
      }));
    }
    for (const [k, b] of monthBtns) pressed(b, st.range.kind === 'month' && st.range.key === k);
    for (const [k, b] of kindBtns) pressed(b, st.tags.has(k));
    doneBtn.textContent = `Show ${plural(shown)}`;
    // The chips of what is on: each removes itself.
    const list = [];
    const chip = (label, aria, off) => ctl('button', { type: 'button', class: 'jb-chip jb-on', 'aria-label': aria, onclick: () => { off(); pages = 1; changed(); filtersBtn.focus(); } },
      el('span', { text: label }), icon(ICON.close));
    for (const u of st.units) { const x = unitById.get(u); list.push(chip(x?.short ?? String(u), `Remove filter: ${x?.label ?? u}`, () => st.units.delete(u))); }
    if (st.range.kind === 'month') list.push(chip(monthLabel(st.range.key), `Remove filter: ${monthLabel(st.range.key)}`, () => { st.range = { kind: 'preset', name: 'any' }; }));
    else if (st.range.name !== 'any') { const label = PRESETS.find(([k]) => k === st.range.name)[1]; list.push(chip(label, `Remove filter: ${label}`, () => { st.range = { kind: 'preset', name: 'any' }; })); }
    for (const g of st.tags) { const label = kindById.get(g)?.label ?? g; list.push(chip(label, `Remove filter: ${label}`, () => st.tags.delete(g))); }
    if (st.sort !== 'new') { const label = st.sort === 'old' ? 'Oldest first' : `By ${units?.one ?? 'unit'}`; list.push(chip(label, `Sort newest first again (now: ${label})`, () => { st.sort = 'new'; })); }
    const filterCount = list.length;
    if (list.length > 1 || (list.length && st.q.trim())) list.push(ctl('button', { type: 'button', class: 'jb-link', text: 'Clear filters', onclick: () => { clearAll(); filtersBtn.focus(); } }));
    fill(chips, list);
    chips.hidden = !list.length;
    badge.textContent = filterCount ? String(filterCount) : '';
    badge.hidden = !filterCount;
    filtersBtn.setAttribute('aria-label', filterCount ? `Filters, ${filterCount} on` : 'Filters');
    drawPanelOpen();
  }
  function drawPanelOpen() {
    panel.hidden = !panelOpen;
    filtersBtn.setAttribute('aria-expanded', String(panelOpen));
    filtersBtn.classList.toggle('jb-open', panelOpen);
  }
  function fill(n, kids) { n.replaceChildren(...kids.filter((k) => k != null && k !== false)); }

  // --- highlight (CSS Custom Highlight API; nothing changes in the DOM)
  function highlight() {
    const H = globalThis.CSS?.highlights;
    if (!H || typeof Highlight !== 'function') return;
    const ts = terms(st.q).filter((t) => t.length > 0);
    const ranges = [];
    if (ts.length) {
      for (const box of root.querySelectorAll('[data-jb-text]')) {
        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        for (let t = walk.nextNode(); t; t = walk.nextNode()) {
          // The folded text and, for each folded code unit, the original offset it came from.
          const src = t.data;
          let f = ''; const at = [];
          for (let i = 0; i < src.length;) {
            const cp = src.codePointAt(i); const ch = String.fromCodePoint(cp); const w = ch.length;
            const g = fold(ch);
            for (let k = 0; k < g.length; k++) at.push(i);
            f += g; i += w;
          }
          at.push(src.length);
          for (const term of ts) {
            for (let p = f.indexOf(term); p !== -1; p = f.indexOf(term, p + term.length)) {
              const r = new Range();
              const endAt = p + term.length;
              const end = endAt < at.length - 1 ? at[endAt] : src.length;
              r.setStart(t, at[p]); r.setEnd(t, Math.max(end, at[p] + 1));
              ranges.push(r);
            }
          }
        }
      }
    }
    if (ranges.length) H.set('jb-hit', new Highlight(...ranges)); else H.delete('jb-hit');
  }

  // --- state changes
  function setQuery(q) { if (q === st.q) return; st.q = q; pages = 1; changed(); }
  function changed() { remember(); draw(); }
  function clearAll() { const q = st.q; st = emptyState(); st.q = q; pages = 1; changed(); }
  function showNew() {
    const ids = [...pendingNew];
    st = emptyState(); input.value = ''; clearQ.hidden = true; pendingNew = new Set();
    // Enough pages to reach the new entry (an older entry synced from another device can sit far down).
    const order = sortItems(items, 'new');
    const at = Math.max(0, ...ids.map((id) => order.findIndex((x) => x.id === id)));
    pages = Math.max(1, Math.ceil((at + 1) / PAGE));
    changed();
    const li = results.querySelector(`li[data-jb-id="${CSS.escape(ids[0])}"]`);
    li?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (li) { if (!li.hasAttribute('tabindex')) li.setAttribute('tabindex', '-1'); li.focus({ preventScroll: true }); } else input.focus();
  }

  /** Arrow keys inside the unit picker: one Tab stop, arrows move (Up/Down by a row of the grid). */
  function roving(e, list) {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const i = list.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    // Columns of the grid as laid out (disabled cells take places too); a step skips disabled cells onward.
    const cols = Math.max(1, list.filter((b) => b.offsetTop === list[0].offsetTop).length);
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols, Home: 1, End: -1 }[e.key];
    let j = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : i + step;
    const dir = Math.sign(step) || 1;
    while (j >= 0 && j < list.length && (list[j].disabled || list[j].hidden)) j += dir;
    if (j < 0 || j >= list.length) return;
    const next = list[j];
    for (const b of list) b.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  }

  return {
    el: root,
    /** New items (after a save, a sync, or a change in another tab); renderItem builds a row with the editor of now. */
    update(next, { renderItem: r, key: k = '' } = {}) {
      gen++; // a meaning search still running belongs to the items before: its result is dropped
      if (r) renderItem = r;
      if (key !== undefined && k !== key) { st = emptyState(); input.value = ''; clearQ.hidden = true; pages = 1; pendingNew = new Set(); seen = null; rows.clear(); }
      prevIds = seen;
      key = k;
      items = next;
      seen = new Set(next.map((x) => x.id));
      remember();
      draw();
    },
    /** Back to a fresh view (no query, no filters, newest first). */
    reset() { st = emptyState(); input.value = ''; clearQ.hidden = true; pages = 1; pendingNew = new Set(); changed(); },
    state: () => ({ ...copyState(st), active: isActive(st) }),
  };
}
