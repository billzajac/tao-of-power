// The build in the footer: the commit this copy of the site came from, linked to it on GitHub. A deploy writes
// /build.json ({ sha }); development has none, and then the footer shows no build. The reading apps' service
// worker keeps build.json with the copy it runs, so the footer names the version on screen.
// The same bytes in each reading app and in the Library site (drift tests). It imports nothing.

/** The commit to show from a build.json body, or null. Pure. */
export function buildSha(b) {
  return typeof b?.sha === 'string' && /^[0-9a-f]{7,40}$/.test(b.sha) ? b.sha : null;
}

/** Fill each [data-build] element (data-repo: the GitHub repository URL) with "· Build <short sha>". */
export async function showBuild(doc = document) {
  const slots = [...doc.querySelectorAll('[data-build]')];
  if (!slots.length) return;
  let sha = null;
  try { const r = await fetch('/build.json'); if (r.ok) sha = buildSha(await r.json()); } catch { /* offline, or no build */ }
  if (!sha) return;
  for (const s of slots) {
    const a = doc.createElement('a');
    a.href = `${s.dataset.repo}/commit/${sha}`;
    a.rel = 'noopener noreferrer';
    a.textContent = sha.slice(0, 7);
    a.title = `The commit this copy was built from: ${sha}`;
    s.textContent = ' · Build ';
    s.append(a);
    s.hidden = false;
  }
}
