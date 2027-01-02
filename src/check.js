import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { FOUND_PHOTOS } from './paths.js';
import { log, read, withLock, write } from './store.js';
import { get, sleep } from './net.js';
import { covers, links, recipes, run } from './recipes.js';
import { pause, pausedUntil } from './account.js';
import { discover, localRecipes, pagePhoto, retire } from './adapters.js';
import { farFrom } from './places.js';
import { sharedRecipes } from './shared.js';
import { facebook, LoginWall, pagesFor } from './facebook.js';
import { anyModel, compare, FreeLimit, models } from './ai.js';
import { CLOSE, likeness } from './alike.js';
import { notify } from './notify.js';
import { language, t } from './text.js';
import { isDue } from './timing.js';

export const MATCH = 60;
const MAX_TRIES = 3;
const KEEP_DAYS = 120;
const FAILURES_BEFORE_WARNING = 6;
const PARALLEL = 3;
const MINUTE = 60_000;

async function fetchPhoto(listing, onItsPage) {
  if (onItsPage) { listing.photo = pagePhoto(await get(listing.url), listing.url); await sleep(2000); }
  if (!listing.photo) return undefined;
  const bytes = await get(listing.photo, 'bytes');
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  const webp = String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  if (!(jpeg || png || webp) || bytes.length > 12_000_000) throw new Error('not a usable photo');
  const name = `${createHash('sha256').update(listing.id).digest('hex').slice(0, 24)}.jpg`;
  listing.print = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  fs.writeFileSync(path.join(FOUND_PHOTOS, name), bytes);
  return name;
}

/** Thrown when the user saves other settings during a check: it starts again at once. */
class Outdated extends Error {}

const source = (r, cfg) => ({ name: r.name, links: links(r, cfg), fetch: (onPage, seen) => run(r, cfg, { onPage, seen }), delay: r.delaySeconds, wide: r.wide, onItsPage: r.pagePhoto });

/** What to visit for these settings: [{ name, links, fetch }]. */
export async function plan(cfg) {
  // One recipe per website: ours, then the one written here (it may repair a shared one), then those of volunteers nearby.
  const names = new Set();
  const list = [...(await recipes()).filter(r => covers(r, cfg)), ...localRecipes(cfg), ...await sharedRecipes(cfg)]
    .filter(r => !names.has(r.name) && names.add(r.name)).map(r => source(r, cfg));
  const pages = pagesFor(cfg);
  if (pages.length) {
    list.push({ name: 'facebook.com',
      links: pages.map(url => ({ label: decodeURIComponent(url.split('/').filter(Boolean).at(-1)).replace('profile.php?id=', ''), url })),
      fetch: async onPage => {
        const { listings, errors } = await facebook(pages, cfg);
        for (const e of errors) log(`facebook.com: ${e}`);
        await onPage(listings, { done: 1, total: 1 });
        return { listings };
      } });
  }
  return list;
}

const wanted = (cfg, l) => !cfg.lostDate || !l.date || l.date >= cfg.lostDate;

async function collect(cfg, sources, listings, state, all, save, outdated) {
  const added = [];
  const known = new Set(Object.values(listings).map(l => l.url));
  await Promise.all(sources.map(async ({ name, fetch, delay, wide, onItsPage }) => {
    const site = state.sites[name];
    if (Date.now() < (site.pausedUntil ?? 0) || (!all && !isDue(name, site))) return;
    const store = async (items, reading) => {
      if (outdated()) throw new Outdated();
      site.reading = { ...reading, delay };
      // A whole country takes a while the first time: the latest first.
      if (wide) items = [...items].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
      let n = 0;
      for (const item of items) {
        if (wide && ++n % 10 === 0) { if (outdated()) throw new Outdated(); save(); }
        if (!wanted(cfg, item) || listings[item.id] || known.has(item.url)) continue;
        known.add(item.url);
        // Lists of a whole country: only what was found around here is kept.
        if (wide && await farFrom(cfg, item.place)) continue;
        const listing = { ...item, species: cfg.species, firstSeen: new Date().toISOString(), status: 'pending', tries: 0 };
        listing.title ||= t(cfg.lang, 'found', cfg.species);
        if (item.photo || onItsPage) {
          try { listing.file = await fetchPhoto(listing, onItsPage); } catch (e) { log(`photo of ${item.url}: ${e.message}`); }
        }
        if (!listing.file) listing.status = 'no-photo';
        // Several websites publish the same listing, with the very same photo: one is enough.
        const twin = listing.print && Object.values(listings).find(l => l.print === listing.print && l.source !== name && !l.same);
        if (twin) { Object.assign(listing, { same: twin.id, status: 'same' }); listings[item.id] = listing; continue; }
        listings[item.id] = listing;
        added.push(listing);
      }
      save();
    };
    try {
      Object.assign(site, { reading: { done: 0, total: 0 }, visited: 0 });
      save();
      const { listings: items, seen } = await fetch(store, site.seen);
      Object.assign(site, { visited: Date.now(), seen, error: undefined, pausedUntil: undefined });
      state.failures[name] = 0;
      log(`${name}: ${items.length} listing(s) read, ${added.filter(l => l.source === name).length} new`);
    } catch (e) {
      if (e instanceof Outdated) return;
      Object.assign(site, { visited: Date.now(), error: e instanceof LoginWall ? 'login' : String(e.message).slice(0, 200) });
      state.failures[name] = (state.failures[name] ?? 0) + 1;
      if (e instanceof LoginWall) site.pausedUntil = Date.now() + 3 * 60 * MINUTE;
      log(`${name} failed (${state.failures[name]}): ${e.message}`);
      if (state.failures[name] === FAILURES_BEFORE_WARNING) {
        notify(t(cfg.lang, 'siteBroken', name), t(cfg.lang, 'siteBrokenText'));
      }
    } finally {
      site.reading = undefined;
      save();
    }
  }));
  return added;
}

/** Compares waiting photos while websites are still being read: stop() tells when no more will come. */
async function sort(cfg, listings, state, save, stop, outdated, useAi, ready) {
  const compared = [], tried = new Set();
  const waiting = () => {
    const dismissed = read('dismissed', {});
    return Object.values(listings).filter(l => l.status === 'pending' && !tried.has(l.id) && !dismissed[l.id])
      // The free AI only answers a few times a day: what looks most like the pet comes first.
      .sort((a, b) => (b.alike ?? -1) - (a.alike ?? -1) || (b.date ?? '').localeCompare(a.date ?? ''));
  };
  if (Date.now() < pausedUntil(state)) {
    if (cfg.useAi) log(`AI paused until ${new Date(pausedUntil(state)).toISOString()}, ${waiting().length} photo(s) waiting`);
    return compared;
  }
  const list = await models();
  let limited = false;
  const work = async worker => {
    while (!limited && !outdated()) {
      const l = useAi() ? waiting().find(ready) : null;
      if (!l) {
        if (stop() && !(useAi() && waiting().length)) return;
        await sleep(300);
        continue;
      }
      tried.add(l.id);
      try {
        Object.assign(l, await anyModel(list, m => compare(m, path.join(FOUND_PHOTOS, l.file), cfg, worker)), { status: 'done' });
        state.aiRetryAt = 0;
        state.aiError = undefined;
        compared.push(l);
        log(`${l.score}/100 ${l.url}`);
      } catch (e) {
        if (e instanceof FreeLimit) {
          limited = true; // one quota covers all free models
          pause(state, e);
          log(`AI limit reached, ${waiting().length + 1} photo(s) waiting`);
        } else {
          l.tries++;
          if (l.tries >= MAX_TRIES) l.status = 'failed';
          state.aiError = String(e.message).slice(0, 200);
          log(`comparison failed (${l.tries}) for ${l.url}: ${e.message}`);
        }
      }
      save();
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, (_, i) => work(i)));
  return compared;
}

const distanceKm = (a, b) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111;

function forget(listings, unwanted) {
  for (const [id, l] of Object.entries(listings)) {
    if (!unwanted(l)) continue;
    if (l.file) fs.rmSync(path.join(FOUND_PHOTOS, l.file), { force: true });
    delete listings[id];
  }
}

const searchKey = c => JSON.stringify([c.species, c.lat, c.lng, c.radiusKm, c.lostDate, c.departments, c.facebook, c.pages]);

async function checkOnce(cfg, all, outdated) {
  retire();
  const listings = read('listings', {});
  const state = { failures: {}, sites: {}, ...read('state', {}) };
  const save = () => { write('listings', listings); write('state', state); };

  const limit = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
  forget(listings, l => l.firstSeen < limit);
  // Another kind of pet, or a place further away: this is a new search.
  const { species, lat, lng } = cfg;
  if (state.search && (state.search.species !== species || distanceKm(state.search, cfg) > cfg.radiusKm)) forget(listings, () => true);
  forget(listings, l => !wanted(cfg, l));
  for (const l of Object.values(listings)) if (l.same && !listings[l.same]) Object.assign(l, { same: undefined, status: 'pending' }); // the other one is gone
  // Only what changes the websites' answers calls for reading them all again.
  const key = searchKey(cfg);
  if (state.search?.key !== key) for (const site of Object.values(state.sites)) Object.assign(site, { visited: 0, seen: undefined });
  state.search = { species, lat, lng, key };

  const sources = await plan(cfg);
  for (const old of [state.failures, state.sites]) {
    for (const name of Object.keys(old)) if (!sources.some(s => s.name === name)) delete old[name];
  }
  for (const { name, links: pages } of sources) Object.assign(state.sites[name] ??= {}, { links: pages, reading: undefined });
  save();

  // Websites near this place that nobody listed: each one is read as soon as OpenCode has written its recipe.
  const more = async () => {
    const found = [];
    try {
      await discover(cfg, cfg.lang, { stop: outdated, again: all, useAi: cfg.useAi && Date.now() >= pausedUntil(state),
        broken: Object.keys(state.failures).filter(n => state.failures[n] >= FAILURES_BEFORE_WARNING),
        onSite: async recipe => {
          const s = source(recipe, cfg);
          state.sites[s.name] = { links: s.links };
          state.failures[s.name] = 0;
          found.push(...await collect(cfg, [s], listings, state, true, save, outdated));
        } });
    } catch (e) {
      if (e instanceof Outdated) throw e;
      if (e instanceof FreeLimit) pause(state, e);
      log(`local websites: ${e.message}`);
      save();
    }
    return found;
  };

  let collected = false;
  const near = likeness(listings, { save, stop: () => collected, outdated });
  const [added, compared] = await Promise.all([
    Promise.all([collect(cfg, sources, listings, state, all, save, outdated), more()]).then(l => l.flat()).finally(() => { collected = true; }),
    sort(cfg, listings, state, save, () => collected, outdated, () => read('config', cfg).useAi, near.ready),
    near.done,
  ]);

  const matches = compared.filter(l => l.score >= MATCH).sort((a, b) => b.score - a.score);
  const unsorted = added.filter(l => l.status !== 'done').sort((a, b) => (b.alike ?? -1) - (a.alike ?? -1)), first = unsorted[0]?.alike >= CLOSE ? unsorted[0] : null;
  if (matches.length) {
    const best = matches[0];
    notify(t(cfg.lang, 'match', cfg.petName, matches.length),
      `${best.title}, ${best.place} (${best.score}/100)\n${best.reason}`, best.url);
  }
  if (unsorted.length && !outdated()) {
    notify(t(cfg.lang, 'unsorted', unsorted.length), first ? t(cfg.lang, 'closest', [first.title, first.place].filter(Boolean).join(', ')) : t(cfg.lang, 'unsortedText'),
      first || unsorted.length === 1 ? unsorted[0].url : undefined);
  }
  state.lastCheck = new Date().toISOString();
  save();
}

/** all: visit every website now, instead of only those whose turn has come. */
export async function check({ all = false } = {}) {
  const settings = fallback => { const c = read('config', fallback); return c && { ...c, lang: language() }; };
  let cfg = settings(null);
  if (!cfg?.ready) { log('not configured yet'); return; }
  if (read('home', null)) return; // the pet is back
  const ran = await withLock(async () => {
    for (let before; searchKey(cfg) !== before; cfg = settings(cfg)) {
      const now = before = searchKey(cfg);
      await checkOnce(cfg, all, () => !!read('home', null) || searchKey(settings(cfg)) !== now);
      all = false;
    }
  });
  if (!ran) log('another check is already running');
}
