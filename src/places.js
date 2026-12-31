import { get } from './net.js';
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

// Towns do not move: each is asked for once.
const spots = new Map(Object.entries(read('spots', {})));
const remember = () => write('spots', Object.fromEntries([...spots].slice(-4000)));
/** Is this place, as written in a listing, clearly outside the search? Not known: false, so that nothing near is lost. */
export async function farFrom(cfg, place, find = searchPlaces, regions = find === searchPlaces ? searchRegions : async () => []) {
  const name = String(place ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!name) return false;
  const key = `${cfg.country} ${name}`;
  // A region: the distance to its closest edge.
  const within = (v, a, b) => Math.min(Math.max(v, Math.min(a, b)), Math.max(a, b));
  const spot = p => (p.box ? { lat: within(cfg.lat, p.box[1], p.box[3]), lng: within(cfg.lng, p.box[0], p.box[2]) } : p);
  const near = q => { const p = spot(q); return Math.hypot(p.lat - cfg.lat, (p.lng - cfg.lng) * Math.cos(cfg.lat * Math.PI / 180)) * 111 <= cfg.radiusKm * 1.5; };
  if (!spots.has(key)) {
    // One question per second at most: this map service is free and shared.
    const pause = () => find === searchPlaces && new Promise(ok => setTimeout(ok, 1000));
    try {
      await pause();
      const found = (await find(name, 'en')).filter(p => p.country === cfg.country);
      // A far suburb can have the name of a region close by.
      if (!found.some(near)) { await pause(); found.push(...await regions(name, cfg.country)); }
      spots.set(key, found.map(({ lat, lng, box }) => ({ lat, lng, box })));
      if (find === searchPlaces) remember();
    } catch { return false; }
  }
  // Several places share a name: one of them being near is enough to keep the listing.
  const found = spots.get(key);
  return found.length > 0 && !found.some(near);
}

const plain = s => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Is this text the name of a place of this country? Its name must be written in it: the map service also answers with places that only look alike. */
export async function isPlace(text, country, find = searchPlaces) {
  const name = String(text).replace(/\s+/g, ' ').trim().slice(0, 80);
  if (name.length < 3) return false;
  if (find === searchPlaces) await new Promise(ok => setTimeout(ok, 1000));
  const parts = plain(name).split(/[^\p{L}\p{N}' -]+/u).map(p => p.replace(/\d/g, '').trim());
  return (await find(name, 'en').catch(() => [])).some(p => p.country === country && p.name.split(', ').slice(0, -1).some(n => parts.includes(plain(n)) || (plain(n).length > 4 && plain(name).includes(plain(n)))));
}
