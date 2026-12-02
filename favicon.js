// Ward local patch: site logos from the browser's own favicon cache (the `favicon` permission and
// chrome-extension://<id>/_favicon/), so nothing leaves the browser. Used by the popup (popup.js) and, for the menu under
// login fields, by background.js, which sends the bytes to menu.js. The page itself never gets _favicon: making it
// web-accessible would let any page probe the browsing history.
//
// Only sites visited in this browser have a logo. For any other the browser answers with its default globe, which is
// recognised by its bytes and means "no logo": the caller keeps its letter avatar.
import * as bw from './bw.js';

const results = new Map(); // `${size} ${pageUrl}` -> { at, p: Promise<logo | null> }
const globes = new Map(); // size -> Promise<the default globe's bytes | null>
const MISS_TTL = 60e3; // a site without a logo now may get one once visited: ask again after a minute

async function fetchIcon(pageUrl, size) {
  const r = await fetch(chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=${size}`));
  if (!r.ok) return null;
  const blob = await r.blob();
  return { blob, bytes: new Uint8Array(await blob.arrayBuffer()) };
}
const sameBytes = (a, b) => a.length === b.length && a.every((x, n) => x === b[n]);

// How bright the logo's drawn pixels are: 'light' (GitHub's white octocat), 'dark' or 'mid'. A solid square icon
// (Wikipedia's W on white) brings its own background: 'mid'. The CSS gives a light logo a dark tile in the light theme
// and a dark logo a white tile in the dark theme.
async function tone(blob) {
  const bmp = await createImageBitmap(blob), c = new OffscreenCanvas(16, 16).getContext('2d');
  c.drawImage(bmp, 0, 0, 16, 16);
  const px = c.getImageData(0, 0, 16, 16).data;
  let sum = 0, n = 0;
  for (let k = 0; k < px.length; k += 4) {
    if (px[k + 3] < 128) continue;
    sum += (0.2126 * px[k] + 0.7152 * px[k + 1] + 0.0722 * px[k + 2]) / 255;
    n++;
  }
  if (n > 0.85 * 256) return 'mid';
  const lum = n ? sum / n : 0.5;
  return lum > 0.7 ? 'light' : lum < 0.3 ? 'dark' : 'mid';
}

// The logo for a page: { blob, bytes, tone } or null. The browser looks icons up by host, so a login saved on
// accounts.example.com that was never visited there tries example.com and www.example.com next.
export function logo(pageUrl, size = 32) {
  const key = `${size} ${pageUrl}`, hit = results.get(key);
  if (hit && (hit.ok || Date.now() - hit.at < MISS_TTL)) return hit.p;
  if (!globes.has(size)) globes.set(size, fetchIcon('https://ward-no-icon.invalid/', size).then((d) => d?.bytes || null, () => null));
  const entry = { at: Date.now(), ok: false };
  entry.p = (async () => {
    const globe = await globes.get(size);
    if (!globe) return null;
    const site = bw.baseDomain(new URL(pageUrl).hostname);
    for (const u of new Set([pageUrl, `https://${site}/`, `https://www.${site}/`])) {
      const icon = await fetchIcon(u, size).catch(() => null);
      if (icon && !sameBytes(icon.bytes, globe)) {
        entry.ok = true;
        return { ...icon, tone: await tone(icon.blob).catch(() => 'mid') };
      }
    }
    return null;
  })().catch(() => null);
  results.set(key, entry);
  return entry.p;
}

// The first http(s) URL saved with a login (a schemeless one as https), or null.
export function loginUrl(i) {
  for (const u of i?.uris || []) {
    try {
      const url = new URL(/^[a-z][\w+.-]*:\/\//i.test(u) ? u : `https://${u}`);
      if ((url.protocol === 'https:' || url.protocol === 'http:') && url.hostname) return url.href;
    } catch {}
  }
  return null;
}
