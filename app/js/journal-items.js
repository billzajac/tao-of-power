// The journal as the journal browser's items (journal-browser.js). Pure: the Journal page and the tests use it.
// text: what words search reads (the entry, its question, the words of the block it sits beside, the passage
// title); meaningText: the reader's own words only, for meaning search.

/** Kinds the Journal page filters by: computed from fields an entry already has. */
export const KINDS = [
  { id: 'margin', label: 'Margin notes' },
  { id: 'question', label: 'Answers a question' },
  { id: 'draw', label: 'From a draw' },
];

/**
 * @param {{ entries: object[] }} journal
 * @param {{ passages?: Record<number, { title?: string }> }} [idx]  index.json, for passage titles
 */
export function toItems(journal, idx = null) {
  return journal.entries.map((e) => {
    const tags = [];
    if (e.at) tags.push('margin');
    if (e.q?.claim) tags.push('question');
    if (e.drawId) tags.push('draw');
    const title = idx?.passages?.[e.passage]?.title || '';
    return {
      id: e.id,
      time: e.createdAt,
      rev: e.updatedAt,
      units: [e.passage],
      tags,
      text: [e.text, e.q?.claim, e.at?.snip, title].filter(Boolean).join('\n'),
      meaningText: e.text,
      src: e,
    };
  });
}

/** The 81 passages as the browser's units: the number on the button, "19 · Title" for its label. */
export function passageUnits(idx) {
  return Array.from({ length: 81 }, (_, i) => {
    const n = i + 1;
    const title = idx?.passages?.[n]?.title;
    return { id: n, short: String(n), label: title ? `${n} · ${title}` : `Passage ${n}` };
  });
}
