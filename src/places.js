import { get } from './net.js';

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
