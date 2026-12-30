import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { FOUND_PHOTOS } from './paths.js';
import { log, read, withLock, write } from './store.js';
import { get, SOURCES } from './sources.js';
import { compare, FreeLimit, models } from './ai.js';
import { notify } from './notify.js';
import { t } from './text.js';

export const MATCH = 60;
const MAX_TRIES = 3;
const KEEP_DAYS = 120;
const FAILURES_BEFORE_WARNING = 6;
const PARALLEL = 3;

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

async function collect(cfg, listings, state) {
  const added = [];
  await Promise.all(Object.entries(SOURCES).map(async ([name, fetchAll]) => {
    try {
      const items = (await fetchAll(cfg)).filter(i => !cfg.lostDate || !i.date || i.date >= cfg.lostDate);
      state.failures[name] = 0;
      const fresh = items.filter(i => !listings[i.id]);
      log(`${name}: ${items.length} listing(s), ${fresh.length} new`);
      for (const item of fresh) {
        const listing = { ...item, firstSeen: new Date().toISOString(), status: 'pending', tries: 0 };
        if (item.photo) {
          try { listing.file = await fetchPhoto(item); } catch (e) { log(`photo of ${item.url}: ${e.message}`); }
        }
        if (!listing.file) listing.status = 'no-photo';
        listings[item.id] = listing;
        added.push(listing);
      }
    } catch (e) {
      state.failures[name] = (state.failures[name] ?? 0) + 1;
      log(`${name} failed (${state.failures[name]}): ${e.message}`);
      if (state.failures[name] === FAILURES_BEFORE_WARNING) {
        notify(t(cfg.lang, 'siteBroken', name), t(cfg.lang, 'siteBrokenText'));
      }
    }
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

export async function check() {
  const cfg = read('config', null);
  if (!cfg?.ready) { log('not configured yet'); return; }
  const ran = await withLock(async () => {
    const listings = read('listings', {});
    const state = { failures: {}, ...read('state', {}) };
    const save = () => { write('listings', listings); write('state', state); };

    const limit = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString();
    for (const [id, l] of Object.entries(listings)) {
      if (l.firstSeen < limit) {
        if (l.file) fs.rmSync(path.join(FOUND_PHOTOS, l.file), { force: true });
        delete listings[id];
      }
    }

    const added = await collect(cfg, listings, state);
    save();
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
  });
  if (!ran) log('another check is already running');
}
