// English line → Chinese clauses, for the passage page's "show this line in the Chinese" (a tap on a rendering
// line). Build: scripts/build-zh-lines.mjs writes app/data/zh-lines.json; check: scripts/check-content.mjs. Pure.
//
// A draft by a monotone match: each rendering line gets an anchor clause, and anchors never go back (a clause
// may serve two lines). A line scores against a clause by Han characters in its note titles (+3 each), and by its
// English words found in the clause's glosses (+1.5 each), less a penalty for distance from its proportional place
// (4) and for sharing the previous line's anchor (2). A clause no line anchors goes to the neighbour line that
// matches it better (the next one on a tie). scripts/zh-lines-overrides.json wins over the draft.
import { createHash } from 'node:crypto';
import { parseMarked, isHan, zhClauses, passageChars } from '../app/js/markup.js';

const STOP = new Set('the a an and of to in is it its as be that this not with for by on at or so are was from one all what who they them their his her she he you your we us our no can but if then there when'.split(' '));
const stem = (w) => w.toLowerCase().replace(/[’']/g, '').replace(/(ing|ed|es|s|ly)$/, '');
const words = (s) => (String(s).match(/[A-Za-z’']+/g) || []).map(stem).filter((w) => w.length > 2 && !STOP.has(w));

/** The hash that names what an alignment was made from: the rendering and the clauses. */
export function alignHash(rendering, clauses) {
  return createHash('sha256').update(JSON.stringify({ r: rendering, c: clauses.map((c) => c.text) })).digest('hex').slice(0, 16);
}

/**
 * p: the passage file. segments: its Chinese (segmentsFor). lex: the lexicon (senses, def), for the stressed
 * characters. overrides: { "<line>": [from, to] | null }. Returns { hash, lines, weak }: lines[i] is null for a gap
 * line, else { c: [from, to], hot: [passageChars index, …] }; weak lists the lines matched by place alone.
 */
export function alignPassage(p, segments, lex = {}, overrides = {}) {
  const C = zhClauses(segments);
  const chars = passageChars(segments);
  const gloss = (ci) => { const c = chars[ci]; return p.zh?.[c.seg]?.gloss?.[String(c.k)] || ''; };
  const lines = p.rendering.map((l, i) => ({ i, l })).filter((x) => x.l.trim());
  const L = lines.length, N = C.length;
  const out = { hash: alignHash(p.rendering, C), lines: p.rendering.map(() => null), weak: [] };
  if (!L || !N) return out;
  const feat = lines.map(({ l }) => {
    const han = new Set();
    const segs = parseMarked(l);
    for (const s of segs) {
      const t = s.note && p.notes?.[s.note]?.title;
      for (const c of `${t || ''}${s.text}`) if (isHan(c)) han.add(c);
    }
    return { han, words: new Set(words(segs.map((s) => s.text).join(' '))) };
  });
  const cw = C.map((c) => {
    const g = [];
    for (let k = 0; k < c.text.length; k++) g.push(gloss(c.first + k));
    return { set: new Set(c.text), gw: new Set(words(g.join(' '))) };
  });
  const raw = (i, j) => {
    let s = 0;
    for (const h of feat[i].han) if (cw[j].set.has(h)) s += 3;
    for (const w of feat[i].words) if (cw[j].gw.has(w)) s += 1.5;
    return s;
  };
  const sc = (i, j) => raw(i, j) - 4 * Math.abs((j + 0.5) / N - (i + 0.5) / L);
  const dp = Array.from({ length: L }, () => Array(N).fill(-Infinity));
  const bk = Array.from({ length: L }, () => Array(N).fill(0));
  for (let j = 0; j < N; j++) dp[0][j] = sc(0, j) - 0.5 * j;
  for (let i = 1; i < L; i++) {
    let best = -Infinity, bj = 0;
    for (let j = 0; j < N; j++) {
      let v = best, b = bj;
      const same = dp[i - 1][j] - 2;
      if (same > v) { v = same; b = j; }
      dp[i][j] = v + sc(i, j);
      bk[i][j] = b;
      if (dp[i - 1][j] > best) { best = dp[i - 1][j]; bj = j; }
    }
  }
  let j = 0;
  for (let k = 1; k < N; k++) if (dp[L - 1][k] - 0.5 * (N - 1 - k) > dp[L - 1][j] - 0.5 * (N - 1 - j)) j = k;
  const a = Array(L);
  for (let i = L - 1; i >= 0; i--) { a[i] = j; j = bk[i][j]; }
  const own = lines.map((_, i) => [a[i], a[i]]);
  for (let c = 0; c < N; c++) {
    if (a.includes(c)) continue;
    let prev = -1;
    for (let i = 0; i < L; i++) if (a[i] < c) prev = i;
    const next = prev + 1 < L ? prev + 1 : -1;
    const pick = prev < 0 ? next : next >= 0 && raw(next, c) >= raw(prev, c) ? next : prev;
    own[pick][0] = Math.min(own[pick][0], c);
    own[pick][1] = Math.max(own[pick][1], c);
  }
  lines.forEach(({ i }, li) => {
    const o = Object.prototype.hasOwnProperty.call(overrides, String(i)) ? overrides[String(i)] : undefined;
    const range = o === undefined ? own[li] : o;
    if (range === null) return;
    const [from, to] = range;
    if (o === undefined && raw(li, a[li]) === 0) out.weak.push(i);
    // Stressed characters: a word of the line in the character's gloss, senses, or dictionary entry.
    const hot = [];
    for (let c = from; c <= to; c++) {
      for (let k = 0; k < C[c].text.length; k++) {
        const ci = C[c].first + k;
        const e = lex[chars[ci].ch] || {};
        const known = new Set(words([gloss(ci), ...(e.senses || []), e.def || ''].join(' ')));
        if ([...feat[li].words].some((w) => known.has(w))) hot.push(ci);
      }
    }
    out.lines[i] = { c: [from, to], hot };
  });
  return out;
}
