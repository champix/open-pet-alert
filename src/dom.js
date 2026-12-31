// A page as a tree, just enough to look for what repeats itself. Reading the listings stays the job of recipes.js.
import { decode, INLINE } from './recipes.js';

const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));
// Tags whose end is often left out: a new one closes the one before.
const CLOSES = { li: ['li'], tr: ['tr', 'td', 'th'], td: ['td', 'th'], th: ['td', 'th'], option: ['option'], dt: ['dt', 'dd'], dd: ['dt', 'dd'], p: ['p'] };
const WALLS = new Set(['table', 'ul', 'ol', 'dl', 'select', 'body', 'html']);

export function tree(html) {
  const root = { tag: '', attrs: {}, cls: [], kids: [], up: null, n: 1 }, clean = html.slice(0, 6_000_000).replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|svg|noscript|template|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  let at = root, order = 0;
  for (const m of clean.matchAll(/<(\/?)([a-z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|([^<]+)|</gi)) {
    if (m[4]) { at.kids.push(m[4]); continue; }
    const tag = m[2]?.toLowerCase();
    if (!tag) continue;
    if (m[1]) {
      for (let up = at; up; up = up.up) { if (up.tag === tag) { at = up.up; break; } if (WALLS.has(up.tag) && !WALLS.has(tag)) break; }
      continue;
    }
    for (let up = at; CLOSES[tag] && up && !WALLS.has(up.tag); up = up.up) if (CLOSES[tag].includes(up.tag)) at = up.up;
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) attrs[a[1].toLowerCase()] ??= decode(a[2] ?? a[3] ?? a[4] ?? '');
    const node = { tag, attrs, cls: (attrs.class ?? '').split(/\s+/).filter(c => /^[a-z_][\w-]*$/i.test(c)), kids: [], up: at, n: at.kids.filter(k => k.tag).length + 1, order: order++ };
    at.kids.push(node);
    if (!VOID.has(tag)) at = node; // even <div/>: in a web page, that is an opening tag
  }
  return root;
}

export const raw = node => (typeof node === 'string' ? node : node.kids.map(k => (k.tag && !INLINE.has(k.tag) ? ` ${raw(k)} ` : raw(k))).join(''));
export const textOf = node => decode(raw(node)).replace(/\s+/g, ' ').trim();
/** Everything inside, in the order of the page. */
export function* inside(node) { for (const k of node.kids) if (k.tag) { yield k; yield* inside(k); } }
export const first = (node, tag) => { for (const k of inside(node)) if (k.tag === tag) return k; return null; };
