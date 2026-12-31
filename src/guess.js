// Recipes written without any AI. A list repeats the same block for each animal: this looks for the blocks that repeat, and for
// what in them behaves like a link, a photo, a date, a town, and the words for cat, dog, found and lost. Only proposals:
// adapters.js runs each one on the real website, with the same tests as those of the AI.
import { first, inside, textOf, tree } from './dom.js';
import { LEXICON, lexicon } from './lexicon.js';
import { publicUrl } from './net.js';
import { bare, cutOut, hasWord, parseDate, town } from './recipes.js';

const MOST_ITEMS = 40;
const share = (list, ok) => (list.length ? list.filter(ok).length / list.length : 0);
const distinct = list => new Set(list.filter(Boolean)).size;
const hostOf = url => new URL(url).hostname.replace(/^www\./, '');

// "Lost and found" says neither.
const BOTH = Object.values(LEXICON).map(l => [l.lost, l.found].map(w => w.split(' ').join('|'))).map(([l, f]) => `(?:${l})[\\s_-]*(?:&amp;|&|and|et|und|en|y|e|i|och|og|ja|/|\\+|,|or|ou|oder|of|o)?[\\s_-]*(?:${f})|(?:${f})[\\s_-]*(?:&|and|et|und|en|y|e|i|och|og|ja|/|\\+|,|or|ou|oder|of|o)?[\\s_-]*(?:${l})`);
const NEITHER = new RegExp(`(?<![a-z])(?:${BOTH.join('|')})(?![a-z])`, 'g');
const plain = s => bare(String(s ?? '')).replace(NEITHER, ' ');
const says = (value, one, other) => { const v = plain(value), a = hasWord(v, one), b = hasWord(v, other); return a === b ? (a ? 'both' : '') : a ? 'one' : 'other'; };
/** What a text says: found or lost, cat or dog. */
export const state = (value, words) => ({ one: 'found', other: 'lost' })[says(value, words.found, words.lost)] ?? '';
export const animal = (value, words) => ({ one: 'cat', other: 'dog' })[says(value, words.cat, words.dog)] ?? '';

/** The languages a page may be written in. */
export function languages(html, spoken) {
  const own = html.match(/<html\b[^>]*\blang=["']?([a-z]{2})/i)?.[1]?.toLowerCase();
  return [...new Set([own && own !== 'en' ? own : null, spoken, own, 'en'])].filter(l => LEXICON[l]);
}

const attrsOf = { a: ['href'], img: ['src', 'data-src', 'data-original', 'data-lazy-src', 'data-lazy', 'alt'], time: ['datetime'], source: [], '*': ['style', 'title', 'data-href', 'data-url', 'data-link', 'data-bg', 'data-background-image', 'data-date', 'data-src', 'content', 'aria-label'] };
/** The ways to point at an element inside its block. */
function pointers(node, item) {
  const out = node.cls.slice(0, 6).map(c => `${node.tag}.${c}`);
  if (node.attrs.itemprop && /^[\w-]+$/.test(node.attrs.itemprop)) out.push(`[itemprop="${node.attrs.itemprop}"]`);
  if (node.attrs['data-testid'] && /^[\w-]+$/.test(node.attrs['data-testid'])) out.push(`[data-testid="${node.attrs['data-testid']}"]`);
  const up = node.up !== item && node.up?.cls[0];
  if (!node.cls.length && up) out.push(`${node.up.tag}.${up} ${node.tag}`);
  // Lines that look the same are told apart by their position.
  if (node.up.kids.some(k => k !== node && k.tag === node.tag)) out.push(...(up ? [`${node.up.tag}.${up} > ${node.tag}:nth-child(${node.n})`] : []), `${node.tag}:nth-child(${node.n})`);
  return [...out, node.tag];
}

/** What each pointer reads in each block, exactly as a recipe would: Map(key → [value per block]). A key is "pointer@attribute", or "pointer" for a text. */
export function columns(items) {
  const all = new Map(), put = (key, i, value) => { if (!all.has(key)) all.set(key, Array(items.length).fill(undefined)); const c = all.get(key); if (c[i] === undefined || (!key.includes('@') && !c[i])) c[i] = value; };
  items.forEach((item, i) => {
    put('', i, textOf(item));
    for (const [k, v] of Object.entries(item.attrs)) if (/^(href|class|title|aria-label|style|data-[\w-]+)$/.test(k)) put(`@${k}`, i, v);
    let n = 0;
    for (const node of inside(item)) {
      if (++n > 250) break;
      const text = textOf(node), found = pointers(node, item);
      for (const p of found) {
        put(p, i, text);
        for (const a of [...attrsOf[node.tag] ?? [], ...attrsOf['*']]) if (node.attrs[a] !== undefined) put(`${p}@${a}`, i, node.attrs[a]); else if (all.has(`${p}@${a}`)) put(`${p}@${a}`, i, '');
      }
    }
  });
  for (const [k, c] of all) if (share(c, v => v) < 0.4) all.delete(k); else all.set(k, c.map(v => v ?? ''));
  return all;
}

const field = key => { const [select, attr] = key.split('@'); return { ...(select ? { select } : {}), ...(attr ? { attr } : {}) }; };
// Between two pointers that read the same: the one that will last, and the simplest.
const lasting = key => (/:nth/.test(key) ? -0.1 : 0) + (/^\w*(@|$)/.test(key) ? -0.02 : 0) - (/\d{3}|[A-Z][a-z]*[A-Z]\w*[A-Z]|css-|sc-/.test(key) ? 0.05 : 0) - key.length / 1000;
const best = list => list.filter(x => x.score > 0).sort((a, b) => b.score - a.score)[0];

const NOT_ANIMAL = /(login|signin|register|share|print|report|contact|comment|favou?rite|whatsapp|\.(jpe?g|png|webp|gif|pdf)$|[?&](page|sort|lang)=)/i;
export function linkOf(cols, url) {
  return best([...cols].filter(([k]) => /@(href|data-href|data-url|data-link)$/.test(k)).map(([key, values]) => {
    const links = values.map(v => (v && !/^(#|javascript|mailto|tel)/i.test(v) ? publicUrl(v, url) : null)).map(l => (l && hostOf(l) === hostOf(url) && l.replace(/#.*/, '') !== url.replace(/#.*/, '') ? l : null));
    const full = share(links, l => l), apart = distinct(links) / Math.max(1, links.filter(Boolean).length);
    if (full < 0.8 || apart < 0.75) return { score: 0 };
    return { key, links, score: full + apart + share(links, l => l && /\d/.test(new URL(l).pathname + new URL(l).search)) * 0.4 - share(links, l => l && NOT_ANIMAL.test(l)) * 1.5 + lasting(key) };
  }));
}

const PICTURE = /\.(jpe?g|png|webp|avif)\b|\/(image|photo|media|upload|storage|cdn)/i, DECOR = /logo|icon|placeholder|no-?(photo|image|picture)|default|avatar-|spacer|blank|\.svg|^data:/i;
export function photoOf(cols, url) {
  return best([...cols].filter(([k]) => /@(src|data-src|data-original|data-lazy-src|data-lazy|style|data-bg|data-background-image)$/.test(k)).map(([key, values]) => {
    const pics = values.map(v => (/@style$/.test(key) ? v.match(/url\(\s*['"]?([^'")]+)/)?.[1] ?? '' : v)).map(v => (v && !DECOR.test(v) ? publicUrl(v, url) : null));
    const full = share(pics, p => p), apart = distinct(pics) / Math.max(1, pics.filter(Boolean).length);
    if (full < 0.3 || apart < 0.6 || distinct(pics) < Math.min(2, values.length)) return { score: 0 };
    return { key, pics, score: full + apart * 0.5 + share(pics, p => p && PICTURE.test(p)) * 0.5 + (/@data-/.test(key) ? 0.05 : 0) + lasting(key) };
  }));
}

const DAY = 86_400_000;
export function dateOf(cols, langs, country) {
  const tomorrow = new Date(Date.now() + DAY).toISOString().slice(0, 10), old = new Date(Date.now() - 900 * DAY).toISOString().slice(0, 10), found = [];
  for (const [key, values] of cols) {
    if (/@(?!datetime|content|data-date|title)/.test(key) || share(values, v => /\d|yesterday|hier|gestern|ayer|ieri|ontem|gisteren|today|heute|hoy|oggi/i.test(v)) < 0.5) continue;
    for (const order of ['YMD', ...(country === 'US' ? ['MDY', 'DMY'] : ['DMY', 'MDY'])]) for (const lang of [undefined, ...langs]) {
      const days = values.map(v => (v ? parseDate(v, order, lang) : null)), good = share(days, d => d && d <= tomorrow);
      if (good < 0.6) continue;
      // A date of birth, or the wrong order, gives days to come or very old ones.
      const length = values.reduce((n, v) => n + v.length, 0) / values.length;
      found.push({ key, order, lang, days, score: good + share(days, d => d && d >= old && d <= tomorrow) - Math.min(length, 400) / 800 + (/date|time|when|datum|fecha|data/i.test(key) ? 0.1 : 0) - (lang ? 0.01 : 0) - (order === 'MDY' && country !== 'US' ? 0.05 : 0) + lasting(key) });
    }
  }
  return best(found);
}

const PLACE = /loc(ation|alit|alid)?\b|place|city|town|\bort\b|lieu|ville|ciudad|local|plz|address|adress|suburb|region|area|where|zona|zone|barrio|comune|citt|woonplaats|plaats|state|county|marker|map|geo/i;
const LABELS = ['location', 'found location', 'found at', 'found in', 'found near', 'area', 'suburb', 'town', 'city', 'where found', 'where', 'address', 'place', 'lieu', 'ville', 'commune', 'trouvé à', 'trouvée à', 'localisation', 'ort', 'fundort', 'gefunden in', 'stadt', 'plz', 'lugar', 'ciudad', 'localidad', 'municipio', 'zona', 'encontrado en', 'encontrada en', 'luogo', 'comune', 'città', 'trovato a', 'trovata a', 'plaats', 'gevonden in', 'gevonden te', 'woonplaats', 'local', 'cidade', 'concelho', 'encontrado em', 'encontrada em', 'miejscowość', 'miasto', 'lokalita', 'plats', 'sted', 'paikka'];
const JOINTS = [' in ', ' near ', ' at ', ' from ', ' à ', ' en ', ' bei ', ' em ', ' a ', ' te ', ' i ', ' v ', ' w '], ENDS = [' on ', ' date', ' le ', ' am ', ' el ', ' il ', ' op ', ' since ', ' breed', ' species', ' colour', ' color', ' sex', ' gender', ' (', ' - ', ' | ', '. '];
/** Towns said inside a longer text: "Location: Levin Date: 3 May", "Cat found in Levin". */
function hidden(cols, words) {
  const out = [];
  for (const [key, values] of cols) {
    const texts = values.filter(Boolean), length = texts.reduce((n, v) => n + v.length, 0) / Math.max(1, texts.length);
    if (key.includes('@') || texts.length < values.length * 0.6 || length > 900) continue;
    for (const [list, bonus, most] of [[LABELS.map(l => `${l}:`), 0.7, 900], [LABELS.filter(l => l.includes(' ')), 0.5, 200], [['local ', 'location ', 'fundort ', 'lugar ', 'lieu '], 0.4, 120], ...JOINTS.map(j => [[j], 0.1, 140])]) {
      if (length > most) continue;
      const after = list.filter(w => share(texts, v => v.toLowerCase().includes(w.toLowerCase())) > 0.5).sort((a, b) => b.length - a.length).slice(0, 1);
      if (!after.length) continue;
      const until = ENDS.filter(e => texts.some(v => cutOut(v, after).toLowerCase().includes(e))), cutted = values.map(v => cutOut(v, after, until.length ? until : undefined)), good = share(cutted, v => v.length > 2 && v.length < 60 && /^\p{Lu}/u.test(v) && !animal(v, words));
      if (good > 0.6) out.push({ key, after, until: until.length ? until : undefined, values: cutted, score: 0.3 + bonus + good * 0.4 - length / 1500 + lasting(key) });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

/** Texts that may be the town, the likely ones first: their class says so, or they are short and change from one animal to the next. */
export function placesOf(cols, words, title) {
  const seen = new Set([(title?.values ?? []).map(town).join('|')]);
  return [...[...cols].filter(([k]) => k && !k.includes('@')).map(([key, all]) => {
    const values = all.map(town), full = share(values, v => v), texts = values.filter(Boolean), length = texts.reduce((n, v) => n + v.length, 0) / Math.max(1, texts.length);
    if (full < 0.6 || length > 90 || length < 3 || share(texts, v => /\p{Lu}/u.test(v)) < 0.7) return { score: 0 };
    const said = share(texts, v => animal(v, words) || state(v, words)), dates = share(texts, v => !/\p{L}{3}/u.test(v.replace(/\d+/g, '')));
    return { key, values, score: 0.6 + full * 0.2 + (PLACE.test(key) ? 0.8 : 0) + Math.min(distinct(texts) / texts.length, 0.5) - said - dates - length / 200 - (key === title?.key ? 0.3 : 0) + lasting(key) };
  }), ...hidden(cols, words)].filter(p => p.score > 0).sort((a, b) => b.score - a.score).filter(p => { const id = p.values.join('|'); return !seen.has(id) && seen.add(id); }).slice(0, 5);
}

/** Where a town may be said among other things: the title first, then short texts, the whole block, and the address of the animal. */
function sentences(cols, title, link) {
  const seen = new Set(), size = v => v.reduce((n, x) => n + x.length, 0) / v.length;
  return [title?.key, ...[...cols].filter(([k, v]) => k && /@(alt|title|aria-label)$|^[^@]+$/.test(k) && size(v) > 5 && size(v) < 300).sort((a, b) => size(a[1]) - size(b[1])).map(([k]) => k), '', link?.key].filter(k => k !== undefined && cols.has(k))
    .map(key => ({ key, values: cols.get(key) })).filter(t => { const id = t.values.join('|'); return !seen.has(id) && seen.add(id); }).slice(0, 40);
}

export function titleOf(cols, words, date) {
  return best([...cols].filter(([k]) => k && (!k.includes('@') || /@(alt|title|aria-label)$/.test(k))).map(([key, values]) => {
    const full = share(values, v => v), texts = values.filter(Boolean), length = texts.reduce((n, v) => n + v.length, 0) / Math.max(1, texts.length);
    if (full < 0.6 || length < 3 || length > 140) return { score: 0 };
    return { key, values, score: 0.3 + full * 0.4 + (/^h[1-6]\b|\bh[1-6]\b/.test(key) ? 0.6 : 0) + (/title|titre|titel|name|heading|headline|titulo/i.test(key) ? 0.5 : 0) + share(texts, v => animal(v, words)) * 0.4 + share(texts, v => state(v, words)) * 0.2
      + Math.min(distinct(texts) / texts.length, 0.6) - (key === date?.key ? 0.8 : 0) - share(texts, v => !/\p{L}{3}/u.test(v)) - (key.includes('@') ? 0.3 : 0) - length / 400 + lasting(key) };
  }));
}

/** Where to read cat or dog, and found or lost. what: animal or state. */
function saying(cols, words, what) {
  return [...cols].filter(([k]) => !/@(src|data-src|style|data-original|content|datetime)$/.test(k)).map(([key, values]) => {
    const said = values.map(v => what(v, words)), length = values.reduce((n, v) => n + v.length, 0) / values.length;
    // Long texts also tell "found near the dog park": short labels first.
    return { key, said, full: share(said, x => x), score: share(said, x => x) - Math.min(length, 500) / 1500 - (key === '' ? 0.15 : 0) + lasting(key) };
  }).filter(c => c.full > 0.3).sort((a, b) => b.score - a.score);
}

/** The words really used by this list, with the usual ones: at most 30. */
const used = (values, list) => { const text = values.map(bare).join(' ').split(/[^\p{L}]+/u); return [...new Set([...list.filter(w => text.includes(w) || text.includes(`${w}s`)), ...list])].slice(0, 30); };

/** The blocks that repeat: [{ item, nodes }]. */
export function blocks(root) {
  const groups = new Map(), put = (key, node) => { if (!groups.has(key)) groups.set(key, []); groups.get(key).push(node); };
  for (const node of inside(root)) {
    if (['option', 'br', 'script', 'link', 'meta', 'input', 'path', 'source', 'body', 'html'].includes(node.tag)) continue;
    for (const c of node.cls.slice(0, 8)) put(`${node.tag}.${c}`, node);
    for (const a of Object.keys(node.attrs)) if (/^data-[a-z-]+$/.test(a)) put(`${node.tag}[${a}]`, node);
    if (['article', 'tr'].includes(node.tag)) put(node.tag, node);
    const up = node.up;
    if (up?.tag) { const name = up.attrs.id && /^[a-z][\w-]*$/i.test(up.attrs.id) ? `#${up.attrs.id}` : up.cls[0] ? `${up.tag}.${up.cls[0]}` : null; if (name) put(`${name} > ${node.tag}`, node); }
    if (up?.tag === 'tbody' && up.up?.cls[0]) put(`table.${up.up.cls[0]} tr`, node);
    // Cards that are links: the start of their address.
    if (node.tag === 'a' && node.attrs.href) { const dir = node.attrs.href.replace(/[?#].*$/, '').match(/^(?:https?:\/\/[^/]+)?(\/(?:[^/]+\/)*)[^/]+\/?$/)?.[1]; if (dir?.length > 2 && !/["\\]/.test(dir)) put(`a[href*="${dir}"]`, node); }
  }
  const out = [], seen = new Set();
  for (const [item, all] of groups) {
    const mine = new Set(all), nodes = all.filter(n => { for (let up = n.up; up; up = up.up) if (mine.has(up)) return false; return true; });
    if (nodes.length < 2) continue;
    const id = `${nodes[0].order}-${nodes.at(-1).order}-${nodes.length}`;
    if (seen.has(id)) continue;
    seen.add(id); out.push({ item, nodes });
  }
  return out;
}

const MENU = new Set(['nav', 'footer', 'header', 'select', 'form']);
const inMenu = node => { for (let up = node; up; up = up.up) if (MENU.has(up.tag) && up.tag !== 'form') return true; return false; };

/** What the page itself is about: its title, its first heading and its address. */
export function subject(root, url, html = '') {
  const title = html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? '', h1 = first(root, 'h1');
  return `${decodeURIComponent(new URL(url).pathname.replace(/%(?![0-9a-f]{2})/gi, '')).replace(/[/_-]+/g, ' ')} ${new URL(url).search.replace(/[&?=_-]+/g, ' ')} | ${title} | ${h1 ? textOf(h1) : ''}`;
}

/** What is needed to sort the animals of a list: { kind, titleWords, foundWords, species }, or { no: reason }. */
export function sorting(cols, about, words, species, title) {
  const animals = saying(cols, words, animal), states = saying(cols, words, state);
  const page = { animal: animal(about, words), state: state(about, words) };
  const st = states[0], an = animals[0], whole = k => cols.get(k) ?? [];
  const lostHere = st ? share(st.said, x => x === 'lost') : 0, foundHere = st ? share(st.said, x => x === 'found') : 0;
  let needState = false, needAnimal = false;
  if (st && st.full >= 0.6) { if (!foundHere) return { no: 'lost animals only' }; needState = lostHere > 0 || page.state !== 'found'; }
  else if (page.state !== 'found') return { no: page.state === 'lost' ? 'lost animals only' : 'nothing says these animals were found' };
  if (an && an.full >= 0.5) needAnimal = page.animal !== species || an.said.some(x => x && x !== species);
  else if (page.animal !== species || species === 'other') return { no: page.animal && page.animal !== species ? `only ${page.animal}s` : 'nothing tells cats from dogs' };
  if (!needAnimal && species === 'other') needAnimal = true;
  const out = needAnimal ? { titleWords: { cat: used(whole(an.key), words.cat), dog: used(whole(an.key), words.dog) } } : { species: { [species]: ['all'] } };
  if (needState) out.foundWords = used(whole(st.key), words.found);
  if (!needState && !needAnimal) return out;
  // One place that tells everything needed; else two places read together.
  const good = c => (!needAnimal || animals.some(a => a.key === c && a.full >= an.full - 0.05)) && (!needState || states.some(s => s.key === c && s.full >= st.full - 0.05));
  const one = [title?.key, ...animals.map(a => a.key), ...states.map(s => s.key)].filter(k => k !== undefined && k !== '').find(good);
  if (one !== undefined) return one === title?.key ? out : { ...out, kind: field(one) };
  // The whole block has to be read: no good if it says both lost and found.
  if (needState && share(whole(''), v => { const t = plain(v); return hasWord(t, words.found) && hasWord(t, words.lost); }) > 0.2 && st.key === '') return { no: 'lost and found cannot be told apart' };
  const a = field(an?.key ?? ''), s = field(st?.key ?? '');
  if (needAnimal && needState && a.select && s.select && a.attr === s.attr) return { ...out, kind: { select: `${a.select},${s.select}`, ...(a.attr ? { attr: a.attr } : {}), join: true } };
  return { ...out, kind: {} };
}

// Lost animals that are home again: some lists say "found" for them.
const HOME = /\b(reunited|(back|returned|safe) (at )?home|home safe|retrouve son (maitre|proprietaire)|rentree? (chez|a la maison)|reunid[oa]s?|(de vuelta|ya esta) en casa|de volta a casa|wieder (da|zuhause|zu hause|daheim)|tornat[oa] a casa|weer thuis|terug thuis|herenigd)\b/;

/** Recipes that may read this page, the likely ones first: [{ recipe, places, about, why }]. */
export function proposals(html, url, cfg, spoken) {
  const root = tree(html), langs = languages(html, spoken), words = lexicon(langs), about = subject(root, url, html), name = hostOf(url), out = [], refused = [];
  const groups = blocks(root).filter(g => !inMenu(g.nodes[0])).map(g => {
    const nodes = g.nodes.slice(0, MOST_ITEMS), texts = nodes.map(textOf), length = texts.reduce((n, t) => n + t.length, 0) / nodes.length;
    const pics = share(nodes, n => n.tag === 'img' || first(n, 'img') || /url\(/.test(n.attrs.style ?? '') || [...inside(n)].slice(0, 60).some(k => /url\(/.test(k.attrs.style ?? ''))), told = share(texts, t => animal(t, words) || state(t, words)), dated = share(texts, t => /\d{1,4}[./\s-]+(\d{1,2}|\p{L}{3,10})\.?,?[./\s-]+\d{1,4}/u.test(t));
    return { ...g, nodes, length, rough: length < 6 || length > 6000 ? 0 : Math.log2(g.nodes.length + 1) * (0.2 + pics + told + dated * 0.7) * (length < 15 ? 0.5 : 1) };
  }).filter(g => g.rough > 0.8).sort((a, b) => b.rough - a.rough).slice(0, 14);
  for (const g of groups) {
    const cols = columns(g.nodes), link = linkOf(cols, url), photo = photoOf(cols, url), date = dateOf(cols, langs, cfg.country), title = titleOf(cols, words, date);
    if (share(g.nodes.map(textOf), t => HOME.test(plain(t))) > 0.5) { refused.push({ why: 'lost animals only', rough: g.rough }); continue; }
    const sort = sorting(cols, about, words, cfg.species, title);
    if (sort.no) { refused.push({ why: sort.no, rough: g.rough }); continue; }
    // Without a page for each animal, more is asked: names that differ, and a date.
    if (!link && !(photo && date && title && distinct(title.values) > title.values.length * 0.6)) { refused.push({ why: 'no link', rough: g.rough / 2 }); continue; }
    const { kind, ...rest } = sort, clean = f => ({ ...field(f.key), ...(f.order && f.order !== 'YMD' ? { order: f.order } : {}), ...(f.lang ? { lang: f.lang } : {}) });
    // Animals without a page of their own: the list itself, with the photo to tell them apart.
    const own = link ? field(link.key) : { ...field(photo.key), template: `${url.replace(/#.*/, '')}#{value}` };
    const recipe = { name, search: url, format: 'html', item: g.item, pages: 1, delaySeconds: 5, ...rest, fields: { url: own, ...(title ? { title: field(title.key) } : {}), ...(date ? { date: { order: 'YMD', ...clean(date) }, posted: { order: 'YMD', ...clean(date) } } : {}), ...(photo ? { photo: field(photo.key) } : {}), ...(kind ? { kind } : {}) } };
    const score = Math.log2(g.nodes.length + 1) * (link ? share(link.links, l => l) ** 2 : 1) * ((link ? 1 : 0.4) + (photo ? 1 : 0) + (date ? 0.8 : 0) + (title ? 0.4 : 0));
    out.push({ recipe, places: placesOf(cols, words, title), texts: sentences(cols, title, link), about, score });
  }
  return { list: out.sort((a, b) => b.score - a.score), why: refused.sort((a, b) => b.rough - a.rough)[0]?.why ?? 'no list', root, about, words };
}

const TWINS = [['cats', 'dogs'], ['cat', 'dog'], ['chats', 'chiens'], ['chat', 'chien'], ['gatos', 'perros'], ['gato', 'perro'], ['gatos', 'caes'], ['katzen', 'hunde'], ['katze', 'hund'], ['gatti', 'cani'], ['gatto', 'cane'], ['katten', 'honden'], ['kat', 'hond']];
function twinOf(url, species) {
  for (const [cat, dog] of TWINS) { const [other, mine] = species === 'cat' ? [dog, cat] : [cat, dog], re = new RegExp(`(?<![a-z])${other}(?![a-z])`, 'gi'), at = url.indexOf('/', 8); if (at > 0 && re.test(url.slice(at))) return url.slice(0, at) + url.slice(at).replace(re, w => (/^[A-Z]/.test(w) ? mine[0].toUpperCase() + mine.slice(1) : mine)); }
  return null;
}

/** Advice, forms and articles: not an animal. */
export const ADVICE = /(?<![a-z])(advice|conseils?|guides?|ratgeber|consigli|consejos|que[- ]?faire|que-hacer|what[- ]to|was-tun|cosa-fare|how[- ]to|blog|news|articles?|application|faq)(?![a-z])/i;
const GO = /(report|submit|post|publish|publier|declar|signal|melden|aufgeben|publicar|tips?|advice|conseil|guide|ratgeber|consigli|consejo|how-|que[- ]?faire|que-hacer|what[- ]to|was-tun|cosa-fare|happy|reunit|blog|news|article|adopt|vermittl|login|register|sign)/i;
// Addresses often hold the short name of a state: /missing/found/fl/
const STATES = Object.fromEntries('alabama:al alaska:ak arizona:az arkansas:ar california:ca colorado:co connecticut:ct delaware:de florida:fl georgia:ga hawaii:hi idaho:id illinois:il indiana:in iowa:ia kansas:ks kentucky:ky louisiana:la maine:me maryland:md massachusetts:ma michigan:mi minnesota:mn mississippi:ms missouri:mo montana:mt nebraska:ne nevada:nv new hampshire:nh new jersey:nj new mexico:nm new york:ny north carolina:nc north dakota:nd ohio:oh oklahoma:ok oregon:or pennsylvania:pa rhode island:ri south carolina:sc south dakota:sd tennessee:tn texas:tx utah:ut vermont:vt virginia:va washington:wa west virginia:wv wisconsin:wi wyoming:wy alberta:ab british columbia:bc manitoba:mb ontario:on quebec:qc nova scotia:ns new brunswick:nb saskatchewan:sk new south wales:nsw victoria:vic queensland:qld south australia:sa western australia:wa tasmania:tas'.split(/ (?=[a-z ]+:)/).map(p => p.split(':')));
/** How likely an address is to be the list: found animals, of the right kind, near the right place. */
export function promise(to, label, words, cfg) {
  const path = bare(decodeURIComponent((new URL(to).pathname + new URL(to).search).replace(/%(?![0-9a-f]{2})/gi, ''))).replace(/[^a-z0-9]+/g, ' '), text = `${path} | ${bare(label)}`;
  const parts = (cfg.place ?? '').split(',').map(p => bare(p).trim()).filter(p => p.length > 2), has = p => new RegExp(`(?<![a-z])${p.replace(/[^a-z0-9 ]/g, '.')}(?![a-z])`).test(text), region = parts.slice(1, -1);
  const s = state(text, words), a = animal(text, words); NEITHER.lastIndex = 0; const both = !s && NEITHER.test(text); NEITHER.lastIndex = 0;
  return (s === 'found' ? 3 : both ? 1.5 : s === 'lost' ? -2 : 0) + (a === cfg.species ? 1.5 : a ? -2 : 0) + (parts[0] && has(parts[0]) ? 2 : region.some(r => has(r) || (STATES[r] && ` ${path} `.includes(` ${STATES[r]} `))) ? 1.2 : 0) - (GO.test(text) ? 3 : 0) - (/\d{4,}/.test(path) ? 2 : 0) - path.length / 100;
}

/** The links of a page that may lead to the list, the likely ones first. */
export function roads(root, url, words, cfg) {
  const here = hostOf(url), out = new Map();
  for (const node of inside(root)) {
    if (node.tag !== 'a' || !node.attrs.href) continue;
    const to = publicUrl(node.attrs.href, url)?.replace(/#.*/, '');
    if (!to || hostOf(to) !== here || to.replace(/\/$/, '') === url.replace(/#.*/, '').replace(/\/$/, '') || /\.(pdf|jpe?g|png|docx?)$/i.test(to)) continue;
    const score = promise(to, textOf(node).slice(0, 80), words, cfg);
    if (score > (out.get(to) ?? 0)) out.set(to, score);
    // The same list for the other kind of animal: /found/cat/leeds tells that /found/dog/leeds may exist.
    const twin = cfg.species !== 'other' && twinOf(to, cfg.species), more = twin && promise(twin, '', words, cfg) - 0.3;
    if (twin && more > (out.get(twin) ?? 0)) out.set(twin, more);
  }
  return [...out].sort((a, b) => b[1] - a[1]).map(([to, score]) => ({ url: to, score }));
}

/** The address of the list with {page} in place of the page number, or null. */
export function paging(root, url) {
  const here = new URL(url);
  for (const node of inside(root)) {
    const to = node.tag === 'a' && node.attrs.href && publicUrl(node.attrs.href, url);
    if (!to || hostOf(to) !== hostOf(url)) continue;
    const u = new URL(to);
    for (const k of ['page', 'p', 'paged', 'pg', 'pagina', 'seite', 'page_num', 'paginate']) if (u.searchParams.get(k) === '2' && u.pathname.replace(/\/$/, '') === here.pathname.replace(/\/$/, '')) return to.replace(new RegExp(`([?&]${k}=)2(?=&|#|$)`), '$1{page}').replace(/#.*/, '');
    const m = u.pathname.match(/^(.*[/-](?:page|pagina|seite)[/-]?)2(\/?)$/i);
    if (m && (here.pathname.startsWith(m[1].replace(/[/-]?(page|pagina|seite)[/-]?$/i, '')))) return `${u.origin}${m[1]}{page}${m[2]}${u.search}`;
  }
  return null;
}

/** Recipes for the data a page asks for: [{ recipe, places }]. pages: links seen on the page, to learn the address of an animal. */
export function fromData(data, url, cfg, spoken, links = []) {
  const langs = [...new Set([spoken, 'en'])], words = lexicon(langs), out = [];
  const flat = (o, at = '', deep = 0, into = {}) => { for (const [k, v] of Object.entries(o ?? {})) { if (k.includes('.')) continue; const key = at ? `${at}.${k}` : k; if (v && typeof v === 'object') { if (deep < 2) flat(Array.isArray(v) ? { 0: v[0] } : v, key, deep + 1, into); } else into[key] = v; } return into; };
  const walk = (v, where, from, deep) => {
    if (Array.isArray(v)) { if (v.length > 1 && v[0] && typeof v[0] === 'object' && !Array.isArray(v[0])) add(v, where || '.', from); return; }
    if (v && typeof v === 'object' && deep < 4) for (const [k, x] of Object.entries(v)) if (!k.includes('.')) walk(x, where ? `${where}.${k}` : k, from, deep + 1);
  };
  const add = (list, item, from) => {
    const rows = list.slice(-200).map(r => flat(r)), keys = [...new Set(rows.slice(0, 20).flatMap(r => Object.keys(r)))];
    if (keys.length < 3) return;
    const col = new Map(keys.map(k => [k, rows.map(r => (r[k] == null ? '' : String(r[k])))])), full = k => share(col.get(k), v => v);
    const pick = f => best(keys.map(k => ({ key: k, score: f(k, col.get(k)) + (full(k) - 1) * 0.5 - k.length / 1000 })))?.key;
    const link = pick((k, v) => { const l = v.map(x => (/^(https?:|\/)/.test(x) ? publicUrl(x, url) : null)); return share(l, x => x && hostOf(x) === hostOf(url) && !PICTURE.test(x)) > 0.9 && distinct(l) > v.length * 0.8 ? 2 : 0; });
    let own = link && { path: [link] };
    // An animal is often at /something/its-number.
    if (!own) for (const k of keys.filter(x => /(^|[._])(id|slug|uuid|ref\w*|code)$/i.test(x) || /id$/i.test(x)).filter(x => distinct(col.get(x)) > rows.length * 0.9)) {
      const seen = links.map(l => publicUrl(l, url)).filter(Boolean).map(l => [l, col.get(k).find(v => v.length > 1 && (l.endsWith(`/${v}`) || l.endsWith(`=${v}`) || l.endsWith(`/${v}/`)))]).find(([, v]) => v);
      if (seen) { const at = seen[0].lastIndexOf(seen[1]); own = { path: [k], template: `${seen[0].slice(0, at)}{value}${seen[0].slice(at + seen[1].length)}` }; break; }
    }
    if (!own) return;
    const photo = pick((k, v) => (share(v, x => /^(https?:|\/)/.test(x) && (/\.(jpe?g|png|webp)/i.test(x) || /(photo|image|picture|avatar|img|thumb)/i.test(k)) && !DECOR.test(x)) > 0.2 ? 1 + (/thumb|small/i.test(k) ? 0 : 0.2) : 0));
    const cols = new Map(keys.filter(k => k !== link && k !== photo).map(k => [k, col.get(k)])), date = dateOf(cols, langs, cfg.country), title = titleOf(cols, words, date);
    const cols2 = new Map([...cols].filter(([, v]) => v.reduce((n, x) => n + x.length, 0) / v.length < 200)), a = saying(cols2, words, animal)[0], s = saying(cols2, words, state)[0], page = `${from} ${url}`.replace(/[^\p{L}]+/gu, ' ');
    const sort = sorting(cols2, page, words, cfg.species, title);
    if (sort.no) return;
    const { kind, ...rest } = sort, need = [...new Set([rest.titleWords && a?.key, rest.foundWords && s?.key].filter(k => k !== false && k !== undefined))];
    const single = need.length === 1 || !kind;
    out.push({ rows: list.length, places: placesOf(cols, words, title), texts: sentences(cols, title), recipe: { name: hostOf(url), search: from, format: 'json', item, pages: 1, delaySeconds: 5, ...rest,
      fields: { url: own, ...(title ? { title: { path: [title.key] } } : {}), ...(date ? Object.fromEntries(['date', 'posted'].map(k => [k, { path: [date.key], order: date.order, ...(date.lang ? { lang: date.lang } : {}) }])) : {}), ...(photo ? { photo: { path: [photo] } } : {}),
        ...(kind ? { kind: single ? { path: need } : { path: need, join: true } } : {}) } } });
  };
  for (const { url: from, body } of data) { if (!publicUrl(from) || !`${hostOf(from)}`.endsWith(hostOf(url))) continue; try { walk(JSON.parse(body), '', from, 0); } catch { /* not data */ } }
  return out.sort((a, b) => b.rows - a.rows).slice(0, 3);
}
