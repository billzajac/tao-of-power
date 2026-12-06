# Journal Browser Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One reusable journal browser (search by words and meaning, filters, sort, month groups) in Tao, Book of Changes, and Windup Tarot.

**Architecture:** A dependency-free ES module plus one CSS file, canonical in book-of-changes `app/js/core/`, byte-copied into Tao and Tarot with drift tests. Pure functions (filter, sort, group, rank) are exported and unit-tested in node; the DOM part is checked with Playwright at 390 px. Each app passes an adapter: items, units, kinds, row builder, meaning loader.

**Tech Stack:** plain ES modules, node:test (Tao, Book of Changes), vitest (Tarot), Playwright 1.65 (scratch), CSS custom properties, CSS Custom Highlight API.

**Spec:** `docs/superpowers/specs/2026-12-06-journal-browser-design.md` (revision 2, after the deep panel).

## Global Constraints

- No imports in `journal-browser.js`; no `innerHTML`, no `style=` attributes, no inline scripts (Tao CSP `style-src 'self'`); text through `textContent` only.
- Core files name no text or app: `scripts/check-core.mjs` WORDS (`hexagram`, `yarrow`, `trigram`, 易, 卦, `tao`, `tensor.group`) must not appear in them.
- Meaning cut: `MEANING_MIN = 0.10`, relative `0.6 ×` best, at most 12 results; only when `knows(q)`.
- Page size 30; "Show more" button only; month headings not sticky; only the search row is sticky (`top: var(--jb-top, 0)`).
- Search input font-size 16 px, height ≥ 44 px. Grid `repeat(auto-fill, minmax(40px, 1fr))`.
- State in module memory only, 30-minute expiry, dropped on `key` change, restored only when `restore: true`.
- Local calendar for every date.
- Each app: `npm test` and `npm run check` pass; Tao and Book of Changes `npm run precache`/`build` after `app/` changes.

## Review Focus

1. A reader edits a row, then types in the search box or taps a filter: the edit's typed text stays (Task 2 Playwright step "edit survives filter").
2. A sync arrives while a query is typed: the list updates (Task 3 test `onSyncNews re-renders with a typed query`).
3. A new entry saved on a passage page while a stale filter is on: the pinned "outside this view" line shows (Task 1 test `hiddenNew`, Task 3 Playwright).
4. Meaning query with nonsense ("qzxv blorf") returns no meaning group; a real idea query finds its entry (Task 1 fixture test).
5. Two Tarot draws with the same reading id: each row opens its own draw (Task 6 test `entryAt`).

---

### Task 1: Core pure functions (book-of-changes)

**Files:**
- Create: `~/code/book-of-changes/app/js/core/journal-browser.js` (pure part, exported)
- Test: `~/code/book-of-changes/tests/core/journal-browser.test.js`

**Interfaces — Produces:**
- `fold(s: string): string` — lower case, NFD, marks removed.
- `terms(q: string): string[]` — folded, split on whitespace, empty dropped, unique.
- `matchesTerms(text: string, ts: string[]): boolean` — every term is a substring of `fold(text)`.
- `dayStart(d: Date): number` (local), `monthKey(iso: string): string` (`YYYY-MM`, local), `monthLabel(key, locale?)`.
- `presetRange(name: 'any'|'7d'|'30d'|'year', now: Date): { from: number|null, to: number|null }`.
- `monthsOf(items): { key, count }[]` newest first.
- `applyFilters(items, st, now, { skip }?)` — `st = { q, units: Set, tags: Set, range: { kind: 'preset', name } | { kind: 'month', key } }`; `skip: 'units'` leaves the unit facet out (for counts). OR inside a facet, AND across.
- `unitCounts(items, st, now): Map<unitId, number>` — under all facets except units; an item counts once per distinct unit.
- `sortItems(items, sort: 'new'|'old'|'unit', unitOrder: Map)` — ties by `id`.
- `groupByMonth(items): { key, label, items }[]`; `groupByUnit(items, unitLabel)`.
- `rankMeaning(qVec, items, vecOf: (item) => Float32Array|null, { min = 0.10, rel = 0.6, max = 12 })`: `{ item, score }[]`.
- `hiddenNew(prevIds: Set, items, shownIds: Set): item[]` — new ids not in the first page shown.
- Item shape and `st` as in the spec.

- [ ] **Step 1: Write the failing tests** — `fold('Éa') === 'ea'`; `terms('  Grief  grief 11/25 ')` → `['grief','11/25']`; `matchesTerms('道可道', ['可'])`; `presetRange('7d', new Date(2026,11,6,15))` from = local midnight Nov 30; `monthKey('2026-12-01T02:00:00Z')` under `TZ=America/Los_Angeles` = `2026-11`; filters OR within units, AND with tags; `unitCounts` ignores the unit facet but respects a date facet; a 3-unit item counts once per unit; `sortItems` stable by id; `hiddenNew` returns the new id excluded by a unit filter; `rankMeaning` keeps 0.15 and 0.10 when top 0.16 (0.6×0.16 = 0.096), drops a 0.05, drops null vectors, caps 12.
- [ ] **Step 2: Meaning fixture test** (same file, skips when `app/model/potion-r29k-256-q4.bin` is missing): 20 short personal entries written for the test; with the real `loadModel`/`embed`/`knowsAWord` from `core/search.js`: "death and loss" ranks the grief entry first; "nature" ranks the river entry in the top 2; `knowsAWord('qzxv blorf')` is false; a Chinese-only entry yields a vector or null without throwing.
- [ ] **Step 3: Run** `node --test tests/core/journal-browser.test.js` → FAIL (module missing).
- [ ] **Step 4: Implement** the pure exports.
- [ ] **Step 5: Run** → PASS; `node scripts/check-core.mjs` → OK.
- [ ] **Step 6: Commit** `Core: journal browser pure functions (filter, sort, group, meaning cut)`.

### Task 2: Core component and CSS (book-of-changes)

**Files:**
- Modify: `app/js/core/journal-browser.js` (add `journalBrowser(opts)`)
- Create: `app/css/journal-browser.css`
- Modify: `scripts/check-core.mjs` (CORE gets `/^app\/css\/journal-browser\.css$/`), `docs/template.md` (core table + a "Journal browser" paragraph), `app/js/core/sync-ui.js` (`BUSY` excludes `[data-jb]`)
- Test: `tests/core/sync-ui.test.js` (guard), Playwright harness in scratch

**Interfaces — Produces:** `journalBrowser(opts) → { el, update(items, { renderItem, key }), reset(), state() }` with `opts` exactly as in the spec's Module API plus `restore: boolean`, `top` optional. Every control the browser makes carries `data-jb`. Rows: `<ol class="jb-list">`, each `<li>` keyed by `id + '\u0000' + rev` in a `Map` cache; rows where `busy(li)` stay in place with class `jb-kept`. Highlight name `jb-hit`; only inside `[data-jb-text]`.

- [ ] **Step 1: Failing test** in `tests/core/sync-ui.test.js`: a root holding `<input data-jb>` still re-renders on sync news; a root holding `<textarea>` does not.
- [ ] **Step 2: Implement** the `BUSY` change; run the test → PASS.
- [ ] **Step 3: Implement `journalBrowser`**: toolbar (search `type=search`, `enterkeyhint=search`, clear ✕), Filters button with count, panel (sort segmented, units grid or groups with roving tabindex and arrow keys, `aria-pressed`, `data-heat` 0–4 from count quartiles; presets; month strip; kinds), chips row with "Clear filters", pinned new-entry line, live count (`aria-live=polite`, updated 400 ms after typing stops), results with month or unit headings, "Close in meaning" group, "Also search by meaning (about 4 MB, once)" button, "Show more", no-results state. Meaning: `opts.meaning.cached()` → auto-load on first query; embeddings by `meaningText` in a `Map`, batches of 50 with `await new Promise(r => setTimeout(r))`, a generation counter drops stale runs. `onState({ active })` after each draw; `onEvent('search', 'words'|'meaning')` once per mode per view; `onEvent('filter', facet)` on each facet change.
- [ ] **Step 4: CSS** — only `--jb-*` vars with fallbacks; rounded search pill, quiet chips, segmented sort, heat tints by `color-mix(in srgb, var(--jb-accent) N%, transparent)`, dark-safe; `prefers-reduced-motion` turns transitions off; `forced-colors` keeps borders.
- [ ] **Step 5: Playwright harness** (scratch HTML importing the module, 120 fake items, both themes, 390 px): screenshots of closed, panel open, query, meaning stub; "edit survives filter": a row whose `busy` is true stays with its textarea value after typing a query that excludes it.
- [ ] **Step 6:** `npm test`, `npm run check` → PASS. Commit `Core: journal browser component and stylesheet; sync guard skips its controls`. Merge to main and push (canonical lands first).

### Task 3: Tao integration

**Files:**
- Copy: `app/js/journal-browser.js`, `app/css/journal-browser.css` (byte copies); link the CSS in `app/index.html`
- Modify: `tests/core-copy.test.js` (byte-equality for both files, skip without sibling), `app/js/views/sync-ui.js:220` (`textarea, input:not([data-jb]), .confirm`), `app/js/search-load.js` (`loadSearchModel(): Promise<model>`, `modelCached(): Promise<boolean>`), `app/js/views/search.js` (use `loadSearchModel`), `app/js/views/journal.js` (browser once per view; `render()` fills a chrome node; `entryRow(e, { idx, onChange, change })` exported; `data-jb-text` on text, question, and Beside lines), `app/js/app.js` (routes pass `{ restore: back || first }` to `journalView`), `worker/index.js` `EVENTS` + `journal-search`, `journal-filter`, `app/css/app.css` (`.jb` token map), `CLAUDE.md` (Layout + a rule line)
- Test: `tests/sync-ui.test.js` or a new `tests/journal-browser-adapter.test.js` (`toItems(journal, idx)`)

**Interfaces — Consumes:** Task 2 API. **Produces:** `toItems(journal, idx)` in `views/journal.js` (exported for the test).

- [ ] **Step 1: Failing tests:** drift test; `toItems`: a margin entry gets tag `margin`, `meaningText` = text only, `text` contains the question claim and snip; sync guard with `input[data-jb]`.
- [ ] **Step 2: Implement**; `busy = (li) => !!li.querySelector('textarea, .confirm')`; `key = JSON.stringify(syncer.stamp())`; draw history stays below.
- [ ] **Step 3:** `npm run precache && npm test && npm run check` → PASS.
- [ ] **Step 4: Playwright 390 px (WebKit and Chromium), light and dark:** seeded 25 entries + 10 margin notes; newest first; filter 19 → only 19; query "silk" highlights; Back from a row restores the query; a fresh open via the nav starts clear; saving on passage 42 with filter 19 then Journal via Back shows the pinned line; edit + type query keeps text; meaning button loads the model and finds a seeded grief entry for "loss".
- [ ] **Step 5:** commit, merge, push (CI deploys), check `build.json` sha live.

### Task 4: Book of Changes integration

**Files:** `app/js/views/journal.js` (browser; entry row as `<li>` with `data-jb-text`; units 64 with `short` = `String.fromCodePoint(0x4DC0 + n - 1)`; meaning via the app's `makeSearchData().fetchModel()` and `knowsAWord`; casts list below), `app/js/app.js`/router (restore on Back), `app/css/app.css` token map, `worker/pack.js` `EVENTS`, `CLAUDE.md`.

- [ ] **Step 1:** adapter test `toItems` in `tests/journal-view.test.js` (units, tags `question`, `draw`).
- [ ] **Step 2:** implement; `npm run build && npm test && npm run check` → PASS.
- [ ] **Step 3:** Playwright 390 px light/dark via `scripts/dev/drive.mjs`; commit, merge, push, deploy with the project's steps.

### Task 5: Windup Tarot integration

**Files:** `public/journal-browser.js|.css`, `public/search-core.js` (byte copy of Tao `app/js/search-core.js`), `public/model/potion-r29k-256-q4.{json,bin}`, `public/index.html` (CSS link; remove `histSearchWrap`, `histMore`), `public/app.js` (`renderHistory` → browser via `import('/journal-browser.js')`, fallback plain list on failure; adapter; `onState` hides `histClear`), `public/_headers` (`/model/*` long immutable cache), `test/core-copy.test.ts` (byte equality, skip without siblings), `CLAUDE.md`.

- [ ] **Step 1:** tests: drift; adapter `toItems(draws, cards)` id `id|at`, units = card indexes, `meaningText` excludes card names and dates.
- [ ] **Step 2:** implement; `npm test && npm run typecheck` → PASS.
- [ ] **Step 3:** Playwright 390 px; `npm run deploy` (the project's step); check live.

### Task 6: Tarot draw occurrence

**Files:** `public/history.js` (`entryAt(store, id, at)`), `public/app.js` (row link `/r/<id>?at=<at>`; reading view uses `entryAt` when `at` is given, else `latestEntry`), `test/history.test.ts`.

- [ ] **Step 1: Failing test `entryAt`:** two draws, same id, different `at`: each returns its own notes.
- [ ] **Step 2:** implement; tests pass; ships with Task 5.

### Task 7: Final review

- [ ] Whole-branch code review (code-reviewer + panel + ui-ux-expert) per app branch; fix findings; save a memory on the journal browser's canonical home and copy pattern.

---

## Revisions after the plan panel (2026-12-06; these override the tasks above)

1. **Adapters are pure modules.** Tao `app/js/journal-items.js` (`toItems(journal, idx)`), Book of Changes
   `app/js/text/journal-items.js` (`toItems(journal, text)`), Tarot `public/journal-items.js` (UMD like
   `history.js`, `TTJournalItems.toItems(draws, cards, spreadNames)`). Views import them; tests import them.
   The sync-guard change in Tao is checked in Playwright (no node test imports `views/*`).
2. **Back flag.** Tao `route()` dispatches `fn(m, { back: !!back })`; Book of Changes `core/router.js` does
   the same (core test); Tarot sets a flag in its `popstate` handler that `route()` passes to the journal view.
   `restore` = Back only.
3. **Tao other-tab rebuild.** `journalView` registers its `render` as the open journal's refresher;
   `rebuildJournal()` calls it when the Journal page is shown (else nothing), never `route()` there.
4. **Seen ids.** The remembered view holds `seen` (the ids of the last update). A fresh view's first
   `update()` sets the baseline silently; a restored view uses the saved `seen`, so an entry saved on a
   passage page shows as new after Back.
5. **Busy rows by id.** A busy row is found by id and reused when its `rev` changes (one row only). Tarot's
   `rev` = `edited || at` plus a short hash of question, notes, and thoughts.
6. **Model consent.** `cached()` = `caches.match('model/potion-r29k-256-q4.bin')` in Tao and Book of
   Changes (one shared loader per app). Tarot has no service worker: `cached()` reads a local flag
   `tt-meaning-ok` set after the reader's yes; `_headers` gives `/model/*` `max-age=604800, must-revalidate`.
7. **Book of Changes** branches run `npm run precache` (CI diffs `sw.js`); `index.html` links the CSS;
   `--jb-top` is set below the sticky header in each app. The browser never sets `aria-busy`.
8. **Tarot order:** Task 6 lands before Task 5. `openSharedReading` compares `at` in its table-reuse path and
   uses `TTHistory.find(store, id, at)` (bare links keep `latestEntry`; a missing occurrence falls back to
   it). Removing the old search/paging also removes their listeners and observer; the import fallback
   renders all rows itself.
9. **Tao layout:** `render()` fills one chrome node above `jb.el` and one below (draw history); the old
   margin-tabs list and entry list go. `entryList`/`entryItem` stay (`passage.js`, `margin.js` use them).
10. **Review before merge:** the core and Tao branches get one code review together before either merges;
    Book of Changes and Tarot integrations get one together before they merge and deploy.
