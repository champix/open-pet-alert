import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { FOUND_PHOTOS } from './paths.js';
import { log, read, withLock, write } from './store.js';
import { get } from './net.js';
import { covers, recipes, run } from './recipes.js';
import { facebook, LoginWall, pagesFor } from './facebook.js';
import { compare, FreeLimit, models } from './ai.js';
import { notify } from './notify.js';
import { language, t } from './text.js';

export const MATCH = 60;
const MAX_TRIES = 3;
const KEEP_DAYS = 120;
const FAILURES_BEFORE_WARNING = 6;
const PARALLEL = 3;
const MINUTE = 60_000;

async function fetchPhoto(listing) {
  const bytes = await get(listing.photo, 'bytes');
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50;
  const webp = String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  if (!(jpeg || png || webp) || bytes.length > 12_000_000) throw new Error('not a usable photo');
  const name = `${createHash('sha256').update(listing.id).digest('hex').slice(0, 24)}.jpg`;
  fs.writeFileSync(path.join(FOUND_PHOTOS, name), bytes);
  return name;
}

/** What to visit for these settings: [{ name, everyMs, fetch }]. */
export async function plan(cfg) {
  const list = (await recipes()).filter(r => covers(r, cfg))
    .map(r => ({ name: r.name, everyMs: 55 * MINUTE, fetch: () => run(r, cfg) }));
  const pages = pagesFor(cfg);
  if (pages.length) {
    list.push({ name: 'facebook.com', everyMs: 14 * MINUTE, fetch: async () => {
      const { listings, errors } = await facebook(pages, cfg);
      for (const e of errors) log(`facebook.com: ${e}`);
      return listings;
    } });
  }
  return list;
}

async function collect(cfg, listings, state, all, save) {
  const added = [];
  const sources = await plan(cfg);
  for (const known of [state.failures, state.sites]) {
    for (const name of Object.keys(known)) if (!sources.some(s => s.name === name)) delete known[name];
  }
  const known = new Set(Object.values(listings).map(l => l.url));
  await Promise.all(sources.map(async ({ name, everyMs, fetch }) => {
    const site = state.sites[name] ??= {};
    if (Date.now() < (site.pausedUntil ?? 0) || (!all && Date.now() - (site.visited ?? 0) < everyMs)) return;
    site.visited = Date.now();
    try {
      const items = (await fetch()).filter(i => !cfg.lostDate || !i.date || i.date >= cfg.lostDate);
      state.failures[name] = 0;
      site.found = items.length;
      const fresh = items.filter(i => !listings[i.id] && !known.has(i.url));
      log(`${name}: ${items.length} listing(s), ${fresh.length} new`);
      for (const item of fresh) {
        const listing = { ...item, species: cfg.species, firstSeen: new Date().toISOString(), status: 'pending', tries: 0 };
        listing.title ||= t(cfg.lang, 'found', cfg.species);
        if (item.photo) {
          try { listing.file = await fetchPhoto(item); } catch (e) { log(`photo of ${item.url}: ${e.message}`); }
        }
        if (!listing.file) listing.status = 'no-photo';
        listings[item.id] = listing;
        added.push(listing);
      }
    } catch (e) {
      state.failures[name] = (state.failures[name] ?? 0) + 1;
      if (e instanceof LoginWall) site.pausedUntil = Date.now() + 3 * 60 * MINUTE;
      log(`${name} failed (${state.failures[name]}): ${e.message}`);
      if (state.failures[name] === FAILURES_BEFORE_WARNING) {
        notify(t(cfg.lang, 'siteBroken', name), t(cfg.lang, 'siteBrokenText'));
      }
    }
    save();
  }));
  return added;
}

async function sort(cfg, listings, state, save) {
  const queue = Object.values(listings).filter(l => l.status === 'pending')
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  const compared = [];
  if (!cfg.useAi || !queue.length) return compared;
  if (Date.now() < (state.aiRetryAt ?? 0)) {
    log(`AI paused until ${new Date(state.aiRetryAt).toISOString()}, ${queue.length} photo(s) waiting`);
    return compared;
  }
  const list = await models();
  let current = 0;
  const work = async worker => {
    for (let l; current < list.length && (l = queue.shift());) {
      const mine = current;
      try {
        Object.assign(l, await compare(list[mine], path.join(FOUND_PHOTOS, l.file), cfg, worker), { status: 'done' });
        state.aiRetryAt = 0;
        compared.push(l);
        log(`${l.score}/100 ${l.url}`);
      } catch (e) {
        if (e instanceof FreeLimit) {
          queue.unshift(l);
          state.aiRetryAt = Date.now() + e.retryAfterMs;
          current = list.length; // one quota covers all free models
          log(`free AI limit reached, ${queue.length} photo(s) waiting`);
        } else {
          l.tries++;
          if (l.tries >= MAX_TRIES) l.status = 'failed';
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

async function checkOnce(cfg, all) {
  const listings = read('listings', {});
  const state = { failures: {}, sites: {}, ...read('state', {}) };
  const save = () => { write('listings', listings); write('state', state); };

  const limit = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
  forget(listings, l => l.firstSeen < limit);
  // Another kind of pet, or a place further away: this is a new search.
  const { species, lat, lng } = cfg;
  if (state.search && (state.search.species !== species || distanceKm(state.search, cfg) > cfg.radiusKm)) forget(listings, () => true);
  state.search = { species, lat, lng };
  save();

  const added = await collect(cfg, listings, state, all, save);
  const compared = await sort(cfg, listings, state, save);

  const matches = compared.filter(l => l.score >= MATCH).sort((a, b) => b.score - a.score);
  const unsorted = added.filter(l => l.status !== 'done');
  if (matches.length) {
    const best = matches[0];
    notify(t(cfg.lang, 'match', cfg.petName, matches.length),
      `${best.title}, ${best.place} (${best.score}/100)\n${best.reason}`, best.url);
  }
  if (unsorted.length) {
    notify(t(cfg.lang, 'unsorted', unsorted.length), t(cfg.lang, 'unsortedText'),
      unsorted.length === 1 ? unsorted[0].url : undefined);
  }
  state.lastCheck = new Date().toISOString();
  save();
}

/** all: visit every website now, instead of only those whose turn has come. */
export async function check({ all = false } = {}) {
  const settings = fallback => { const c = read('config', fallback); return c && { ...c, lang: language() }; };
  let cfg = settings(null);
  if (!cfg?.ready) { log('not configured yet'); return; }
  const ran = await withLock(async () => {
    for (let before; JSON.stringify(cfg) !== before; cfg = settings(cfg)) {
      // Settings saved during a check: start again with the new ones.
      if (before) all = true;
      before = JSON.stringify(cfg);
      await checkOnce(cfg, all);
    }
  });
  if (!ran) log('another check is already running');
}
