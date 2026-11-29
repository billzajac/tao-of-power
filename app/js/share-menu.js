// A small Share button for the top right of a page. It opens a menu: "Share this page" (the phone's share
// sheet, or copy the link) and "Add to Home Screen" (the browser's own offer, or steps for iPhone and Android).
// One copy of this file lives in each reading site (the Library and each book's app): keep the copies alike.
// No dependencies, no inline styles (the apps' CSP forbids them): each site styles .share-menu in its CSS.
//
//   mountShareMenu(slot, { url, title, after, onEvent })
//     url()   → the link to share (default: this page without its hash)
//     title() → the share title (default: document.title)
//     after() → nodes shown under the iPhone steps (what the icon opens), or null
//     onEvent(name, detail) → optional, for analytics ('share' | 'install')

/** Which help a browser needs: 'installed', 'prompt', 'ios-brave', 'ios', 'menu', or 'hidden' (a computer). */
export function installMode({ standalone, canPrompt, ua = '', platform = '', touch = 0, brave = false, coarse = false }) {
  if (standalone) return 'installed';
  if (canPrompt) return 'prompt';
  const ios = /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && touch > 1);
  if (ios) return brave ? 'ios-brave' : 'ios'; // Brave on iPhone has no Add to Home Screen (late 2026)
  return coarse ? 'menu' : 'hidden';
}

const SVGNS = 'http://www.w3.org/2000/svg';
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids.flat()) if (k != null) e.append(k);
  return e;
}
/** The share button's glyph: three linked dots. (The square with an arrow looked like a small house at this size.) */
function nodes(size) {
  const svg = document.createElementNS(SVGNS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', class: 'share-glyph' })) svg.setAttribute(k, v);
  for (const [cx, cy] of [[18, 5], [6, 12], [18, 19]]) {
    const c = document.createElementNS(SVGNS, 'circle');
    for (const [k, v] of Object.entries({ cx, cy, r: 2.6, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8 })) c.setAttribute(k, v);
    svg.append(c);
  }
  const p = document.createElementNS(SVGNS, 'path');
  for (const [k, v] of Object.entries({ d: 'M8.3 10.8l7.4-4.4M8.3 13.2l7.4 4.4', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' })) p.setAttribute(k, v);
  svg.append(p);
  return svg;
}
/** The iPhone Share glyph (a square with an arrow up), used in the steps so it matches the browser's button. */
function glyph(size) {
  const svg = document.createElementNS(SVGNS, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true', class: 'share-glyph' })) svg.setAttribute(k, v);
  const p = document.createElementNS(SVGNS, 'path');
  for (const [k, v] of Object.entries({ d: 'M8 9H6v12h12V9h-2M12 3v12M8 7l4-4 4 4', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) p.setAttribute(k, v);
  svg.append(p);
  return svg;
}

let deferred = null;
let installed = false;
if (typeof addEventListener === 'function') { // not in Node, where the tests import installMode
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; });
  addEventListener('appinstalled', () => { deferred = null; installed = true; });
}

function currentMode() {
  let standalone = installed;
  try { standalone ||= matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch { /* old browser */ }
  return installMode({ standalone, canPrompt: !!deferred, ua: navigator.userAgent, platform: navigator.platform,
    touch: navigator.maxTouchPoints || 0, brave: !!navigator.brave, coarse: matchMedia('(pointer: coarse)').matches });
}

const b = (t) => el('b', { text: t });
function hint(mode, after) {
  const tail = after ? after() : null;
  if (mode === 'ios-brave') {
    return [el('p', { text: 'Brave on iPhone can’t add pages to the Home Screen yet. Safari can:' }),
      el('ol', {}, el('li', {}, 'Tap Share ', glyph(15), ' beside the address bar, then ', b('Open in Safari'), '.'),
        el('li', {}, 'In Safari, tap Share ', glyph(15), ', then ', b('Add to Home Screen'), ', then ', b('Add'), '.')), tail];
  }
  if (mode === 'ios') {
    return [el('ol', {}, el('li', {}, 'Tap your browser’s Share button ', glyph(15), ': at the bottom of the screen, beside the address bar, or in the ••• menu.'),
      el('li', {}, 'Tap ', b('Add to Home Screen'), ', then ', b('Add'), '.')),
    el('p', { text: 'No Add to Home Screen? Open this page in Safari and try there.' }), tail];
  }
  if (mode === 'menu') return [el('p', {}, 'Open your browser menu (⋮), then tap ', b('Add to Home screen'), ' or ', b('Install app'), '.'), tail];
  return [];
}

export function mountShareMenu(slot, { url = () => location.href.split('#')[0], title = () => document.title, after = null, onEvent = () => {} } = {}) {
  if (!slot) return;
  const id = `share-menu-${Math.random().toString(36).slice(2, 8)}`;
  const toggle = el('button', { type: 'button', class: 'share-toggle', 'aria-label': 'Share or add to Home Screen', 'aria-expanded': 'false', 'aria-controls': id }, nodes(20));
  const shareItem = el('button', { type: 'button', class: 'share-item', text: 'Share this page' });
  const addItem = el('button', { type: 'button', class: 'share-item', 'aria-expanded': 'false', text: 'Add to Home Screen' });
  const help = el('div', { class: 'share-help', hidden: true });
  const status = el('span', { class: 'share-status', role: 'status' });
  const menu = el('div', { class: 'share-pop', id, hidden: true }, shareItem, addItem, help, status);
  slot.replaceChildren(el('div', { class: 'share-menu' }, toggle, menu));

  const open = (on) => {
    menu.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
    if (on) {
      const m = currentMode();
      addItem.hidden = m === 'installed' || m === 'hidden';
      help.hidden = true;
      addItem.setAttribute('aria-expanded', 'false');
      shareItem.focus();
    }
  };
  toggle.addEventListener('click', () => open(menu.hidden));
  document.addEventListener('click', (e) => { if (!menu.hidden && !slot.contains(e.target)) open(false); });
  slot.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { open(false); toggle.focus(); } });
  addEventListener('hashchange', () => { if (!menu.hidden) open(false); }); // a page change inside the app

  let timer = 0;
  const say = (t) => { status.textContent = t; clearTimeout(timer); timer = setTimeout(() => { status.textContent = ''; }, 2500); };
  shareItem.addEventListener('click', async () => {
    const link = url();
    if (navigator.share) {
      try { await navigator.share({ title: title(), url: link }); onEvent('share'); open(false); return; } catch (e) { if (e?.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(link); onEvent('share'); say('Link copied.'); } catch { say(`Copy this link: ${link}`); }
  });
  addItem.addEventListener('click', async () => {
    const m = currentMode();
    if (m === 'prompt' && deferred) {
      const e = deferred;
      deferred = null;
      open(false);
      e.prompt();
      const choice = await e.userChoice.catch(() => null);
      onEvent('install', choice?.outcome || 'prompt');
      return;
    }
    if (help.hidden) help.replaceChildren(...hint(m, after).filter(Boolean));
    help.hidden = !help.hidden;
    addItem.setAttribute('aria-expanded', String(!help.hidden));
    if (!help.hidden) onEvent('install', m);
  });
}
