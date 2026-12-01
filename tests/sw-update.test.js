// Exercise the update bootstrap as it runs in the document head, before the book's modules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = new URL('../app/', import.meta.url);
const html = readFileSync(new URL('index.html', app), 'utf8');
const bootstrap = html.match(/<head>[^]*?<script src="([^"]*sw-update\.js)"><\/script>/)?.[1];
const flush = () => new Promise((resolve) => setImmediate(resolve));

function openPage({ controller = {}, type = 'navigate', visible = true, online = true,
  waiting = null, installing = null, state = null, now = 100 } = {}) {
  const win = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: visible ? 'visible' : 'hidden' });
  const calls = { reloads: 0, updates: 0, registrations: 0 };
  const registration = Object.assign(new EventTarget(), { active: controller, waiting, installing,
    update: async () => { calls.updates++; },
  });
  const worker = Object.assign(new EventTarget(), { controller, register: async () => {
    calls.registrations++;
    return registration;
  } });
  const navigator = { serviceWorker: worker, onLine: online };
  const location = { protocol: 'https:', href: 'https://book.test/#/journal', reload: () => { calls.reloads++; } };
  const history = { state, replaceState(s) { this.state = s; } };
  const env = { navigator, document, location, history, AbortController,
    addEventListener: win.addEventListener.bind(win),
    performance: { now: () => now, getEntriesByType: () => [{ type }] },
    setTimeout: () => 1, clearTimeout() {},
  };
  if (bootstrap) vm.runInNewContext(readFileSync(new URL(bootstrap, app), 'utf8'), env);
  const change = (next = {}) => { worker.controller = next; worker.dispatchEvent(new Event('controllerchange')); };
  return { calls, document, navigator, history, location, change, registration,
    event: (name, detail) => win.dispatchEvent(Object.assign(new Event(name), detail)),
    focus: (target) => win.dispatchEvent(Object.defineProperty(new Event('focusin'), 'target', { value: target })),
    time: (ms) => { now = ms; },
  };
}

test('an installed book checks on every open or reload and adopts a changed controller once', async () => {
  for (const type of ['navigate', 'reload']) {
    const controller = {};
    const page = openPage({ type, controller });
    await flush();
    assert.equal(page.calls.updates, 1);
    page.change(controller); // the shell already uses this release
    assert.equal(page.calls.reloads, 0);
    page.change();
    page.change();
    assert.equal(page.calls.reloads, 1);
    const next = openPage({ type: 'reload', state: page.history.state });
    next.change(); // even a second release cannot chain automatic reloads
    assert.equal(next.calls.reloads, 0);
    const manual = openPage({ type: 'reload', state: next.history.state });
    manual.change();
    assert.equal(manual.calls.reloads, 1, 'a later manual reload is eligible again');
  }
});

test('a first install claims the document without reloading', async () => {
  const page = openPage({ controller: null });
  page.change();
  await flush();
  assert.equal(page.calls.registrations, 1);
  assert.equal(page.calls.reloads, 0);
});

test('a waiting legacy worker, including installation already in flight, activates without a tap', async () => {
  for (const stage of ['waiting', 'installing', 'updatefound']) {
    const sent = [];
    const worker = Object.assign(new EventTarget(), { state: stage === 'waiting' ? 'installed' : 'installing',
      postMessage: (message) => sent.push(message),
    });
    const page = openPage({ [stage]: worker });
    await flush();
    if (stage === 'updatefound') {
      page.registration.installing = worker;
      page.registration.dispatchEvent(new Event('updatefound'));
    }
    if (stage !== 'waiting') {
      assert.deepEqual(sent, []);
      worker.state = 'installed';
      page.registration.waiting = worker;
      worker.dispatchEvent(new Event('statechange'));
    }
    assert.deepEqual(sent, ['skipWaiting']);
  }
});

test('updates from another tab leave a reader, writer, player, and resumed tab in place', () => {
  for (const name of ['pointerdown', 'touchstart', 'wheel', 'keydown', 'click', 'input', 'play',
    'tao:listen', 'tao:sound', 'hashchange', 'popstate', 'pagehide', 'offline']) {
    const page = openPage();
    page.event(name);
    page.change();
    assert.equal(page.calls.reloads, 0, name);
  }
  const resumed = openPage();
  resumed.document.visibilityState = 'hidden';
  resumed.document.dispatchEvent(new Event('visibilitychange'));
  resumed.document.visibilityState = 'visible';
  resumed.document.dispatchEvent(new Event('visibilitychange'));
  resumed.change();
  assert.equal(resumed.calls.reloads, 0);
});

test('only a fresh, visible online opening can reload, before the startup window runs out', () => {
  for (const options of [{ visible: false }, { online: false }, { type: 'back_forward' }, { now: 10000 }]) {
    const page = openPage(options);
    page.change();
    assert.equal(page.calls.reloads, 0, JSON.stringify(options));
  }
  const late = openPage();
  late.time(10000); // eligibility is measured from navigation even when timers were delayed
  late.change();
  assert.equal(late.calls.reloads, 0);
  const restored = openPage();
  restored.event('pageshow', { persisted: true });
  restored.change();
  assert.equal(restored.calls.reloads, 0);
  const changed = openPage();
  changed.location.href += '/other';
  changed.change();
  assert.equal(changed.calls.reloads, 0);
});

test('a layout scroll during startup still lets an untouched page adopt the new release', () => {
  const page = openPage();
  page.event('scroll');
  page.change();
  assert.equal(page.calls.reloads, 1);
});

test('keyboardless focus and the start of text composition protect a reader', () => {
  for (const name of ['beforeinput', 'compositionstart']) {
    const page = openPage();
    page.event(name);
    page.change();
    assert.equal(page.calls.reloads, 0, name);
  }
  const reader = openPage();
  reader.focus({ matches: () => true, hasAttribute: () => false });
  reader.change();
  assert.equal(reader.calls.reloads, 0);
  const startup = openPage();
  startup.focus({ matches: () => false, hasAttribute: () => false }); // main reading area
  startup.focus({ matches: () => true, hasAttribute: (key) => key === 'data-startup-focus' });
  startup.change();
  assert.equal(startup.calls.reloads, 1);
});

test('modules from an already open book can link their update imports across activation', async () => {
  const oldImports = [
    `import { controllerChange } from '${new URL('js/sw-update.js', app)}';`,
    `import { h, clear, toast, showUpdate } from '${new URL('js/ui.js', app)}';`,
  ].join('\n');
  await import(`data:text/javascript,${encodeURIComponent(oldImports)}`);
});
