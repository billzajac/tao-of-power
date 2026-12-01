// Write the precache list and a content version into app/sw.js (between markers).
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const app = fileURLToPath(new URL('../app/', import.meta.url));
const SKIP = new Set(['sw.js', 'index.html', '_headers', 'build.json']); // build.json: written at deploy (CI)
// Cached on first use, never at install: art, the search model, the chapter-search model and its runtime (ort/),
// the search index, and audio (sw.js keeps a cache for each).
export const LAZY = ['art/', 'model/', 'ort/', 'data/search/', 'audio/'];

/** Hash every file under <base>/<dir> (base: the app folder), recursively, in a stable order. skip: paths under dir. */
function hashDir(dir, skip = [], base = app) {
  const hh = createHash('sha256');
  const walk = (d) => {
    let names = [];
    try { names = readdirSync(d).sort(); } catch { return; }
    for (const name of names) {
      if (name.startsWith('.')) continue;
      const p = join(d, name);
      if (skip.includes(relative(join(base, dir), p))) continue;
      if (statSync(p).isDirectory()) walk(p);
      else { hh.update(relative(base, p)); hh.update(readFileSync(p)); }
    }
  };
  walk(join(base, dir));
  return hh.digest('hex').slice(0, 8);
}

export function listFiles(dir = app, base = app) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p, base));
    else {
      const rel = relative(base, p).split('\\').join('/');
      // Art, the search model, and the search index are cached on first use, not at install.
      if (!SKIP.has(rel) && !LAZY.some((d) => rel.startsWith(d))) out.push(rel);
    }
  }
  return out.sort();
}

/** Write the block into <base>/sw.js (base: the app folder; tests pass a temporary one). */
export function build(base = app) {
  const files = listFiles(base, base);
  const h = createHash('sha256');
  for (const f of ['index.html', ...files]) { h.update(f); h.update(readFileSync(join(base, f))); }
  const version = h.digest('hex').slice(0, 12);
  const artVersion = hashDir('art', [], base);
  const searchVersion = hashDir('data/search', [], base);
  // The chapter-search model (model/bge/, 34 MB) and its runtime (ort/) share one cache, apart from the 4 MB
  // search model: a change to one does not fetch the other again.
  const modelVersion = hashDir('model', ['bge'], base);
  const bgeVersion = hashDir('model/bge', [], base) + hashDir('ort', [], base);
  const audioVersion = hashDir('audio', ['passages'], base);
  const swPath = join(base, 'sw.js');
  const sw = readFileSync(swPath, 'utf8');
  const block = `// <precache>\nconst VERSION = '${version}';\nconst ART_VERSION = '${artVersion}';\nconst SEARCH_VERSION = '${searchVersion}';\nconst MODEL_VERSION = '${modelVersion}';\nconst BGE_VERSION = '${bgeVersion}';\nconst AUDIO_VERSION = '${audioVersion}';\nconst FILES = ${JSON.stringify(['./', ...files], null, 1)};\n// </precache>`;
  const next = sw.replace(/\/\/ <precache>[\s\S]*?\/\/ <\/precache>/, block);
  if (next === sw && !sw.includes(block)) throw new Error('precache markers missing in sw.js');
  writeFileSync(swPath, next);
  return { version, files };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { version, files } = build();
  const passages = files.filter((f) => f.startsWith('data/passages/')).length;
  console.log(`precache ${version}: ${files.length + 1} files, ${passages} passages`);
}
