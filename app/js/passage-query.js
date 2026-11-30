// The query of a passage link: #/p/N?d=<draw id> and at most one item to open over the passage.
// Pure; the router and the Library export both use it.

const KEY = { n: 'note', s: 'story', a: 'art', e: 'echo', w: 'wing' };
const PARAM = Object.fromEntries(Object.entries(KEY).map(([k, v]) => [v, k]));

function decode(s) {
  try { return decodeURIComponent(s); } catch { return null; }
}

/** "d=…&n=…" (a leading ? is fine) -> { d, item: { kind: 'note'|'story'|'art'|'echo'|'wing', id } | null }. */
export function passageQuery(str) {
  const out = { d: null, item: null };
  for (const part of String(str || '').replace(/^\?/, '').split('&')) {
    const at = part.indexOf('=');
    if (at < 1) continue;
    const key = part.slice(0, at);
    const val = decode(part.slice(at + 1));
    if (!val) continue;
    if (key === 'd') { if (!out.d && /^[\w-]+$/.test(val)) out.d = val; continue; }
    const kind = KEY[key];
    if (!kind || out.item) continue;
    if (kind === 'wing' && !/^\d+$/.test(val)) continue;
    out.item = { kind, id: val };
  }
  return out;
}

/** The query text for one item, ids encoded: { kind: 'note', id: 'a b' } -> "n=a%20b". */
export const passageItemQuery = ({ kind, id }) => `${PARAM[kind]}=${encodeURIComponent(id)}`;

/** True when `id` names an own entry of a plain object, or a valid index of an array. "__proto__" and "constructor" name nothing. */
export function hasItem(data, id) {
  if (!data || typeof data !== 'object') return false;
  if (Array.isArray(data)) return /^(0|[1-9]\d*)$/.test(id) && Number(id) < data.length;
  return Object.hasOwn(data, id);
}

/** True when `hash` is a passage address for passage n, with or without a zero ("#/p/08?…" is passage 8) and with a query. */
export const isPassageHash = (hash, n) => new RegExp(`^#/p/0?${n}\\?`).test(hash);
