import fs from 'node:fs';
import path from 'node:path';
import { APP } from './paths.js';
import { get, publicUrl } from './net.js';

const MAP_URL = 'https://raw.githubusercontent.com/champix/open-pet-alert/main/map.json';
export const validMap = m => ['{z}', '{x}', '{y}'].every(k => m?.tiles?.includes?.(k)) && !!publicUrl(m.tiles) && !!publicUrl(m.creditUrl) && typeof m.credit === 'string';

/** Where the map images come from. Read from the project's repository, so that it can change without an update. */
export let map = JSON.parse(fs.readFileSync(path.join(APP, 'map.json'), 'utf8'));
export async function refreshMap() {
  if (process.env.OPA_OFFLINE_RECIPES) return;
  try { const shared = JSON.parse(await get(MAP_URL, 'text', { tries: 1 })); if (validMap(shared)) map = shared; } catch { /* the bundled one works too */ }
}
