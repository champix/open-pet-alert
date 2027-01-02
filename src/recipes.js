// A recipe describes how to read one website, as plain data (see recipes.json).
// Recipes never contain code: a wrong or malicious one can at worst return bad listings.
import fs from 'node:fs';
import path from 'node:path';
import { APP } from './paths.js';
import { render } from './browser.js';
import { get, JSON_ONLY, publicUrl, sleep } from './net.js';
import { guard } from './robots.js';
import { townIn, towns } from './places.js';
import { DEPARTMENTS } from './departments.js';
import { LEXICON, MARKS } from './lexicon.js';

const RECIPES_URL = 'https://raw.githubusercontent.com/champix/open-pet-alert/main/recipes.json';
export const SPECIES = ['cat', 'dog', 'other'];
const FIELDS = ['url', 'title', 'place', 'date', 'posted', 'photo', 'kind'];

const text = (v, max = 300) => typeof v === 'string' && v.length > 0 && v.length <= max;
const texts = (v, max = 30) => Array.isArray(v) && v.length > 0 && v.length <= max && v.every(x => text(x));
const optional = (v, ok) => v === undefined || ok(v);
const number = (min, max) => v => Number.isInteger(v) && v >= min && v <= max;

function validField(f, format) {
  return f && typeof f === 'object'
    && (format === 'json' ? texts(f.path) : optional(f.select, text) && optional(f.attr, text))
    && optional(f.template, v => text(v) && v.includes('{value}'))
    && optional(f.replace, v => Array.isArray(v) && v.length === 2 && text(v[0]) && typeof v[1] === 'string')
    && [f.join, f.find].every(v => optional(v, x => x === true)) && [f.after, f.until].every(v => optional(v, texts)) && optional(f.ignore, text) && optional(f.lang, v => /^[a-z]{2}$/.test(v))
    && optional(f.order, v => ['DMY', 'MDY', 'YMD'].includes(v));
}

/** Tells whether a recipe is complete and only talks to the website it is named after. */
export function validRecipe(r) {
  if (!r || typeof r !== 'object' || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(r.name ?? '') || !text(r.search, 600)) return false;
  // The address itself must be fixed: only what follows the host may vary.
  const url = publicUrl(r.search);
  if (!url || r.search.split('/')[2].includes('{')) return false;
  // Other addresses must be on the same website too.
  const others = [r.page, r.latest?.search].filter(v => v !== undefined)
    .map(v => (text(v, 600) && !v.split('/')[2]?.includes('{') ? publicUrl(v) : null));
  return [url, ...others].every(v => v && [new URL(v).hostname].every(h => h === r.name || h.endsWith(`.${r.name}`)))
    && optional(r.latest, v => !!r.areas && text(v.search, 600) && text(v.inUrl) && v.inUrl.includes('{areaName}'))
    && ['html', 'json'].includes(r.format) && text(r.item)
    && optional(r.areas, v => v === 'fr-departments') && r.search.includes('{area}') === (r.areas !== undefined)
    && optional(r.countries, v => texts(v, 250))
    && optional(r.species, v => Object.entries(v).every(([k, l]) => SPECIES.includes(k) && texts(l)))
    && optional(r.titleWords, v => Object.entries(v).every(([k, l]) => ['cat', 'dog'].includes(k) && texts(l)))
    && (!!r.species || !!r.titleWords) && optional(r.foundWords, texts)
    && [r.wide, r.pagePhoto, r.browser].every(v => optional(v, x => x === true))
    && optional(r.pages, number(1, 20)) && optional(r.pageSize, number(1, 200)) && optional(r.delaySeconds, number(1, 60))
    && [r.expect, r.emptyText, r.skipIf].every(v => optional(v, text))
    && !!r.fields?.url && Object.entries(r.fields).every(([k, f]) => FIELDS.includes(k) && validField(f, r.format));
}

/** The shared list, so that a changed website is fixed for everyone without an update. */
export async function recipes() {
  const bundled = JSON.parse(fs.readFileSync(path.join(APP, 'recipes.json'), 'utf8')).filter(validRecipe);
  if (process.env.OPA_OFFLINE_RECIPES) return bundled;
  try {
    const shared = JSON.parse(await get(RECIPES_URL, 'text', { tries: 1 }));
    const valid = Array.isArray(shared) ? shared.filter(validRecipe) : [];
    return valid.length ? valid : bundled;
  } catch { return bundled; }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', eacute: 'é', egrave: 'è', ecirc: 'ê',
  agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô', icirc: 'î', ucirc: 'û', ugrave: 'ù', euml: 'ë', iuml: 'ï',
  auml: 'ä', ouml: 'ö', uuml: 'ü', szlig: 'ß', ntilde: 'ñ', aacute: 'á', iacute: 'í', oacute: 'ó', uacute: 'ú',
  rsquo: '’', lsquo: '‘', ndash: '–', mdash: '—', hellip: '…' };
const point = n => { try { return String.fromCodePoint(n); } catch { return ''; } };
export const decode = s => s
  .replace(/&#(\d+);/g, (_, n) => point(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => point(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => {
    const c = ENTITIES[n] ?? ENTITIES[n.toLowerCase()];
    return c === undefined ? m : /^[A-Z]/.test(n) ? c.toUpperCase() : c;
  });
const tidy = s => s.replace(/\s+/g, ' ').trim();

const letters = s => s.normalize('NFKC').toLowerCase();
const months = new Map(); // slow to make, and needed for every date
function monthNames(lang) {
  if (months.has(lang)) return months.get(lang);
  const names = [];
  for (const month of ['long', 'short']) {
    for (let m = 0; m < 12; m++) {
      const parts = new Intl.DateTimeFormat(lang, { day: 'numeric', month, timeZone: 'UTC' }).formatToParts(new Date(Date.UTC(2026, m, 5)));
      const name = letters(parts.find(p => p.type === 'month').value).replace(/\.$/, '');
      if (/\p{L}/u.test(name)) names.push([new RegExp(`(?<!\\p{L})${name.replace(/[^\p{L}\p{N}]/gu, '\\$&')}(?!\\p{L})`, 'gu'), m + 1]);
    }
  }
  months.set(lang, names);
  return names;
}

const UNITS = [[/^(s|sec|second|seconde|sekunde|segundo|secondo)[sn]?$/, 0], [/^(m|min|minut|minute|minuto|minuut)(s|n|en|i)?$/, 0], [/^(h|hr|hour|heure|stunde|hora|ora|ore|uur|uren)[sn]?$/, 1 / 24],
  [/^(d|day|jour|tag|día|dia|giorno|giorni|dag)(s|e|en)?$/, 1], [/^(w|week|semaine|woche|semana|settimana|settimane|weken)[sn]?$/, 7], [/^(mo|month|mois|monat|mes|mês|mese|mesi|maand)(s|e|en|es)?$/, 30], [/^(y|yr|year|an|année|jahr|año|ano|anno|anni|jaar)(s|e|en)?$/, 365]];
/** "3 days ago", "il y a 2 heures", "vor 5 Tagen", "yesterday"... */
function ago(s) {
  const day = n => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  if (/(?<!\p{L})(today|just now|aujourd.hui|heute|hoy|oggi|vandaag|hoje)(?!\p{L})/u.test(s)) return day(0);
  if (/(?<!\p{L})(yesterday|hier|gestern|ayer|ieri|gisteren|ontem)(?!\p{L})/u.test(s)) return day(1);
  if (!/(?<!\p{L})(ago|il y a|vor|hace|fa|geleden|há|atrás)(?!\p{L})/u.test(s)) return null;
  const [, n, unit] = s.match(/(?<!\p{L})(\d+\s*|(?:an?|une?|einem|einer|una?|uma?|een)\s+)(\p{L}+)/u) ?? [];
  const days = UNITS.find(([re]) => re.test(unit ?? ''))?.[1];
  return days === undefined ? null : day((Number(n) || 1) * days);
}

export function parseDate(value, order = 'YMD', lang) {
  let s = letters(value), named = 0;
  if (lang) {
    for (const [name, n] of monthNames(lang)) {
      s = s.replace(name, () => { named = n; return ` ${n} `; });
    }
  }
  const m = s.match(order === 'YMD' ? /(?<!\d)(\d{4})\D{1,6}(\d{1,2})\D{1,6}(\d{1,2})(?!\d)/
    : /(?<!\d)(\d{1,2})\D{1,8}(\d{1,2})\D{1,8}(\d{4})(?!\d)/);
  if (!m && order !== 'YMD') {
    // 31.12.26
    const short = s.match(/(?<![\d.])(\d{1,2})([./-])(\d{1,2})\2(\d{2})(?![\d.]*\d)/);
    if (short) return parseDate(`${short[1]}/${short[3]}/20${short[4]}`, order);
  }
  if (!m && named && !/\d{4}/.test(s)) {
    // "Thu, 31 Dec": the last time that day came.
    const [, a, b] = s.match(/(?<!\d)(\d{1,2})\D{1,6}(\d{1,2})(?!\d)/) ?? [], d = Number(Number(b) === named && order !== 'MDY' ? a : Number(a) === named ? b : a);
    if (b) for (const y of [0, 1].map(n => new Date().getUTCFullYear() - n)) {
      const t = new Date(Date.UTC(y, named - 1, d));
      // One day ahead is still today somewhere on Earth.
      if (t.getUTCDate() === d && t <= Date.now() + 86_400_000) return t.toISOString().slice(0, 10);
    }
  }
  if (!m) return ago(s);
  const [y, mo, d] = (order === 'YMD' ? [m[1], m[2], m[3]] : order === 'DMY' ? [m[3], m[2], m[1]] : [m[3], m[1], m[2]]).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
}

const at = (value, dotted) => dotted.split('.').reduce((v, k) => (v != null && Object.hasOwn(Object(v), k) ? v[k] : undefined), value);

// Tags that may cut a word in two; the others separate words, as they do on the screen.
export const INLINE = new Set('a b i u em strong font small sup sub mark wbr abbr'.split(' '));
const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));

/** Some tags have no end: images, or drawings. */
const ending = (e, then) => { if (!VOID.has(e.tagName)) try { e.onEndTag(then); return true; } catch { /* no end */ } return false; };

async function htmlItems(html, recipe) {
  const items = [], reading = new Set(), space = () => { for (const k of reading) if (item?.[k]) item[k] += ' '; };
  let item = null;
  // All a block says, and its pictures: a block with several may be a whole part of the page.
  const blocks = [];
  const rewriter = new HTMLRewriter().on(recipe.item, {
    element(e) {
      if (item) return; // nested match: still the same listing
      items.push(item = {}); blocks.push({ said: '', pictures: new Set() });
      for (const [k, f] of Object.entries(recipe.fields)) if (!f.select && f.attr) item[k] = e.getAttribute(f.attr) ?? '';
      for (const [k, f] of Object.entries(recipe.fields)) if (!f.select && !f.attr) reading.add(k);
      if (!ending(e, () => { item = null; reading.clear(); })) { item = null; reading.clear(); }
    },
    text(t) {
      if (item) blocks.at(-1).said += t.text + (t.lastInTextNode ? ' ' : '');
      for (const [k, f] of Object.entries(recipe.fields)) if (item && !f.select && !f.attr) item[k] = (item[k] ?? '') + t.text;
    },
  });
  rewriter.on(recipe.item.split(',').map(i => `${i} *`).join(','), { element(e) {
    if (!reading.size || INLINE.has(e.tagName)) return;
    space();
    ending(e, space);
  } });
  for (const [k, f] of Object.entries(recipe.fields)) {
    if (!f.select) continue;
    let open = false;
    const close = () => { open = false; reading.delete(k); };
    rewriter.on(recipe.item.split(',').flatMap(i => f.select.split(',').map(s => `${i} ${s}`)).join(','), {
      element(e) {
        // "join": what several places say, together.
        if (f.join && item) { item[k] = `${item[k] ?? ''} ${f.attr ? e.getAttribute(f.attr) ?? '' : ''}`; open = !f.attr; if (open) { reading.add(k); if (!ending(e, close)) close(); } return; }
        open = !!item && (item[k] === undefined || (!f.attr && !item[k].trim())); // the first match wins, unless it is empty, like an icon
        if (!open) return;
        item[k] = f.attr ? e.getAttribute(f.attr) ?? '' : '';
        if (f.attr) open = false; else { reading.add(k); if (!ending(e, close)) close(); }
      },
      text(t) { if (open && item) item[k] += t.text; },
    });
  }
  rewriter.on(recipe.item.split(',').map(i => `${i} img`).join(','), { element(e) {
    const src = e.getAttribute('data-src') ?? e.getAttribute('src');
    if (item && src) blocks.at(-1).pictures.add(src);
  } });
  await rewriter.transform(new Response(html)).text();
  return items.map((i, n) => Object.defineProperty(Object.fromEntries(Object.entries(i).map(([k, v]) => [k, tidy(decode(v))])), 'several',
    { value: blocks[n].pictures.size > 1 && named(decode(blocks[n].said)).length > 1 }));
}

function jsonItems(body, recipe) {
  let data; try { data = JSON.parse(body); } catch { throw new Error('unexpected answer'); }
  const list = recipe.item === '.' ? data : at(data, recipe.item); // ".": the answer is the list itself
  if (!Array.isArray(list)) throw new Error('unexpected answer');
  return list.filter(i => !(recipe.skipIf && at(i, recipe.skipIf))).map(i => Object.fromEntries(
    Object.entries(recipe.fields).map(([k, f]) => [k, tidy(f.join ? f.path.map(p => at(i, p) ?? '').join(' ') : String(f.path.map(p => at(i, p)).find(v => v != null) ?? ''))])));
}

export const bare = s => letters(s).normalize('NFD').replace(/\p{M}/gu, '');
/** Accents do not count: addresses are often written without them. */
export const hasWord = (title, words) => { const list = words.map(bare); return bare(title).split(/[^\p{L}]+/u).some(w => list.includes(w) || list.includes(w.replace(/s$/, ''))); };

// Galician for dog is "can", an English word too: only next to "found" or "lost" in Galician.
const GALICIAN_DOG = /(?<!\p{L})(cans? (atopad|perdid)|atopad[oa]s? (un |unha )?can(?!\p{L}))/u;
/** Which of cat and dog a text names: none, one or both. more: the words of a recipe, besides the usual ones. */
export const named = (value, more = {}) => ['cat', 'dog'].filter(s => hasWord(value, [...MARKS[s], ...(more[s] ?? [])]) || (s === 'dog' && GALICIAN_DOG.test(bare(value))));
const LOST = /^[^\p{L}]*(perdu|perdue|disparu|disparue|vole|volee|lost|missing|stolen|vermisst|entlaufen|gestohlen|perdido|perdida|desaparecido|desaparecida|extraviado|extraviada|robado|robada|se busca|smarrito|smarrita|scomparso|scomparsa|roubado|roubada|vermist|gestolen)(?![\p{L}])(?!\s*(&|and|\/|y|e|et|o|ou|or)(?!\p{L}))/u;

/**
 * Whose listing is it: 'cat', 'dog', 'other' (neither is said) or 'unclear' (it says both, or contradicts itself).
 * The title, which is about one animal, comes before the longer text a recipe may read.
 */
function speciesOf(item, recipe) {
  const title = named(item.title ?? '', recipe.titleWords);
  // Several pictures, cats and dogs, and a title about neither: not one animal, whatever "kind" happens to read.
  if (item.several && !title.length) return 'unclear';
  const words = Object.keys(recipe.titleWords).filter(s => hasWord(item.kind ?? item.title ?? '', recipe.titleWords[s]));
  // A few words, or an address, are a label that contradicts the title; a sentence that names the other animal is only about it.
  if (title.length === 1) return words.length === 1 && words[0] !== title[0] && (item.kind ?? '').split(' ').length < 4 ? 'unclear' : title[0];
  return words.length === 1 ? words[0] : words.length ? 'unclear' : 'other';
}
/** Marked as the other animal, in its title or else in its address: never shown, whatever the list is supposed to hold. */
function otherAnimal(item, url, species) {
  if (species !== 'cat' && species !== 'dog') return false;
  let said = named(item.title ?? '');
  if (!said.length) { const path = new URL(url).pathname; try { said = named(decodeURIComponent(path)); } catch { said = named(path); } }
  return said.length === 1 && said[0] !== species;
}

/** "Coimbra, 3 days ago": only the town, or the map would not find it. */
const ANIMALS = new Set(Object.values(LEXICON).flatMap(l => Object.values(l).join(' ').split(' ')).filter(w => w.length > 2));
const kindOnly = p => bare(p).split(/[^\p{L}]+/u).filter(Boolean).every(w => ANIMALS.has(w) || ANIMALS.has(w.replace(/s$/, '')));
/** What follows the first of these words, up to the first of those: "Found in Levin on 3 May". */
export function cutOut(value, after, until) {
  const at = (s, list) => list.map(w => [s.toLowerCase().indexOf(w.toLowerCase()), w.length]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0])[0];
  if (after) { const m = at(value, after); if (!m) return ''; value = value.slice(m[0] + m[1]); }
  const end = until && at(value, until);
  return (end ? value.slice(0, end[0]) : value).replace(/^[\s:,-]+|[\s:,-]+$/g, '');
}
export const town = text => {
  const s = text.replace(/^[^\p{L}\p{N}]+/u, ''), parts = s.split(/\s*[,·|•]\s*/), kept = parts.filter((p, i) => p && !parseDate(p) && !kindOnly(p) && parts.findIndex(q => bare(q) === bare(p)) === i); return kept.length && kept.length < parts.length ? kept.join(', ') : s; };

/** Some websites add a different code to their links at each visit: the same animal would look new every time. */
const steady = link => {
  if (!link || !/[?&](utm_\w+|rsqid|gclid|fbclid|phpsessid|jsessionid)=/i.test(link)) return link;
  const url = new URL(link);
  for (const k of [...url.searchParams.keys()]) if (/^(utm_\w+|rsqid|gclid|fbclid|phpsessid|jsessionid)$/i.test(k)) url.searchParams.delete(k);
  return url.href;
};

/** Turns one page into listings. Throws when the page no longer looks the way the recipe expects. */
export async function parse(body, recipe, species, country) {
  if (recipe.expect && !body.includes(recipe.expect)) throw new Error('unexpected page');
  const raw = recipe.format === 'json' ? jsonItems(body, recipe) : await htmlItems(body, recipe);
  if (!raw.length && recipe.emptyText && !body.includes(recipe.emptyText)) throw new Error('unexpected page');
  const base = recipe.search.replace(/[?#].*$/, '');
  // "find": the town is somewhere in that text.
  const land = recipe.fields.place?.find ? await towns(country) : null;
  const out = [];
  let unclear = 0, told = 0, refused = 0;
  for (const i of raw) {
    for (const [k, f] of Object.entries(recipe.fields)) {
      if (!i[k]) continue;
      if (f.after || f.until) i[k] = cutOut(i[k], f.after, f.until);
      if (f.ignore && i[k].includes(f.ignore)) i[k] = '';
      else if (f.replace) i[k] = i[k].replace(f.replace[0], () => f.replace[1]);
      if (i[k] && f.template) i[k] = f.template.replace('{value}', () => encodeURIComponent(i[k]));
    }
    const url = i.url && steady(publicUrl(i.url, base));
    if (!url) continue;
    if (recipe.titleWords) {
      const found = speciesOf(i, recipe);
      if (found !== 'other') told++;
      if (found === 'unclear') unclear++;
      if (found !== species) continue;
    }
    // Only the website's own sorting says what this is: the listing itself may say otherwise. A lost pet is not a found one.
    if ((!recipe.titleWords && (otherAnimal(i, url, species) || (species !== 'other' && i.several && !named(i.title ?? '').length))) || LOST.test(bare(i.title ?? '')) || (recipe.foundWords && LOST.test(bare(i.kind ?? '')))) { refused++; continue; }
    if (recipe.foundWords && !hasWord(i.kind ?? i.title ?? '', recipe.foundWords)) continue;
    const day = k => (i[k] ? parseDate(i[k], recipe.fields[k].order, recipe.fields[k].lang) : null);
    // "Report a pet" in the middle of the animals: a link and nothing else.
    if (raw.length > 3 && !i.title && !i.photo && !i.date && !i.place && ['title', 'photo', 'date', 'place'].filter(k => recipe.fields[k]).length > 1) continue;
    out.push({
      id: `${recipe.name}:${url}`, source: recipe.name, url, title: (i.title ?? '').slice(0, 200), place: (recipe.fields.place?.find ? townIn(i.place ?? '', land) : town(i.place ?? '')).slice(0, 120),
      date: day('date'), posted: day('posted') ?? undefined, photo: i.photo ? publicUrl(i.photo.match(/url\(\s*['"]?([^'")]+)/)?.[1] ?? i.photo, base) : null,
    });
  }
  // Listings without a usable link mean the website changed, not that there is nothing.
  if (raw.length && !out.length && !refused && !recipe.titleWords && !recipe.foundWords) throw new Error('unexpected page');
  return { listings: out, count: raw.length, raw, unclear, told, speciesOf: i => (recipe.titleWords ? speciesOf(i, recipe) : 'other') };
}

/** Does this recipe have something to offer for this place and pet? */
export const covers = (recipe, cfg) => (!recipe.areas || cfg.departments?.length > 0)
  && (!recipe.countries || recipe.countries.includes(cfg.country))
  && (!recipe.species || !!recipe.species[cfg.species]);

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (m, k) => (k in values ? encodeURIComponent(values[k]) : m));

/** Pages a person can open to look for themselves: [{ label, url }]. */
export const links = (recipe, cfg) => (recipe.areas ? cfg.departments : ['']).map(area => ({ label: area,
  url: fill(recipe.page ?? recipe.search, { area, species: recipe.species?.[cfg.species]?.[0] ?? '', page: 1, lat: cfg.lat, lng: cfg.lng, radiusKm: cfg.radiusKm, country: cfg.country ?? '' }) }));

/**
 * Reads the website and returns { listings, seen }.
 * onPage gets the listings as they come, with the progress: { done, total, next }, next being
 * the time of the next download when the website asks for a pause between two.
 * seen: what the previous read returned, so that only the newest pages are read again.
 */
export async function run(recipe, cfg, { download = get, wait = sleep, onPage = () => {}, seen = null } = {}) {
  const clean = ({ posted, ...l }) => l;
  const out = new Map(), delay = (recipe.delaySeconds ?? 2) * 1000;
  const kinds = recipe.species?.[cfg.species] ?? [''], areas = recipe.areas ? cfg.departments : [''];
  const progress = { done: 0, total: kinds.length * areas.length };
  let first = true;
  const load = async (template, values) => {
    if (!first) {
      await onPage([], { ...progress, next: Date.now() + delay });
      await wait(delay);
    }
    first = false;
    const address = fill(template, {
      page: 1, lat: cfg.lat, lng: cfg.lng, radiusKm: cfg.radiusKm, country: cfg.country ?? '', ...values });
    return parse(recipe.browser ? (await render(address, { permitted: guard() })).html : recipe.format === 'json' ? await download(address, 'text', { accept: JSON_ONLY }) : await download(address), recipe, cfg.species, cfg.country);
  };
  const keep = async listings => {
    for (const l of listings) out.set(l.id, clean(l));
    await onPage(listings.map(clean), { ...progress });
  };

  // Some websites list the latest listings of the whole country: one page tells what is new
  // in every area. It is enough when it reaches back to the previous read, or to the loss.
  const latest = {};
  const newest = async species => {
    const parts = areas.map(a => fill(recipe.latest.inUrl, { areaName: DEPARTMENTS[a] ?? '?' }));
    const { listings } = await load(recipe.latest.search, { species });
    latest[species] = listings.map(l => l.url);
    const before = seen?.[species];
    const enough = before ? listings.some(l => before.includes(l.url))
      : !!cfg.lostDate && listings.some(l => l.date && l.date < cfg.lostDate);
    if (enough) progress.done += areas.length;
    await keep(listings.filter(l => parts.some(p => l.url.includes(p))));
    return enough;
  };

  for (const species of kinds) {
    if (recipe.latest && await newest(species)) continue;
    for (const area of areas) {
      for (let page = 1; page <= (recipe.pages ?? 1); page++) {
        const { listings, count } = await load(recipe.search, { area, species, page });
        const before = out.size;
        for (const l of listings) out.set(l.id, l);
        // Newest first: stop at the last page, or once listings are older than the loss.
        const oldest = listings.at(-1)?.posted;
        const end = page === (recipe.pages ?? 1) || !count || count < (recipe.pageSize ?? 1) || (page > 1 && listings.length && out.size === before)
          || (cfg.lostDate && oldest && oldest < cfg.lostDate);
        if (end) progress.done++;
        await keep(listings);
        if (end) break;
      }
    }
  }
  return { listings: [...out.values()], seen: recipe.latest ? latest : undefined };
}
