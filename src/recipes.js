// A recipe describes how to read one website, as plain data (see recipes.json).
// Recipes never contain code: a wrong or malicious one can at worst return bad listings.
import fs from 'node:fs';
import path from 'node:path';
import { APP } from './paths.js';
import { get, publicUrl, sleep } from './net.js';

const RECIPES_URL = 'https://raw.githubusercontent.com/champix/open-pet-alert/main/recipes.json';
export const SPECIES = ['cat', 'dog', 'other'];
const FIELDS = ['url', 'title', 'place', 'date', 'posted', 'photo'];

const text = (v, max = 300) => typeof v === 'string' && v.length > 0 && v.length <= max;
const texts = (v, max = 30) => Array.isArray(v) && v.length > 0 && v.length <= max && v.every(x => text(x));
const optional = (v, ok) => v === undefined || ok(v);
const number = (min, max) => v => Number.isInteger(v) && v >= min && v <= max;

function validField(f, format) {
  return f && typeof f === 'object'
    && (format === 'json' ? texts(f.path) : optional(f.select, text) && optional(f.attr, text))
    && optional(f.template, v => text(v) && v.includes('{value}'))
    && optional(f.replace, v => Array.isArray(v) && v.length === 2 && text(v[0]) && typeof v[1] === 'string')
    && optional(f.ignore, text) && optional(f.lang, v => /^[a-z]{2}$/.test(v))
    && optional(f.order, v => ['DMY', 'MDY', 'YMD'].includes(v));
}

/** Tells whether a recipe is complete and only talks to the website it is named after. */
export function validRecipe(r) {
  if (!r || typeof r !== 'object' || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(r.name ?? '') || !text(r.search, 600)) return false;
  // The address itself must be fixed: only what follows the host may vary.
  const url = publicUrl(r.search);
  if (!url || r.search.split('/')[2].includes('{')) return false;
  const host = new URL(url).hostname;
  const page = r.page === undefined ? url : text(r.page, 600) && !r.page.split('/')[2]?.includes('{') && publicUrl(r.page);
  return !!page && [host, new URL(page).hostname].every(h => h === r.name || h.endsWith(`.${r.name}`))
    && ['html', 'json'].includes(r.format) && text(r.item)
    && optional(r.areas, v => v === 'fr-departments') && r.search.includes('{area}') === (r.areas !== undefined)
    && optional(r.countries, v => texts(v, 250))
    && optional(r.species, v => Object.entries(v).every(([k, l]) => SPECIES.includes(k) && texts(l)))
    && optional(r.titleWords, v => Object.entries(v).every(([k, l]) => ['cat', 'dog'].includes(k) && texts(l)))
    && (!!r.species || !!r.titleWords)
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
function monthNames(lang) {
  const names = [];
  for (const month of ['long', 'short']) {
    for (let m = 0; m < 12; m++) {
      const parts = new Intl.DateTimeFormat(lang, { day: 'numeric', month, timeZone: 'UTC' }).formatToParts(new Date(Date.UTC(2026, m, 5)));
      const name = letters(parts.find(p => p.type === 'month').value).replace(/\.$/, '');
      if (/\p{L}/u.test(name)) names.push([name, m + 1]);
    }
  }
  return names;
}

export function parseDate(value, order = 'YMD', lang) {
  let s = letters(value);
  if (lang) {
    for (const [name, n] of monthNames(lang)) {
      s = s.replace(new RegExp(`(?<!\\p{L})${name.replace(/[^\p{L}\p{N}]/gu, '\\$&')}(?!\\p{L})`, 'gu'), ` ${n} `);
    }
  }
  const m = s.match(order === 'YMD' ? /(?<!\d)(\d{4})\D{1,6}(\d{1,2})\D{1,6}(\d{1,2})(?!\d)/
    : /(?<!\d)(\d{1,2})\D{1,8}(\d{1,2})\D{1,8}(\d{4})(?!\d)/);
  if (!m) return null;
  const [y, mo, d] = (order === 'YMD' ? [m[1], m[2], m[3]] : order === 'DMY' ? [m[3], m[2], m[1]] : [m[3], m[1], m[2]]).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCMonth() === mo - 1 && date.getUTCDate() === d ? date.toISOString().slice(0, 10) : null;
}

const at = (value, dotted) => dotted.split('.').reduce((v, k) => (v != null && Object.hasOwn(Object(v), k) ? v[k] : undefined), value);

async function htmlItems(html, recipe) {
  const items = [];
  let item = null;
  const rewriter = new HTMLRewriter().on(recipe.item, {
    element(e) {
      if (item) return; // nested match: still the same listing
      items.push(item = {});
      for (const [k, f] of Object.entries(recipe.fields)) if (!f.select && f.attr) item[k] = e.getAttribute(f.attr) ?? '';
      e.onEndTag(() => { item = null; });
    },
    text(t) {
      for (const [k, f] of Object.entries(recipe.fields)) if (item && !f.select && !f.attr) item[k] = (item[k] ?? '') + t.text;
    },
  });
  for (const [k, f] of Object.entries(recipe.fields)) {
    if (!f.select) continue;
    let open = false;
    rewriter.on(recipe.item.split(',').map(i => `${i} ${f.select}`).join(','), {
      element(e) {
        open = !!item && item[k] === undefined; // the first match wins
        if (!open) return;
        item[k] = f.attr ? e.getAttribute(f.attr) ?? '' : '';
        if (f.attr) open = false; else e.onEndTag(() => { open = false; });
      },
      text(t) { if (open && item) item[k] += t.text; },
    });
  }
  await rewriter.transform(new Response(html)).text();
  return items.map(i => Object.fromEntries(Object.entries(i).map(([k, v]) => [k, tidy(decode(v))])));
}

function jsonItems(body, recipe) {
  const list = at(JSON.parse(body), recipe.item);
  if (!Array.isArray(list)) throw new Error('unexpected answer');
  return list.filter(i => !(recipe.skipIf && at(i, recipe.skipIf))).map(i => Object.fromEntries(
    Object.entries(recipe.fields).map(([k, f]) => [k, tidy(String(f.path.map(p => at(i, p)).find(v => v != null) ?? ''))])));
}

const hasWord = (title, words) => letters(title).split(/[^\p{L}]+/u).some(w => words.includes(w) || words.includes(w.replace(/s$/, '')));

/** Turns one page into listings. Throws when the page no longer looks the way the recipe expects. */
export async function parse(body, recipe, species) {
  if (recipe.expect && !body.includes(recipe.expect)) throw new Error('unexpected page');
  const raw = recipe.format === 'json' ? jsonItems(body, recipe) : await htmlItems(body, recipe);
  if (!raw.length && recipe.emptyText && !body.includes(recipe.emptyText)) throw new Error('unexpected page');
  const base = recipe.search.replace(/[?#].*$/, '');
  const out = [];
  for (const i of raw) {
    for (const [k, f] of Object.entries(recipe.fields)) {
      if (!i[k]) continue;
      if (f.ignore && i[k].includes(f.ignore)) i[k] = '';
      else if (f.replace) i[k] = i[k].replace(f.replace[0], () => f.replace[1]);
      if (i[k] && f.template) i[k] = f.template.replace('{value}', () => encodeURIComponent(i[k]));
    }
    const url = i.url && publicUrl(i.url, base);
    if (!url) continue;
    if (recipe.titleWords) {
      const found = Object.keys(recipe.titleWords).find(s => hasWord(i.title ?? '', recipe.titleWords[s])) ?? 'other';
      if (found !== species) continue;
    }
    const day = k => (i[k] ? parseDate(i[k], recipe.fields[k].order, recipe.fields[k].lang) : null);
    out.push({
      id: `${recipe.name}:${url}`, source: recipe.name, url, title: (i.title ?? '').slice(0, 200), place: (i.place ?? '').slice(0, 120),
      date: day('date'), posted: day('posted') ?? undefined, photo: i.photo ? publicUrl(i.photo, base) : null,
    });
  }
  // Listings without a usable link mean the website changed, not that there is nothing.
  if (raw.length && !out.length && !recipe.titleWords) throw new Error('unexpected page');
  return { listings: out, count: raw.length };
}

/** Does this recipe have something to offer for this place and pet? */
export const covers = (recipe, cfg) => (!recipe.areas || cfg.departments?.length > 0)
  && (!recipe.countries || recipe.countries.includes(cfg.country))
  && (!recipe.species || !!recipe.species[cfg.species]);

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (m, k) => (k in values ? encodeURIComponent(values[k]) : m));

/** Pages a person can open to look for themselves: [{ label, url }]. */
export const links = (recipe, cfg) => (recipe.areas ? cfg.departments : ['']).map(area => ({ label: area,
  url: fill(recipe.page ?? recipe.search, { area, species: recipe.species?.[cfg.species]?.[0] ?? '', page: 1, lat: cfg.lat, lng: cfg.lng, radiusKm: cfg.radiusKm, country: cfg.country ?? '' }) }));

/** Reads the website. onPage gets the listings as they come, and how many areas are done. */
export async function run(recipe, cfg, download = get, wait = sleep, onPage = () => {}) {
  const clean = ({ posted, ...l }) => l;
  const total = (recipe.areas ? cfg.departments.length : 1) * (recipe.species?.[cfg.species]?.length ?? 1);
  let done = 0;
  const out = new Map();
  let first = true;
  for (const area of recipe.areas ? cfg.departments : ['']) {
    for (const species of recipe.species?.[cfg.species] ?? ['']) {
      for (let page = 1; page <= (recipe.pages ?? 1); page++) {
        if (!first) await wait((recipe.delaySeconds ?? 2) * 1000);
        first = false;
        const values = { area, species, page, lat: cfg.lat, lng: cfg.lng, radiusKm: cfg.radiusKm, country: cfg.country ?? '' };
        const { listings, count } = await parse(await download(fill(recipe.search, values)), recipe, cfg.species);
        await onPage(listings.map(clean), { done, total });
        const before = out.size;
        for (const l of listings) out.set(l.id, l);
        // Newest first: stop at the last page, or once listings are older than the loss.
        const oldest = listings.at(-1)?.posted;
        if (!count || count < (recipe.pageSize ?? 1) || (page > 1 && listings.length && out.size === before)
          || (cfg.lostDate && oldest && oldest < cfg.lostDate)) break;
      }
      await onPage([], { done: ++done, total });
    }
  }
  return [...out.values()].map(clean);
}
