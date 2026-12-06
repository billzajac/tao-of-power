# Journal browser: find, filter, and organize journal entries (all text apps)

Date: 2026-12-06. Owner: Billy (decisions delegated to Claude: "make any decisions without me").
Revision 2, after a deep design panel (Astra, Opus, Fable, flash). Changes from revision 1 are folded in;
the panel record holds the findings.

## Why

A reader writes many entries over months. Today each app shows one flat list. The Tao Journal page put
margin tabs first and hid two new entries (fixed in 65448da). Billy wants to *organize and find* what xe
wrote: newest first by default, see which of the 81 passages hold writing, filter by passage and by date,
search by words, and search by meaning (vector search). It must be mobile first, modern and beautiful, and
one reusable piece for every book app: Tao now, then Book of Changes (Yijing) and Windup Tarot, then
Meditations when it exists.

## Goals

- Newest first by default. Sort (in the Filters panel): Newest, Oldest, and By passage (only where each item
  has at most one unit).
- One search box, no mode switch. Word matches come first (every term must appear; case and accents
  folded; substring, so Han characters and dates such as `11/25` work). Below them, a second group,
  **Close in meaning**, ranked by the static-embedding model the apps already ship.
- Filters: units (a grid of all 81 passages / 64 hexagrams, or grouped rows for the 78 cards), dates
  (presets plus a month strip built from the data), and kinds (app-defined tags computed from existing
  fields). OR inside a facet, AND across facets.
- Organization: month headings, active-filter chips (a non-default sort is a chip too), a "12 of 40" count
  while anything is active, a "Show more" button (30 rows a page).
- Mobile first at 390 px; light and dark themes from each app's tokens; keyboard and screen-reader use.
- Reusable: one ES module and one CSS file; no imports, no framework, no `innerHTML`, no inline styles.

## Non-goals (this round)

- Reader-typed tags, stars, folders (they change the data model and the sync merge).
- Server-side search. Journal text never leaves the device for search.
- A from/to date pair (presets plus the month strip cover "pick a date"; words search finds a date string
  where the app indexes one, as Tarot does).
- Any change to journal storage, export format, or sync.

## Anti-goals

- **New writing hidden by the view.** When `update()` brings an item id the browser has not seen, and the
  current query, filters, or sort keep it out of the first page, a pinned line says
  "1 new entry is outside this view · Show it". "Show it" clears the query and filters and sorts Newest.
- **Lost typed text.** A row that holds an open edit or a confirm box is never rebuilt or removed by a
  keystroke, a filter, paging, or `update()` (see Row lifetime).
- **Sync that stops refreshing the page** because the search box is an `input` (see Sync).
- A silent 4 MB download on a phone: the model loads only after the reader agrees once, or when the
  browser already holds it.
- Typed text in analytics: events carry only a facet name or a mode, never the query.

## Approaches considered

1. **One shared core component, byte-copied into each app (chosen).** Canonical files: book-of-changes
   `app/js/core/journal-browser.js` and `app/css/journal-browser.css` (the core is the template each new
   text copies). Tao and Tarot hold byte copies with drift tests, the pattern of `trail.js` and `deep.js`.
   Each app passes an adapter. Rows stay each app's own markup.
2. A shared npm package: the apps have no bundler and Tarot has no module build. Rejected.
3. A hand-written page in each app: three copies drift. Rejected.

Tarot loads classic scripts; it loads the module with `import('/journal-browser.js')` from `app.js`. If the
import fails, Tarot keeps a plain newest-first list (its current row code), so the journal still shows.

## Design

### Module API

```js
const jb = journalBrowser({
  app: 'x',                                   // key for the in-memory state (several apps never share a page)
  noun: { one: 'entry', many: 'entries' },
  units: {                                    // optional (a text with no units omits it)
    one: 'passage', many: 'passages',
    layout: 'grid' | 'groups',                // groups: one row per `group` (cards by suit; Meditations by book)
    sortable: true,                           // offer "By passage" (false when an item can have several units)
    list: [{ id: 1, short: '1', label: '1 · Dark, and Darker Still', group: null }],  // id: number or string
  },
  kinds: [{ id: 'margin', label: 'Margin notes' }],   // optional facet
  meaning: {                                  // optional; without it, words only
    load: () => Promise<{ embed: (text) => Float32Array | null, knows: (query) => boolean }>,
    cached: () => Promise<boolean>,           // true when this browser already holds the model
    size: 'about 4 MB',
  },
  busy: (rowEl) => boolean,                   // the row holds typed text or a confirm box
  empty: () => Node,                          // the journal itself is empty
  onState: (s) => {},                         // optional: s.active is true while a query/filter/sort is on
  onEvent: (name, detail) => {},              // optional analytics hook: 'search' 'words'|'meaning'; 'filter' 'unit'|'date'|'kind'|'sort'
});
container.append(jb.el);                      // once per view, in a node the page's render() never replaces
jb.update(items, { renderItem, key });        // after every save, sync, or other-tab change
```

Item: `{ id /*unique*/, time /*ISO*/, rev /*changes when the row's content changes*/, units: [id...],
tags: [kindId...], text /*words search*/, meaningText /*the reader's own words, for meaning*/, src }`.

`renderItem(item) => Node` comes with each `update()`, so a row is built with the editor of that moment.
`key` names the account the journal belongs to; when it changes, every cached row is dropped.

### Row lifetime

- Rows are cached by `id + rev` and reused when the list is drawn again (query, filter, sort, paging,
  `update()`), so an unchanged row keeps its node and any open state.
- A row for which `busy(rowEl)` is true stays in place, in its position, even when it no longer matches
  (it carries a "kept open while you edit" mark). It leaves on the next draw after it is no longer busy.
- A row whose `rev` changed while it was busy is not replaced; the app's own save path updates it (Tao's
  `entryItem` already shows its saved text itself).

### Sync and the page

- Each app makes `jb` once per view and puts `jb.el` in a slot its `render()` does not touch. `render()`
  rebuilds the chrome (count line, backup note, Sync section, restore box) and calls `jb.update()`.
- Both sync guards that refuse a re-render while an `input` is present learn to skip the browser's own
  controls: they carry `data-jb`. Tao `views/sync-ui.js` (`textarea, input, .confirm`) and Book of Changes
  `core/sync-ui.js` `BUSY` both add `:not([data-jb])`. A test proves a sync with news re-renders while a
  query is typed.

### Search

- Words: `terms(q)` splits on spaces and folds case and accents; an item matches when every term is a
  substring of its folded `text`. Results follow the sort.
- Meaning: runs when the query has a word the model knows (`knows(q)`). Each item's vector is
  `embed(meaningText)`, cached by the text itself (Tarot can merge a field without changing `edited`);
  null vectors are skipped. Items are embedded in batches of 50 that yield to input; a result for an old
  query (or after `update()`) is dropped. Candidates are items not already in
  the word group. A relative cut: score ≥ `MEANING_MIN` (0.10) and ≥ 0.6 × the best score; at most 12.
  The numbers come from a fixture test of short personal entries (idea queries, a made-up word, a
  Chinese-only entry); first measurement on Tao's model: "death and loss" finds a grief entry at 0.15,
  "nature" a river walk at 0.16, nonsense tops at 0.06.
- Before the model is loaded: if `cached()` is true, it loads by itself on the first query. Otherwise a
  quiet button under the word results says "Also search by meaning (about 4 MB, once)". After one yes, the
  browser loads it on later visits (the app's own cache holds it).
- Highlight: the CSS Custom Highlight API over text inside elements a row marks with `data-jb-text`
  (never Edit buttons or dates); a folded-to-original offset map per text node. No API: no highlight.

### Layout (390 px)

```
Journal                                   (app chrome: count, sync section, export… above)
┌──────────────────────────────────────┐
│ ⌕ Search your entries             ✕  │  the only sticky part (top: var(--jb-top, 0))
└──────────────────────────────────────┘
 [⚙ Filters · 2]                         a quiet button; panel opens under it
 (19 ✕) (Nov 2026 ✕) (Oldest ✕) Clear filters      only while something is active
 ⓘ 1 new entry is outside this view · Show it      only when it applies
 12 of 41 entries                                    only while something is active (aria-live, after typing settles)
 ── Filters panel ──
   Sort: Newest · Oldest · By passage
   Passages: 9×9 grid of numbers, tinted by count under the other filters; zero = dimmed and disabled
   When: Any · Past 7 days · Past 30 days · This year
         month strip: Dec 2026 · Nov 2026 · … (scrolls sideways)
   Kind: (Margin notes) (Answers a question) (From a draw)
   [Show 12 entries]                         closes the panel
 ── Results ──
 DECEMBER 2026
   [app row] [app row]
 Close in meaning
   [app row]
 [Show more]
 No entries match. [Clear filters]          when nothing matches
```

- Search input text 16 px (no iOS zoom on focus), 44 px tall.
- Grid columns: `repeat(auto-fill, minmax(40px, 1fr))`, so cells are about 40 px at 390 px (accepted: WCAG 2.5.8 asks 24 px); the number only; the count is in
  the `aria-label` and the tint (`data-heat="0..4"`). One Tab stop, arrow keys inside the grid, `aria-pressed`.
- `layout: 'groups'`: one labeled row per group with wrapping chips (`short` labels).
- Chip remove buttons have labels ("Remove filter: passage 19"). Group headings are not sticky.

### Theme

CSS uses `--jb-*` custom properties with fallbacks (`--jb-ink`, `--jb-muted`, `--jb-line`, `--jb-bg`,
`--jb-surface`, `--jb-accent`, `--jb-accent-ink`, `--jb-wash`, `--jb-radius`, `--jb-tap`, `--jb-font`,
`--jb-top`). Each app maps them to its tokens, so dark mode follows each app. Tints use `color-mix()`.

### State

The query, filters, sort, panel state, and page depth live in module memory per `app`. Nothing goes to
storage (the query is typed text). The app passes `restore: true` only when the Journal page opens by
going Back (history traversal); any other open starts fresh, newest first. State older than 30 minutes is
dropped, and a change of `key` drops it.

### Dates

Every date is the reader's local calendar: month headings, the month strip, and presets ("Past 7 days" =
from the start of the local day 6 days ago).

### Row contract

`renderItem` returns one `<li>` (the browser wraps anything else in one). The list is an `<ol>`.

### Per app

- **Tao**: copies the two files. Items: every entry (margin tabs included). `id` = entry id,
  `time` = `createdAt`, `rev` = `updatedAt`, units `[passage]`, tags `margin` (has `at`), `question`
  (has `q`), `draw` (has `drawId`). `text` = text + question claim + "Beside" snip + passage title;
  `meaningText` = text. `renderItem` = an exported single-row builder from `views/journal.js` (today's
  `entryItem`, with `data-jb-text` on the text). `busy` = the row holds a textarea or `.confirm`.
  Meaning: the model loader moves from `views/search.js` to `search-load.js` (`loadSearchModel()`), shared
  by both pages; `knows` = `knowsAWord`; `cached` = a CacheStorage lookup of the model file.
  `onEvent` → `track('journal-search'|'journal-filter', detail)`, names added to the Worker's `EVENTS`.
  The draw history stays below the browser.
- **Book of Changes**: canonical files in core; `check-core.mjs` adds `app/css/journal-browser.css` to
  `CORE`. Units: 64, `short` = the Unicode figure (U+4DC0 + n − 1), label "n name". Rows: today's entry
  markup plus `data-jb-text`. Meaning: `makeSearchData().fetchModel()`. Casts list stays below.
- **Windup Tarot**: copies the two files to `public/`, link in `index.html`. Items are draws:
  `id` = `e.id + '|' + e.at`, `time` = `e.at`, `rev` = `e.edited || e.at`, units = card indexes,
  `layout: 'groups'` (Major Arcana, Wands, Cups, Swords, Pentacles; `short` = roman numeral or rank),
  `sortable: false`. `text` = `TTHistory.searchText(...)` (keeps date search), `meaningText` = question +
  notes + reflection thoughts. Tags `question`, `notes`, `thoughts`. `renderItem` = `historyItem` with
  `data-jb-text` on the question. The row link carries the draw time (`/r/<id>?at=<at>`), and the reading
  view opens that draw, not the latest one with the same reading id (today `latestEntry(id)` picks the
  latest: a search could otherwise open and edit another draw's notes). `onState` hides "Clear journal"
  while a view is active. No analytics
  (Tarot has none). The old search box, month headings, and paging go. Meaning: a byte copy of Tao's
  `app/js/search-core.js` as `public/search-core.js`, the 4.1 MB model in `public/model/`, and a
  `_headers` rule with a long immutable cache for `/model/*`.
- **Meditations**: copies the core with the template. `units` with `layout: 'groups'` (books) and string
  ids for sections, or no units.

### Drift tests

- Tao `tests/core-copy.test.js` and a new Tarot `test/core-copy.test.ts` compare the copies to the
  book-of-changes core files byte for byte, and Tarot's `search-core.js` to Tao's. Like the tests today,
  they skip when the sibling folder is missing; the canonical files land first.

## Order of work

1. Core module + CSS + node tests (book-of-changes worktree), merged first.
2. Tao integration, Playwright at 390 px light and dark, ship.
3. Book of Changes integration, ship.
4. Tarot integration, ship.

## Left to the builder

Exact spacing and colors within the tokens, the debounce (≈150 ms), empty-state words, icons (inline SVG
with `createElementNS`).
