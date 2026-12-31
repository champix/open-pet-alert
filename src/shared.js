// Recipes written on one volunteer's computer and useful to everyone who loses a pet in the same area.
// The app sends one to the relay (relay/relay.js), which posts it on GitHub, where it is tested (tools/adapters.mjs) and approved.
import fs from 'node:fs';
import path from 'node:path';
import { APP } from './paths.js';
import { get, publicUrl, sleep } from './net.js';
import { SPECIES, validRecipe } from './recipes.js';

const REPO = 'https://raw.githubusercontent.com/champix/open-pet-alert/main';
export const REACH_KM = 40;
const number = (v, most) => typeof v === 'number' && Math.abs(v) <= most;

/** What travels: how to read a website, for which animal, and roughly where. Nothing about the pet or its owner. */
export const pack = (recipe, cfg) => ({ v: 1, country: cfg.country, species: cfg.species, lat: Math.round(cfg.lat * 10) / 10, lng: Math.round(cfg.lng * 10) / 10, km: REACH_KM, recipe });

export function validShared(e) {
  return !!e && e.v === 1 && /^[A-Z]{2}$/.test(e.country ?? '') && SPECIES.includes(e.species) && number(e.lat, 90) && number(e.lng, 180) && number(e.km, 200) && e.km > 0
    && Object.keys(e).every(k => ['v', 'country', 'species', 'lat', 'lng', 'km', 'recipe'].includes(k))
    && validRecipe(e.recipe) && !e.recipe.areas && JSON.stringify(e).length <= 6000;
}

const km = (a, b) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111;
/** Those that fit this search, the nearest first, one per website. */
export function fitting(list, cfg) {
  const names = new Set();
  return list.filter(e => validShared(e) && e.country === cfg.country && e.species === cfg.species && (e.recipe.wide || km(cfg, e) <= e.km))
    .sort((a, b) => km(cfg, a) - km(cfg, b)).map(e => e.recipe).filter(r => !names.has(r.name) && names.add(r.name));
}

const bundled = (file, fallback) => { try { return JSON.parse(fs.readFileSync(path.join(APP, file), 'utf8')); } catch { return fallback; } };
async function fresh(file, fallback) {
  if (process.env.OPA_OFFLINE_RECIPES) return bundled(file, fallback);
  try { return JSON.parse(await get(`${REPO}/${file}`, 'text', { tries: 1 })); } catch { return bundled(file, fallback); }
}

export async function sharedRecipes(cfg) {
  if (!/^[A-Z]{2}$/.test(cfg.country ?? '')) return [];
  const list = await fresh(`adapters/${cfg.country}.json`, []);
  return Array.isArray(list) ? fitting(list, cfg) : [];
}

/** Where to send a recipe: read from GitHub, so that the relay can move without anyone updating. Null: sharing is closed. */
export async function relay() {
  const url = (await fresh('relay.json', {}))?.url;
  return typeof url === 'string' ? publicUrl(url) : null;
}

export async function send(entry, { to, post = fetch, wait = sleep } = {}) {
  const url = to ?? await relay();
  if (!url || !validShared(entry)) throw new Error('cannot be shared');
  // GitHub sometimes hiccups. Sending twice is harmless: the relay recognises what it already has.
  for (let n = 1; ; n++) {
    const r = await post(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(entry), redirect: 'error', signal: AbortSignal.timeout(20_000) });
    if (r.ok) return;
    if (r.status !== 502 || n === 3) throw new Error(`HTTP ${r.status}`);
    await wait(n * 3000);
  }
}
