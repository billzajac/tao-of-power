// Writes app/data/zh-lines.json: for each passage, the Chinese clauses each rendering line reads (zh-lines.mjs).
// Prints the lines matched by place alone (no note title or gloss in common): check them, and correct any in
// scripts/zh-lines-overrides.json ({ "<n>": { hash, lines: { "<line>": [from, to] | null } } }). An override names
// the hash of the text it was made for; when the text changes, it is not used and the build says so (and
// scripts/check-content.mjs fails) until someone checks the passage again and writes the new hash.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { segmentsFor, zhClauses } from '../app/js/markup.js';
import { alignPassage, alignHash } from './zh-lines.mjs';

const root = new URL('../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root)));
const text = read('app/data/text.json');
const lex = read('app/data/lexicon.json');
const overrides = read('scripts/zh-lines-overrides.json');
const out = { v: 1, passages: {} };
let weak = 0, lines = 0, stale = 0;
for (const t of text) {
  const f = new URL(`app/data/passages/${String(t.n).padStart(2, '0')}.json`, root);
  if (!existsSync(f)) continue;
  const p = JSON.parse(readFileSync(f));
  if (!p.rendering?.length) continue;
  const segs = segmentsFor(t, p);
  const o = overrides[t.n];
  const fresh = o && o.hash === alignHash(p.rendering, zhClauses(segs));
  if (o && !fresh) { console.error(`align: passage ${t.n} changed since its overrides were written: check it again (--weak) and update the hash`); stale++; }
  const a = alignPassage(p, segs, lex, fresh ? o.lines : {});
  out.passages[t.n] = { hash: a.hash, lines: a.lines };
  lines += a.lines.filter(Boolean).length;
  weak += a.weak.length;
  if (process.argv.includes('--weak') && a.weak.length) console.log(`${t.n}: lines ${a.weak.join(', ')} by place alone`);
}
writeFileSync(new URL('app/data/zh-lines.json', root), `${JSON.stringify(out)}\n`);
console.log(`align: ${Object.keys(out.passages).length} passages, ${lines} lines (${weak} by place alone; --weak lists them)`);
if (stale) process.exitCode = 1;
