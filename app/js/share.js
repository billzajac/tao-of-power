// Share the current page, and add the app to the phone's home screen: the small Share button at the top
// right (share-menu.js, the same file as the Library's and the Yi Jing app's).
import { h } from './ui.js';
import { track } from './track.js';
import { mountShareMenu } from './share-menu.js';

export { installMode } from './share-menu.js';

const SITE = 'Tao Te Ching · Tao of Power';

/** What to share for a page. A passage link drops the private draw id (?d=…). */
export function shareTarget(href) {
  const u = new URL(href);
  if (u.origin === 'https://tao.tensor.group') u.hostname = 'tao.windupworkshop.com';
  const hash = u.hash || '#/';
  const m = hash.match(/^#\/p\/(\d{1,2})/);
  u.hash = m ? `#/p/${m[1]}` : hash;
  const url = u.hash === '#/' ? `${u.origin}${u.pathname}` : u.href;
  const title = m ? `Tao Te Ching, passage ${m[1]}` : SITE;
  const text = m
    ? `Passage ${m[1]} of the Tao Te Ching, with notes on the Chinese.`
    : 'Draw a passage of the Tao Te Ching, read it slowly, and write what arises.';
  return { title, text, url, path: m ? `/p/${m[1]}` : (hash.slice(1).split('?')[0] || '/') };
}

const b = (t) => h('b', { text: t });
const after = () => h('p', {}, 'The icon opens the Tao Te Ching full screen, and it works offline. It keeps its own journal: on the Journal page there, tap ', b('Turn on sync'), ', then ', b('Sign in with passkey'), '.');

/** Put the Share button in its slot in the top bar. Call once, early, so the browser's install offer is not lost. */
export function initShare() {
  mountShareMenu(document.getElementById('share-slot'), {
    url: () => shareTarget(location.href).url, // a passage link drops the private draw id
    title: () => shareTarget(location.href).title,
    after,
    onEvent: (name, detail) => track(name, name === 'share' ? shareTarget(location.href).path : detail),
  });
}
