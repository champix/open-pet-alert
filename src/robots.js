import { get } from './net.js';

/** What robots.txt asks of every program. The longest rule wins. */
export function allowed(robots, url) {
  const { pathname, search: query } = new URL(url), target = pathname + query;
  let mine = false, before = '', best = { length: -1, ok: true };
  for (const line of robots.split(/\r?\n/)) {
    const [, key, value] = line.replace(/#.*/, '').match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/) ?? [];
    if (!key) continue;
    const k = key.toLowerCase();
    if (k === 'user-agent') mine = value === '*' || (before === k && mine);
    else if (mine && value && (k === 'allow' || k === 'disallow')) {
      const re = new RegExp(`^${value.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\$(?!$)/g, '\\$')}`);
      if (re.test(target) && (value.length > best.length || (value.length === best.length && k === 'allow'))) best = { length: value.length, ok: k === 'allow' };
    }
    before = k;
  }
  return best.ok;
}

/** Tells whether robots.txt lets programs open an address. Each file is read once. */
export function guard() {
  const rules = new Map();
  return async url => {
    const { origin } = new URL(url);
    if (!rules.has(origin)) rules.set(origin, get(`${origin}/robots.txt`, 'text', { tries: 1, timeoutMs: 15_000 }).then(t => (/^\s*</.test(t) ? '' : t)).catch(e => (/HTTP (401|403|5\d\d)/.test(e.message) ? 'User-agent: *\nDisallow: /' : '')));
    return allowed(await rules.get(origin), url);
  };
}
