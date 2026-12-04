// @ts-check
/**
 * Bundles: a folder of small text files (the .rad patterns, the .inst sounds) as one file,
 * <folder>/bundle.json = [{ file, text }, ...], so the site needs one request instead of
 * hundreds. The files stay the source: serve.py and tools/bundle.py write the bundle from
 * them (a test checks it matches). Without a bundle, each file in <folder>/index.txt is
 * fetched, as before.
 */

/**
 * Every file's text: from the bundle if there is one, else one by one from the index
 * (12 at a time). onProgress(done, total) as they arrive.
 * @param {string} base the folder, with a trailing '/'
 * @param {{ onProgress?: ((done: number, total: number) => void) | null, fresh?: boolean }} [opts]
 *   fresh: always ask the server whether it changed (the local server's edits must show at
 *   once); unchanged, the browser's copy is used, not downloaded again
 * @returns {Promise<Array<{ file: string, text: string | null }>>} text null if it failed
 */
export async function loadTexts(base, { onProgress = null, fresh = false } = {}) {
  /** @type {RequestInit} */
  const init = fresh ? { cache: 'no-cache' } : {};
  try {
    const res = await fetch(base + 'bundle.json', init);
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list)) {
        if (onProgress) onProgress(list.length, list.length);
        return list.map((x) => ({ file: String(x.file), text: typeof x.text === 'string' ? x.text : null }));
      }
    }
  } catch (e) { /* no bundle: one by one */ }
  const index = await (await fetch(base + 'index.txt', init)).text();
  const files = index.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  /** @type {Array<{ file: string, text: string | null }>} */
  const out = files.map((file) => ({ file, text: null }));
  let done = 0, next = 0;
  const worker = async () => {
    while (next < files.length) {
      const k = next++;
      try {
        const r = await fetch(base + files[k], init);
        if (r.ok) out[k].text = await r.text();
      } catch (e) { /* stays null */ }
      if (onProgress) onProgress(++done, files.length);
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
  return out;
}
