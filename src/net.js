export const UA = 'found-pet-checker/0.1';
const MAX_BYTES = 12_000_000;
/** How a page asks for its data. */
export const JSON_ONLY = 'application/json';
export const sleep = ms => new Promise(ok => setTimeout(ok, ms));

/** Listings and recipes come from outside: only public https websites may be contacted. */
export function publicUrl(value, base) {
  let u;
  try { u = new URL(value, base); } catch { return null; }
  const host = u.hostname;
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  if (!/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/i.test(host) || /\.(local|localhost|internal|lan|home|arpa)$/i.test(host)) return null;
  return u.href;
}

/** Polite download: waits and tries again when a website says it is busy. */
export async function get(url, type = 'text', { lang = 'en', tries = 4, waitMs = 5000, timeoutMs = 40_000, accept } = {}) {
  for (let n = 1, hops = 0; ;) {
    if (!publicUrl(url)) throw new Error('address refused');
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept-Language': lang, ...(accept ? { Accept: accept } : {}) },
      redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
    });
    const next = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (next) {
      if (++hops > 5) throw new Error('too many redirects');
      url = new URL(next, url).href;
      continue;
    }
    if ((res.status === 503 || res.status === 429) && n < tries) {
      const asked = Number(res.headers.get('retry-after')) * 1000 || 0;
      if (asked > 60_000) throw new Error(`HTTP ${res.status}`);
      await sleep(Math.max(asked, waitMs * n++));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('too large');
    return type === 'bytes' ? new Uint8Array(await res.arrayBuffer()) : res[type]();
  }
}
