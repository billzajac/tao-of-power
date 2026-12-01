// Check the chapter-search files (part of npm run check): deep.json and deep.bin pair with index.json and the
// model, and the model chunks, vocab, and runtime match manifest.json. The chunks and the runtime are
// git-ignored: node scripts/vendor-bge.mjs makes them (CI runs it before this check).
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadDeep, fnv, chapterHubs } from '../app/js/deep.js';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '../app');

/** The problems of the chapter-search files in appDir, as strings (none: []). */
export function deepProblems(appDir = APP) {
  const out = [];
  const at = (p) => join(appDir, p);
  const need = (p) => { if (!existsSync(at(p))) { out.push(`${p} is missing: run node scripts/vendor-bge.mjs (model, runtime) or npm run build (deep.*)`); return false; } return true; };
  if (!need('model/bge/manifest.json') || !need('data/search/deep.json') || !need('data/search/deep.bin')) return out;
  const manifest = JSON.parse(readFileSync(at('model/bge/manifest.json'), 'utf8'));
  if (need(`model/bge/${manifest.vocab.file}`) && fnv(readFileSync(at(`model/bge/${manifest.vocab.file}`))) !== manifest.vocab.fnv) out.push('model/bge/vocab.json does not match the manifest');
  if (manifest.direction?.length !== 384) out.push('manifest.json has no off-topic direction');
  for (const c of manifest.chunks) if (need(`model/bge/${c.file}`) && fnv(readFileSync(at(`model/bge/${c.file}`))) !== c.fnv) out.push(`model/bge/${c.file} does not match the manifest`);
  for (const [f, h] of Object.entries(manifest.ort.files)) if (need(`ort/${f}`) && fnv(readFileSync(at(`ort/${f}`))) !== h) out.push(`ort/${f} does not match the manifest`);
  try {
    const bin = readFileSync(at('data/search/deep.bin'));
    const dj = JSON.parse(readFileSync(at('data/search/deep.json'), 'utf8'));
    const ix = JSON.parse(readFileSync(at('data/search/index.json'), 'utf8'));
    // Turned off (the kill switch) is not a problem: the pair is still checked, as if it were on.
    const deep = loadDeep({ ...dj, enabled: true }, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength), ix, manifest.sha256);
    // The hub must be whole and made from these vectors (a few seconds: it is made again here).
    if (!deep.hub) out.push('deep.json has no whole hub: run npm run build');
    else if (chapterHubs(deep).some((x, u) => Math.abs(x - deep.hub[u]) > 1e-6)) out.push('the hub of deep.json is not made from deep.bin: run npm run build');
    if (dj.enabled === false) out.push('note: chapter search is turned off (deep.json enabled:false)');
  } catch (e) { out.push(`${e.message}: run npm run build`); }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = deepProblems().filter((p) => !p.startsWith('note:'));
  for (const p of problems) console.error(`deep check: ${p}`);
  if (problems.length) process.exit(1);
  console.log('deep check: ok');
}
