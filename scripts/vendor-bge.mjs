// Put the chapter-search model and runtime in place: app/model/bge/ (the ONNX model in chunks, the vocab, a
// manifest) and app/ort/ (onnxruntime-web's wasm build). Both folders are git-ignored: the model comes from a
// pinned Hugging Face revision, the runtime from the pinned npm package, each checked by SHA-256. The first run
// downloads the model (34 MB) into ~/.cache/bge-small-en-v1.5/; later runs need no network.
//   node scripts/vendor-bge.mjs [--out app] [--manifest]
// --manifest: write manifest.json again (a new model, runtime, or calibration); commit it with vocab.json.
// Also writes the off-topic filter's direction (deep.js gateDirection) into the manifest: it depends on the
// model only. scripts/deep-index.mjs needs the files this script writes.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ort from 'onnxruntime-web';
import { tokenize } from '../app/js/search-core.js';
import { fnv, makeEncoder, gateDirection, QUERY_PREFIX } from '../app/js/deep.js';

ort.env.wasm.numThreads = 1;
ort.env.logLevel = 'error';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const REVISION = 'ea104dacec62c0de699686887e3f920caeb4f3e3';
export const MODEL_ID = 'bge-small-en-v1.5-int8';
const SOURCE = `https://huggingface.co/Xenova/bge-small-en-v1.5/resolve/${REVISION}`;
export const FILES = {
  'bge-int8.onnx': { url: `${SOURCE}/onnx/model_quantized.onnx`, sha256: '6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4' },
  'bge-tokenizer.json': { url: `${SOURCE}/tokenizer.json`, sha256: 'd241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66' },
};
export const ORT_VERSION = '1.23.2';
// The three files of the plain wasm build (single thread works without cross-origin isolation).
export const ORT_FILES = {
  'ort.wasm.min.mjs': '69751720f611e37d1ce2fa3c6ebaa80f949014752636c5f8887a63d40feadcc7',
  'ort-wasm-simd-threaded.mjs': '90a557d15c02bac4504d95b67f431d8594635ed2a0a62a7f2cd83d090ff91d3e',
  'ort-wasm-simd-threaded.wasm': '45eaee27761ad883742a8d4b8fce1538d60ce43b51adf1726fafccc59b8c1a15',
};
/** The model goes out in chunks of this size: under Cloudflare's 25 MiB per file, and a cut download keeps the rest. */
export const CHUNK = 4 * 1024 * 1024;

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
export const cacheDir = () => process.env.BGE_CACHE || join(homedir(), '.cache', 'bge-small-en-v1.5', REVISION);

/** The bytes of a pinned model file, from the cache or downloaded once; refused when the SHA-256 differs. */
export async function pinned(name) {
  const { url, sha256: want } = FILES[name];
  const path = join(cacheDir(), name);
  if (existsSync(path)) {
    const b = readFileSync(path);
    if (sha256(b) === want) return b;
  }
  console.log(`vendor-bge: downloading ${name}`);
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  const got = sha256(b);
  if (got !== want) throw new Error(`${name}: SHA-256 ${got}, want ${want}`);
  mkdirSync(cacheDir(), { recursive: true });
  writeFileSync(path, b);
  return b;
}

/** BGE's WordPiece vocab as a Map, from tokenizer.json. */
export function vocabOf(tokenizerJson) {
  return new Map(Object.entries(JSON.parse(tokenizerJson).model.vocab));
}

/** The deep.js encoder in Node (the browser runs the same code), over the model bytes and tokenizer.json. */
export async function encoderFor(model, tokenizer) {
  return makeEncoder(ort, new Uint8Array(model), vocabOf(tokenizer), tokenize);
}

/** The onnxruntime-web dist folder of the installed package; refused when its version is not ORT_VERSION. */
export function ortDist() {
  const pkg = join(ROOT, 'node_modules', 'onnxruntime-web');
  const version = existsSync(join(pkg, 'package.json')) && JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version;
  if (version !== ORT_VERSION) throw new Error(`onnxruntime-web ${version || 'is missing'}; run npm install (it pins ${ORT_VERSION})`);
  return join(pkg, 'dist');
}

async function main() {
  const out = resolve(ROOT, process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'app');
  const model = await pinned('bge-int8.onnx');
  const tokenizer = await pinned('bge-tokenizer.json');
  const vocab = [...vocabOf(tokenizer)].sort((a, b) => a[1] - b[1]).map(([t]) => t);

  const dir = join(out, 'model', 'bge');
  mkdirSync(dir, { recursive: true });
  for (const f of readdirSync(dir)) if (/^model\.\d+\.bin$/.test(f)) rmSync(join(dir, f));
  const chunks = [];
  for (let at = 0, i = 0; at < model.length; at += CHUNK, i++) {
    const part = model.subarray(at, at + CHUNK);
    const file = `model.${String(i).padStart(3, '0')}.bin`;
    writeFileSync(join(dir, file), part);
    chunks.push({ file, bytes: part.length, fnv: fnv(part) });
  }
  const vocabText = JSON.stringify(vocab);
  writeFileSync(join(dir, 'vocab.json'), vocabText);

  const ortDir = join(out, 'ort');
  rmSync(ortDir, { recursive: true, force: true });
  mkdirSync(ortDir, { recursive: true });
  const ortHashes = {};
  const dist = ortDist();
  for (const [f, want] of Object.entries(ORT_FILES)) {
    const got = sha256(readFileSync(join(dist, f)));
    if (got !== want) throw new Error(`onnxruntime-web ${f}: SHA-256 ${got}, want ${want}`);
    copyFileSync(join(dist, f), join(ortDir, f));
    ortHashes[f] = fnv(readFileSync(join(ortDir, f)));
  }

  // manifest.json and vocab.json are committed. The chunks and the runtime are the same bytes on every machine,
  // so CI makes them and checks them against the manifest. The direction comes from floating-point inference,
  // which can differ in the last bits between machines: it is written only with --manifest (or when missing).
  const manifestPath = join(dir, 'manifest.json');
  if (existsSync(manifestPath) && !process.argv.includes('--manifest')) {
    const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
    const same = m.sha256 === FILES['bge-int8.onnx'].sha256 && m.total === model.length && JSON.stringify(m.chunks) === JSON.stringify(chunks)
      && m.vocab.fnv === fnv(Buffer.from(vocabText)) && m.ort.version === ORT_VERSION && JSON.stringify(m.ort.files) === JSON.stringify(ortHashes)
      && Array.isArray(m.direction) && m.direction.length === 384 && m.direction.every(Number.isFinite);
    if (!same) throw new Error(`${manifestPath} does not match the pinned model and runtime: run with --manifest and commit it`);
    console.log(`vendor-bge: ${chunks.length} chunks and ort ${ORT_VERSION} match the manifest -> ${dir}, ${ortDir}`);
    return;
  }
  // The direction of the off-topic filter, from the calibration questions (deep-calibration.json).
  const enc = await encoderFor(model, tokenizer);
  const cal = JSON.parse(readFileSync(join(ROOT, 'scripts/deep-calibration.json'), 'utf8'));
  const vecs = async (qs) => { const out = []; for (const q of qs) out.push(await enc.encode(QUERY_PREFIX + q)); return out; };
  const direction = gateDirection(await vecs(cal.answer), await vecs(cal.empty));

  const manifest = {
    v: 1, model: MODEL_ID, revision: REVISION, sha256: FILES['bge-int8.onnx'].sha256, total: model.length, chunks,
    vocab: { file: 'vocab.json', fnv: fnv(Buffer.from(vocabText)) }, ort: { version: ORT_VERSION, files: ortHashes },
    direction: Array.from(direction),
  };
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest)}\n`);
  console.log(`vendor-bge: ${chunks.length} chunks (${model.length} bytes), vocab ${vocab.length}, ort ${ORT_VERSION} -> ${dir}, ${ortDir}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
