// wrangler.jsonc: the Worker's domain and rate-limit bindings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from '../worker/index.js';
import { fakeD1 } from './helpers/fake-d1.js';
import { openLimits } from './helpers/limits.js';

/** JSONC as Wrangler reads it: line and block comments, trailing commas; a string may hold "//". */
function readJsonc(url) {
  const src = readFileSync(url, 'utf8');
  let out = '';
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j += src[j] === '\\' ? 2 : 1;
      out += src.slice(i, j + 1);
      i = j;
    } else if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
    } else if (src.startsWith('/*', i)) {
      i = src.indexOf('*/', i + 2) + 1;
    } else out += src[i];
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

const cfg = () => readJsonc(new URL('../wrangler.jsonc', import.meta.url));

const current = 'https://tao.windupworkshop.com';
const legacy = 'https://tao.tensor.group';
const local = 'http://localhost:8787';
const schema = new URL('../worker/sync-schema.sql', import.meta.url).pathname;

test('the Worker serves both Tao domains with previews disabled', () => {
  const c = cfg();
  assert.equal(c.workers_dev, false);
  assert.equal(c.preview_urls, false);
  assert.deepEqual(c.routes, [current, legacy].map(origin => ({ pattern: new URL(origin).hostname, custom_domain: true })));
});

test('passkey options use the RP ID of each configured origin, including local development', async () => {
  for (const origin of [current, legacy, local]) {
    const vars = origin === local ? { ORIGIN: local, RP_ID: 'localhost' } : cfg().vars;
    const env = { ...vars, ...openLimits(), tao_sync: fakeD1(schema) };
    const req = new Request(origin + '/api/auth/login/options', { method: 'POST', headers: { origin } });
    const res = await worker.fetch(req, env);
    assert.equal(res.status, 200, origin);
    assert.equal((await res.json()).options.rpId, new URL(origin).hostname);
  }
});

test('Tao API requests stay on the configured origin that received the request', async () => {
  const env = { ...cfg().vars, ...openLimits(), tao_sync: fakeD1(schema) };
  for (const [target, origin] of [[current, legacy], [legacy, current], ['https://other.example', current]]) {
    const req = new Request(target + '/api/auth/login/options', { method: 'POST', headers: { origin } });
    assert.equal((await worker.fetch(req, env)).status, 403);
  }
});

test('every rate limit the Worker reads is bound, ids 4111-4114, none shared', () => {
  // EVENTS_LIMIT fails open (analytics), so a missing binding would never show as an error.
  const c = cfg();
  const byName = Object.fromEntries(c.ratelimits.map((r) => [r.name, r]));
  for (const name of ['AUTH_LIMIT', 'SYNC_LIMIT', 'SIGNUP_LIMIT', 'EVENTS_LIMIT']) assert.ok(byName[name], name);
  const ids = c.ratelimits.map((r) => Number(r.namespace_id));
  assert.equal(new Set(ids).size, ids.length, 'no id is used twice');
  for (const id of ids) assert.ok(id >= 4111 && id <= 4114, String(id));
  assert.deepEqual(byName.EVENTS_LIMIT.simple, { limit: 60, period: 60 });
});
