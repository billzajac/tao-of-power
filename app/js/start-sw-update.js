// Run in the head, before the app can accept input or await its data.
(() => {
  const sw = navigator.serviceWorker;
  if (!sw || location.protocol !== 'https:') return;

  const controller = sw.controller;
  const fresh = performance.getEntriesByType('navigation')[0]?.type !== 'back_forward';
  // Consume the marker on the single reload we initiated, preserving the book's history state.
  const followingUpdate = history.state?.bookUpdateReload === true;
  if (followingUpdate) history.replaceState(history.state.previous, '');

  const startupMs = 3000;
  if (controller && fresh && !followingUpdate && document.visibilityState === 'visible' &&
      navigator.onLine && performance.now() < startupMs) {
    const startUrl = location.href;
    const guard = new AbortController();
    const stop = () => guard.abort();
    const options = { capture: true, passive: true, signal: guard.signal };
    // Layout can scroll during startup. Wheel, touch, pointer and key events capture reader input.
    for (const name of ['pointerdown', 'touchstart', 'keydown', 'wheel', 'click', 'beforeinput', 'compositionstart', 'input',
      'play', 'tao:sound', 'tao:listen', 'hashchange', 'popstate', 'pagehide', 'offline']) {
      addEventListener(name, stop, options);
    }
    addEventListener('focusin', ({ target }) => {
      if (target?.matches?.('a[href], button, input, select, textarea, [contenteditable], [tabindex]:not([tabindex="-1"])') &&
          !target.hasAttribute('data-startup-focus')) stop();
    }, options);
    addEventListener('pageshow', (event) => { if (event.persisted) stop(); }, options);
    document.addEventListener('visibilitychange', stop, options);
    setTimeout(stop, startupMs - performance.now());
    sw.addEventListener('controllerchange', () => {
      if (!sw.controller || sw.controller === controller) return;
      stop();
      if (performance.now() >= startupMs || navigator.userActivation?.hasBeenActive ||
          document.visibilityState !== 'visible' || !navigator.onLine || location.href !== startUrl) return;
      history.replaceState({ bookUpdateReload: true, previous: history.state }, '');
      location.reload();
    }, options);
  }

  sw.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
    if (!controller) return; // first installation takes control on its own
    // Older releases wait for this message. Installation must finish before they can take over.
    const activateWaiting = () => reg.waiting?.postMessage('skipWaiting');
    const watchInstalling = () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => { if (worker.state === 'installed') activateWaiting(); });
    };
    reg.addEventListener('updatefound', watchInstalling);
    watchInstalling();
    activateWaiting();
    if (fresh && navigator.onLine && !reg.installing) return reg.update();
  }).catch(() => {}); // a later open retries; the installed copy remains usable offline
})();
