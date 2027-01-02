import fs from 'node:fs';
import path from 'node:path';
import { get } from './net.js';
import { APP, DATA } from './paths.js';
import { read, write } from './store.js';

const GEO = 'https://geo.api.gouv.fr/communes';
const PHOTON = 'https://photon.komoot.io/api/';

/** Finds towns and postcodes anywhere in the world, with OpenStreetMap data. */
export function parsePlaces(json) {
  const seen = new Set();
  return (json.features ?? []).flatMap(({ properties: p, geometry }) => {
    const [lng, lat] = geometry?.coordinates ?? [];
    const area = p.osm_key === 'place' || p.osm_key === 'boundary';
    if (!area || !p.name || !p.countrycode || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
    const near = p.city && p.city !== p.name ? p.city : p.type === 'city' ? null : p.county;
    const name = [...new Set([p.name, near, p.state, p.country])].filter(Boolean).join(', ');
    if (seen.has(name)) return [];
    seen.add(name);
    return [{ name, country: p.countrycode.toUpperCase(), lat, lng }];
  });
}

export async function searchPlaces(name, lang) {
  const ask = async layers => {
    const q = new URLSearchParams({ q: name, limit: 8, lang: lang === 'fr' ? 'fr' : 'en' });
    for (const l of layers) q.append('layer', l);
    return parsePlaces(await get(`${PHOTON}?${q}`, 'json', { tries: 2, waitMs: 1000 }));
  };
  // Postcodes are only found without a layer; town names are better with one.
  if (!/\d/.test(name)) return ask(['city', 'district', 'locality']);
  const [french, world] = await Promise.all([/^\d{5}$/.test(name) ? frenchPostcode(name).catch(() => []) : [], ask([])]);
  return lang === 'fr' ? [...french, ...world] : [...world, ...french];
}

/** Names a point picked on the map: the closest hamlet, village or town. Null at sea. */
export async function placeAt(lat, lng, lang) {
  const q = new URLSearchParams({ lat, lon: lng, radius: 20, lang: lang === 'fr' ? 'fr' : 'en' });
  for (const l of ['city', 'district', 'locality']) q.append('layer', l);
  const [found] = parsePlaces(await get(`https://photon.komoot.io/reverse?${q}`, 'json', { tries: 2, waitMs: 1000 }));
  return found ? { ...found, lat, lng } : null;
}

const frenchPostcode = async code => (await get(`${GEO}?codePostal=${code}&fields=nom,centre,codesPostaux&limit=20`, 'json'))
  .map(c => ({ name: `${c.nom} (${code}), France`, country: 'FR', lat: c.centre.coordinates[1], lng: c.centre.coordinates[0] }));

// France and its neighbours, where a search circle can reach a French department.
const NEAR_FRANCE = ['FR', 'BE', 'LU', 'DE', 'CH', 'IT', 'MC', 'ES', 'AD', 'GP', 'MQ', 'GF', 'RE', 'YT'];

/** French departments touched by the search circle, nearest first, sampled at the centre and on three rings. */
export async function departmentsAround(lat, lng, radiusKm, country) {
  if (!NEAR_FRANCE.includes(country)) return [];
  const points = [[lat, lng]];
  for (const km of [radiusKm / 3, radiusKm * 2 / 3, radiusKm]) {
    for (let a = 0; a < 360; a += 45) {
      const r = a * Math.PI / 180;
      points.push([lat + km / 111 * Math.cos(r), lng + km / (111 * Math.cos(lat * Math.PI / 180)) * Math.sin(r)]);
    }
  }
  const found = await Promise.all(points.map(([a, o]) =>
    get(`${GEO}?lat=${a.toFixed(4)}&lon=${o.toFixed(4)}&fields=codeDepartement`, 'json')));
  return [...new Set(found.flat().map(c => c.codeDepartement))];
}

/** Regions of this name in this country, with the box around each. Some websites only tell the region. */
export async function searchRegions(name, country) {
  const land = new Intl.DisplayNames('en', { type: 'region' }).of(country), q = new URLSearchParams({ q: `${name}, ${land}`, limit: 8, lang: 'en' });
  for (const l of ['state', 'county']) q.append('layer', l);
  const { features = [] } = await get(`${PHOTON}?${q}`, 'json', { tries: 2, waitMs: 1000 });
  const same = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return features.filter(({ properties: p }) => p.countrycode?.toUpperCase() === country && same(p.name).includes(same(name)) && p.extent?.length === 4 && p.extent[0] < p.extent[2])
    .map(({ properties: p, geometry: g }) => ({ country, lat: g.coordinates[1], lng: g.coordinates[0], box: p.extent }));
}

export const plain = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’`]/g, "'").replace(/\bsaint(e?)\b/g, 'st$1').replace(/[\s-]+/g, ' ').trim();
/** A county is part of its region. */
const inRegion = (spot, code) => spot.region === code || spot.region.startsWith(`${code}/`);
const kmBetween = (a, b) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111;

/** The towns of a country (towns/, from GeoNames), read once from GitHub and then kept here. { regions: Map, names: Map }, or null. */
const TOWNS_URL = 'https://raw.githubusercontent.com/champix/open-pet-alert/main/towns';
export function parseTowns(text) {
  const regions = new Map(), names = new Map(), boxes = new Map();
  const add = (map, key, value) => { if (map.has(key)) map.get(key).push(value); else map.set(key, [value]); };
  for (const line of text.split('\n')) {
    const f = line.split('\t');
    if (line[0] === '=') { regions.set(f[0].slice(1), f[1]); continue; }
    if (f.length < 4) continue;
    const spot = { name: f[0], lat: +f[1], lng: +f[2], region: f[3] };
    for (const code of new Set([f[3], f[3].split('/')[0]])) { const b = boxes.get(code); if (b) { b[0] = Math.min(b[0], spot.lng); b[1] = Math.max(b[1], spot.lat); b[2] = Math.max(b[2], spot.lng); b[3] = Math.min(b[3], spot.lat); } else boxes.set(code, [spot.lng, spot.lat, spot.lng, spot.lat]); }
    for (const n of new Set([f[0], ...(f[4]?.split('|') ?? [])].map(plain))) add(names, n, spot);
  }
  const areas = new Map();
  for (const [code, name] of regions) if (boxes.has(code)) {
    const box = boxes.get(code), area = { code, box, lat: (box[1] + box[3]) / 2, lng: (box[0] + box[2]) / 2 };
    // French departments are often written by their number.
    if (/\/(\d\d|2[AB]|97\d)$/.test(code)) add(areas, `(${code.split('/')[1]})`, area);
    for (const n of new Set([plain(name), plain(name).replace(/ (region|district|province|county|parish|state|oblast|prefecture)$|^(province|provincia|provincia autonoma|region|state|county|city metropolitana|citta metropolitana|departement|departamento|kreis|landkreis) (of |de la |de |di |du |des |de l'|d'|da )?/g, ''), ...(/^[A-Z]{2,3}$/.test(code) ? [code.toLowerCase()] : [])])) add(areas, n, area);
  }
  return { names, areas, regions };
}
/** A file of towns/, or null. */
async function townFile(name) {
  for (const dir of [path.join(APP, 'towns'), path.join(DATA, 'towns')]) try { return fs.readFileSync(path.join(dir, name), 'utf8'); } catch { /* not here yet */ }
  if (process.env.OPA_OFFLINE_RECIPES) return null;
  try {
    const text = await get(`${TOWNS_URL}/${name}`, 'text', { tries: 2, waitMs: 1000 });
    fs.mkdirSync(path.join(DATA, 'towns'), { recursive: true }); fs.writeFileSync(path.join(DATA, 'towns', name), text);
    return text;
  } catch { return null; }
}
const loaded = new Map();
export function towns(country) {
  if (!/^[A-Z]{2}$/.test(country ?? '')) return Promise.resolve(null);
  if (!loaded.has(country)) loaded.set(country, (async () => {
    const text = await townFile(`${country}.txt`);
    if (text) return parseTowns(text);
    loaded.delete(country); return null;
  })());
  return loaded.get(country);
}

/** Where a text says it is, without asking anyone: [{ lat, lng, box? }], several when places share a name. Empty: not known. */
export function spotsIn(text, land) {
  if (!land) return [];
  // "Levin, LEVIN", "Bristol BS3", "10553 Berlin", "Boca, FL", "Clifton (Bristol)"
  // "TOULOUSE Entrée le 30/12/2026": the date is not a place.
  const parts = String(text).slice(0, 160).replace(/(\s+\p{L}+){0,2}\s+\d{1,2}[/.]\d{1,2}[/.]\d{2,4}.*$/u, '').split(/[^\p{L}\p{N}'’ .-]+| - /u).map(p => plain(p.replace(/\b(?=[\w-]*\d)[\w-]+\b/g, ' ').replace(/^(in|near|at|à|en|bei|nahe|cerca de|vicino a) /i, ''))).filter(p => p.length > 1);
  const number = String(text).match(/\(\s*(\d\d|2[AB]|97\d)\s*\)/)?.[1];
  const regions = [...parts.flatMap(p => land.areas.get(p) ?? []), ...(number && land.areas.get(`(${number})`)) || []], found = [];
  for (const p of parts) {
    if (NOT_TOWNS.has(p)) continue;
    let here = land.names.get(p);
    // "Balsam Lake WI": the state comes last.
    if (!here) { const m = p.match(/^(.+) ([a-z]{2,3})$/), area = m && land.areas.get(m[2]); if (area) { here = land.names.get(m[1]); if (here) regions.push(...area); } }
    if (here) found.push(...here.map(h => ({ ...h, whole: true })));
  }
  const inside = found.filter(f => regions.some(r => inRegion(f, r.code)));
  if (inside.length) return inside;
  if (found.length) return found;
  return regions;
}

// Words that are also the name of a town somewhere.
const NOT_TOWNS = new Set('found lost missing stray cat dog cats dogs male female black white grey gray brown ginger orange red blue green gold silver tabby young old large small medium mixed domestic short long hair home street road near this that the and with near march april may june july august union center centre central park beach lake hill king queen prince lady max bella rex buddy other unknown collar tag orleans persian siamese bengal german french english labrador boxer shepherd manx maine american male femelle noir noire blanc blanche gris grise roux rousse tigre tigree beige marron negro negra blanco blanca dorado dorada atigrado atigrada macho hembra adulto adulta canela rubio pardo preto preta branco branca castanho amarelo schwarz weiss grau braun rot getigert mannlich weiblich kastriert nero nera bianco bianca grigio rosso maschio femmina zwart wit grijs bruin rood brindle black tan cream fawn blonde medio grande pequeno joven cachorro perro perra gato gata chat chien'.split(' '));
/** The town said somewhere inside a text: "Found Dog Akita Ware Hertfordshire SG12" gives "Ware, Hertfordshire". Empty when not sure. */
export function townIn(text, land) {
  if (!land) return '';
  const slug = /^(https?:\/|\/)/.test(text), clean = slug ? decodeURIComponent(text.replace(/%(?![0-9a-f]{2})/gi, '')).replace(/[?#].*$/, '').split('/').filter(Boolean).slice(-2).join(' ').replace(/[-_+]+/g, ' ') : String(text).slice(0, 700);
  const words = [...clean.matchAll(/[\p{L}'’.-]+|\d[\w-]*|[,;|()]/gu)].map(m => m[0]), out = [], areas = [];
  for (let i = 0; i < words.length; i++) for (let n = Math.min(5, words.length - i); n > 0; n--) {
    const part = words.slice(i, i + n), said = part.join(' '), key = plain(said.replace(/[.,]+$/, ''));
    if (part.some(w => /^[\d,;|()]/.test(w)) || key.length < 2 || (!slug && !/^\p{Lu}/u.test(said))) continue;
    if (land.areas.has(key) && (key.length > 3 || (/^[A-Z]{2,3}$/.test(said) && i > 0) || (slug && i > words.length - 4))) areas.push({ i, n, said, all: land.areas.get(key) });
    if (key.length < 3 || (n === 1 && NOT_TOWNS.has(key)) || !land.names.has(key)) continue;
    const before = plain(words[i - 1] ?? ''), led = /^(in|near|at|around|from|a|à|en|de|bei|nahe|em|te|près|cerca|vicino|presso)$/.test(before);
    out.push({ i, n, said, led, all: land.names.get(key) });
  }
  for (const t of out) { t.area = areas.find(a => (a.i >= t.i + t.n || a.i + a.n <= t.i) && a.all.some(r => t.all.some(x => inRegion(x, r.code)))); t.score = (t.area ? 4 - Math.min(2, Math.abs(t.area.i - t.i - t.n) / 3) : 0) + (t.led ? 1.5 : 0) + t.n * 0.4 + (slug ? t.i / words.length : 0) + (t.said.length > 5 ? 0.2 : 0); }
  const best = out.sort((a, b) => b.score - a.score)[0], name = s => (slug ? s.replace(/(?<!\p{L})\p{L}/gu, c => c.toUpperCase()) : s);
  if (best?.area) return `${name(best.said)}, ${/^[a-z]{2}$/.test(best.area.said) ? best.area.said.toUpperCase() : name(best.area.said)}`;
  if (best && (best.led || best.n > 1 || (slug && best.i >= words.length - 3))) return name(best.said);
  return areas.length === 1 && areas[0].said.length > 4 ? name(areas[0].said) : '';
}

const WHERE = { en: ['GB', 'US', 'CA', 'AU', 'NZ', 'IE'], fr: ['FR', 'BE', 'CH'] };
const called = (t, country, land, lang) => { const [state, county] = t.region.split('/'); return [...new Set([t.name, county && land.regions.get(t.region), land.regions.get(state), new Intl.DisplayNames([lang], { type: 'region' }).of(country)])].filter(Boolean).join(', '); };
// Which countries to look in (towns/world-*.txt, made by tools/world.mjs), so that nobody is limited to the countries of their language.
const world = new Map();
function worldFile(name) {
  if (!world.has(name)) world.set(name, townFile(name).then(text => { if (!text) world.delete(name); return text ?? ''; }));
  return world.get(name);
}
/** Countries with a town in the squares of one degree around this spot. */
async function countriesNear(lat, lng) {
  const text = `\n${await worldFile('world-near.txt')}`, out = new Set(), wide = NEAR_KM / 111 / Math.max(0.05, Math.cos(lat * Math.PI / 180));
  for (let a = Math.floor(lat - NEAR_KM / 111); a <= Math.floor(lat + NEAR_KM / 111); a++) for (let o = Math.floor(lng - wide); o <= Math.floor(lng + wide); o++) {
    const key = `\n${a},${((o + 180) % 360 + 360) % 360 - 180}\t`, at = text.indexOf(key);
    if (at >= 0) for (const c of text.slice(at + key.length, text.indexOf('\n', at + 1)).split(' ')) out.add(c);
  }
  return [...out];
}
/** One file per first letter: a search only downloads what it needs. */
export const namesFile = name => `world-names-${/^[a-z]/.test(name) ? name[0] : '0'}.txt`;
/** Countries with a town of this name first, then those where a name starts like this; those where it is a large town come first. */
async function countriesCalled(name) {
  const text = name ? await worldFile(namesFile(name)) : '', best = new Map();
  // The lines are in order: find the first one by halves.
  let low = 0, high = text.length;
  while (low < high) { const start = text.lastIndexOf('\n', ((low + high) >> 1) - 1) + 1; if (text.slice(start, text.indexOf('\t', start)) < name) low = text.indexOf('\n', start) + 1 || text.length; else high = start; }
  for (let at = low, n = 0; n < 3000 && name && text.startsWith(name, at); n++) {
    const end = text.indexOf('\n', at), [said, list] = text.slice(at, end).split('\t'); at = end + 1;
    if (said !== name && name.length < 3) continue;
    for (const c of list.split(' ')) { const score = +c.slice(2) + (said === name ? 0 : 1e6); if (score < (best.get(c.slice(0, 2)) ?? Infinity)) best.set(c.slice(0, 2), score); }
  }
  return [...best].sort((a, b) => a[1] - b[1]).slice(0, 5).map(([c]) => c);
}
/** When the map service does not answer: the same search in the lists of towns. hints: the countries this user is likely to mean. */
export async function townsLike(text, hints, lang) {
  const parts = String(text).split(',').map(plain).filter(Boolean), last = countries().get(parts.at(-1)), said = last instanceof Set ? [...last] : [], out = [];
  let listed = [], missing = false;
  // A list that cannot be had: that is not the same as no town of this name.
  const land_ = async c => { const land = await towns(c); if (!land && (said.includes(c) || listed.includes(c))) missing = true; return land; };
  const look = async (c, rank, names) => {
    const land = await land_(c); if (!land || !names.length) return;
    const at = names.slice(1).flatMap(p => land.areas.get(p) ?? []), fits = t => !at.length || at.some(a => inRegion(t, a.code));
    let n = 0; const add = (list, rank) => { for (const t of list) if (fits(t)) { n++; out.push({ rank, name: called(t, c, land, lang), country: c, lat: t.lat, lng: t.lng }); } };
    add(land.names.get(names[0]) ?? [], rank);
    // The largest towns come first in the lists.
    if (names[0].length > 2) { n = 0; for (const [k, list] of land.names) { if (n > 20) break; if (k !== names[0] && k.startsWith(names[0])) add(list, 10 + rank + n); } }
  };
  if (said.length && parts.length > 1) for (const c of said) await look(c, 0, parts.slice(0, -1));
  else if (parts.length) {
    listed = await countriesCalled(parts[0]);
    const home = [...new Set([...hints, ...(WHERE[lang] ?? WHERE.en)])], far = listed.filter(c => !home.includes(c));
    for (const c of home) await look(c, 0, parts);
    for (const c of far) await look(c, 1, parts);
    // Only the name of a country: its largest towns.
    if (said.length && !out.some(p => p.rank < 10)) for (const c of said) { const land = await land_(c); for (const [list] of [...land?.names.values() ?? []].slice(0, 200)) out.push({ rank: 2, name: called(list, c, land, lang), country: c, lat: list.lat, lng: list.lng }); }
  }
  if (!out.length && (missing || (parts.length && !await worldFile(namesFile(parts[0]))))) throw new Error('no list of towns');
  const seen = new Set();
  return out.sort((a, b) => a.rank - b.rank).filter(p => !seen.has(p.name) && seen.add(p.name)).slice(0, 8).map(({ rank, ...p }) => p);
}
/** The closest town, when the map service does not answer. Null at sea. */
const NEAR_KM = 20;
export async function townNear(lat, lng, hints, lang) {
  let best = null, missing = false;
  const near = await countriesNear(lat, lng);
  for (const c of new Set([...near, ...hints])) { const land = await towns(c); missing ||= !land && near.includes(c); for (const list of land?.names.values() ?? []) for (const t of list) { const km = kmBetween({ lat, lng }, t); if (km < (best?.km ?? NEAR_KM)) best = { km, t, c, land }; } }
  // Without the lists, nobody knows: that is not the same as no town.
  if (!best && (missing || !await worldFile('world-near.txt'))) throw new Error('no list of towns');
  return best && { name: called(best.t, best.c, best.land, lang), country: best.c, lat, lng };
}

// The map service is free and shared: a check asks it for this many unknown names at most. The others are for the next checks.
const MOST_ASKED = 20; let asked = 0;
// Towns do not move: each is asked for once.
const spots = new Map(Object.entries(read('spots', {})));
const remember = () => write('spots', Object.fromEntries([...spots].slice(-4000)));
const abroad = new Map();
/** Country codes by name, in the languages of most users; each code is a key too. */
function countries() {
  if (!abroad.size) for (const lang of ['en', 'fr', 'es', 'pt', 'de', 'it', 'nl']) {
    const names = new Intl.DisplayNames([lang], { type: 'region', fallback: 'none' });
    for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) { const c = String.fromCharCode(a, b), n = names.of(c); if (n) { const k = plain(n); abroad.set(k, (abroad.get(k) ?? new Set()).add(c)); abroad.set(c, true); } }
  }
  return abroad;
}
/** "Avellaneda, AR", "La Paz - Bolivia": does the text end with the name or the code of another country? */
export function foreign(text, country, land) {
  const last = String(text).split(/[,()–—|]| - /).map(p => p.trim()).filter(Boolean).at(-1) ?? '', key = plain(last);
  if (last === text.trim() || !country) return false;
  // "CA" is also California, and Georgia a state: what is known in this country comes first.
  if (land?.areas.has(key) || land?.names.has(key)) return false;
  if (/^[A-Z]{2}$/.test(last)) return !!land && last !== country && countries().has(last);
  const said = countries().get(key); return !!said && !said.has(country);
}
/** Is this place, as written in a listing, clearly outside the search? Not known: false, so that nothing near is lost. */
export async function farFrom(cfg, place, find = searchPlaces, regions = find === searchPlaces ? searchRegions : async () => []) {
  const name = String(place ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!name) return false;
  // A region: the distance to its closest edge.
  const within = (v, a, b) => Math.min(Math.max(v, Math.min(a, b)), Math.max(a, b));
  const near = p => kmBetween(cfg, p.box ? { lat: within(cfg.lat, p.box[1], p.box[3]), lng: within(cfg.lng, p.box[0], p.box[2]) } : p) <= cfg.radiusKm * 1.5;
  // Several places share a name: one of them being near is enough to keep the listing.
  // Overseas: other islands, thousands of kilometres away.
  if (cfg.country === 'FR' && /\(\s*9[78]\d\s*\)/.test(name)) return true;
  const land = await towns(cfg.country), known = find === searchPlaces ? spotsIn(name, land) : [];
  if (foreign(name, cfg.country, land)) return true;
  if (known.length) return !known.some(near);
  const key = `${cfg.country} ${name}`;
  if (!spots.has(key)) {
    // Suburbs and hamlets. One question per second at most: this map service is free and shared.
    const pause = () => find === searchPlaces && new Promise(ok => setTimeout(ok, 1000));
    try {
      // Every French town, even the smallest, is in the official list.
      const town = cfg.country === 'FR' && find === searchPlaces && name.split(/[,(]/)[0].trim(), official = town ? (await get(`${GEO}?nom=${encodeURIComponent(town)}&fields=nom,centre&limit=20`, 'json', { tries: 1 }).catch(() => [])).filter(c => plain(c.nom) === plain(town)) : [];
      if (official.length) { spots.set(key, official.map(c => ({ lat: c.centre.coordinates[1], lng: c.centre.coordinates[0] }))); remember(); return !spots.get(key).some(near); }
      if (find === searchPlaces && ++asked > MOST_ASKED) return true;
      await pause();
      const found = (await find(name, 'en')).filter(p => p.country === cfg.country);
      // A far suburb can have the name of a region close by.
      if (!found.some(near)) { await pause(); found.push(...await regions(name, cfg.country)); }
      spots.set(key, found.map(({ lat, lng, box }) => ({ lat, lng, box })));
      if (find === searchPlaces) remember();
    } catch { return false; }
  }
  const found = spots.get(key);
  return found.length > 0 && !found.some(near);
}

/** How many of these texts are places of this country. The map service is only asked, a few times, when the list of towns does not know. */
export async function arePlaces(texts, country, find = searchPlaces) {
  const land = await towns(country), known = texts.filter(t => spotsIn(t, land).length && !foreign(t, country, land)).length;
  if (known >= texts.length / 2 || !texts.length) return known / Math.max(1, texts.length);
  let good = known, asked = 0;
  for (const t of texts.filter(t => !spotsIn(t, land).length).slice(0, 2)) {
    asked++; if (find === searchPlaces) await new Promise(ok => setTimeout(ok, 1000));
    const name = String(t).replace(/\s+/g, ' ').trim().slice(0, 80), parts = plain(name).split(/[^\p{L}\p{N}' -]+/u).map(p => p.replace(/\d/g, '').trim());
    // Its name must be written in the text: the map service also answers with places that only look alike.
    if ((await find(name, 'en').catch(() => [])).some(p => p.country === country && p.name.split(', ').slice(0, -1).some(n => parts.includes(plain(n))))) good++;
  }
  return good / (known + asked);
}
