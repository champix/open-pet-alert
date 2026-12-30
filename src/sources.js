// One adapter per website. Each returns [{ id, source, url, title, place, date, photo }]
// and throws when the page no longer looks the way it expects.

const UA = 'found-pet-checker/0.1';

export async function get(url, type = 'text') {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, 'Accept-Language': 'fr-FR,fr;q=0.9' },
    signal: AbortSignal.timeout(40_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return type === 'bytes' ? new Uint8Array(await res.arrayBuffer()) : res[type]();
}

// The three kinds of pet offered to the user, as each website names them.
const PETALERT_FR = { cat: [1], dog: [2], other: [3, 4, 8] };
const PETALERT_GLOBAL = { cat: 'cat', dog: 'dog', other: 'other,farm,bird,lagomorph,rodent' };
export const SPECIES = Object.keys(PETALERT_FR);

export function speciesOf(title) {
  if (/\bchat(te|on|onne)?s?\b/i.test(title)) return 'cat';
  return /\bchien(ne)?s?\b|\bchiots?\b/i.test(title) ? 'dog' : 'other';
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decode = s => s
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
const plain = html => decode(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre',
  'octobre', 'novembre', 'décembre'];
const iso = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

export function parsePetAlertFr(html) {
  if (!html.includes('name="reference"')) throw new Error('unexpected page');
  const out = [];
  for (const [, link, block] of html.matchAll(/<a href="(\/fr\/alerte-decouverte\/[^"]+)">([\s\S]*?)<\/a>/g)) {
    const photo = block.match(/src="(\/fr\/image\/[^"]+)"/)?.[1];
    const date = block.match(/itemprop="date">\s*(\d{2})\.(\d{2})\.(\d{4})/);
    const place = block.match(/<span class="badgekey badge-dark col-12 ">([\s\S]*?)<\/span>/)?.[1];
    out.push({
      id: `petalert.fr:${link.match(/\/(\d+)-/)?.[1] ?? link}`,
      source: 'petalert.fr',
      url: `https://www.petalert.fr${link}`,
      title: plain(block.match(/<h6[^>]*>([\s\S]*?)<\/h6>/)?.[1] ?? '') || 'Animal trouvé',
      place: place ? plain(place) : '',
      date: date ? iso(date[3], date[2], date[1]) : null,
      photo: photo ? `https://www.petalert.fr${photo.replace('-small-', '-standard-')}` : null,
    });
  }
  return out;
}

export function parsePetAlertGlobal(json) {
  if (!Array.isArray(json?.items)) throw new Error('unexpected answer');
  return json.items.filter(i => !i.resolvedAt).map(i => ({
    id: `petalertglobal.com:${i.publicId}`,
    source: 'petalertglobal.com',
    url: `https://www.petalertglobal.com/fr/alerts/${encodeURIComponent(i.publicId)}`,
    title: `${{ cat: 'Chat', dog: 'Chien' }[i.species] ?? 'Animal'} ${i.type === 'SEEN' ? 'aperçu' : 'trouvé'}`,
    place: i.city ?? '',
    date: (i.eventAt ?? i.publishedAt ?? '').slice(0, 10) || null,
    photo: i.photoUrl ? new URL(i.photoUrl, 'https://www.petalertglobal.com').href : null,
  }));
}

export function parseAlerteAnimal(html, species) {
  const blocks = [...html.matchAll(/<a href="(https:\/\/alerte-animal\.fr\/[^"]+)" class="animal_link">([\s\S]*?)<\/a>/g)];
  if (!blocks.length && !html.includes('Aucun animal trouvé')) throw new Error('unexpected page');
  const out = [];
  for (const [, url, block] of blocks) {
    const title = plain(block.match(/<h3>([\s\S]*?)<\/h3>/)?.[1] ?? '');
    if (speciesOf(title) !== species) continue;
    const photo = block.match(/<img src="([^"]+)"/)?.[1];
    const date = plain(block).match(/(\d{1,2})(?:er)? ([a-zéû]+) (\d{4})/i);
    const month = date ? MONTHS.indexOf(date[2].toLowerCase()) + 1 : 0;
    const place = block.match(/animal_info_ville[^>]*>([\s\S]*?)<\/div>/)?.[1];
    out.push({
      id: `alerte-animal.fr:${url}`,
      source: 'alerte-animal.fr',
      url,
      title,
      place: place ? plain(place).replace(/^À\s+/, '') : '',
      date: month ? iso(date[3], month, date[1]) : null,
      photo: photo && !photo.includes('nopic') ? photo : null,
    });
  }
  return out;
}

const MAX_PAGES = 4;

export const SOURCES = {
  'petalert.fr': async cfg => {
    const out = [];
    for (const dep of cfg.departments) {
      for (const category of PETALERT_FR[cfg.species]) {
        out.push(...parsePetAlertFr(await get(
          `https://www.petalert.fr/fr/animaux-trouves/?pet_category=${category}&province_id=${dep}&reference=`)));
      }
    }
    return out;
  },
  'petalertglobal.com': async cfg => {
    const out = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const q = new URLSearchParams({
        lat: cfg.lat, lng: cfg.lng, radiusKm: cfg.radiusKm, page, postedWithinDays: 30,
        types: 'FOUND,SEEN', species: PETALERT_GLOBAL[cfg.species], market: 'fr',
      });
      const json = await get(`https://www.petalertglobal.com/api/search?${q}`, 'json');
      out.push(...parsePetAlertGlobal(json));
      // Newest first: stop at the last page, or once listings are older than the loss.
      const oldest = json.items.at(-1)?.publishedAt?.slice(0, 10);
      if (json.items.length < json.pageSize || (cfg.lostDate && oldest < cfg.lostDate)) break;
    }
    return out;
  },
  'alerte-animal.fr': async cfg => {
    const out = [];
    for (const dep of cfg.departments) {
      out.push(...parseAlerteAnimal(
        await get(`https://alerte-animal.fr/animaux-trouves/?departement=${dep}`), cfg.species));
    }
    return out;
  },
};

const GEO = 'https://geo.api.gouv.fr/communes';

export async function searchTown(name) {
  const q = new URLSearchParams({ fields: 'nom,centre,codeDepartement,codesPostaux', boost: 'population', limit: 8 });
  q.set(/^\d{5}$/.test(name) ? 'codePostal' : 'nom', name);
  return (await get(`${GEO}?${q}`, 'json')).map(c => ({
    name: c.nom, department: c.codeDepartement, postcode: c.codesPostaux?.[0] ?? '',
    lat: c.centre.coordinates[1], lng: c.centre.coordinates[0],
  }));
}

/** Departments touched by the search circle, sampled at the centre and around the edge. */
export async function departmentsAround(lat, lng, radiusKm) {
  const points = [[lat, lng]];
  for (let a = 0; a < 360; a += 45) {
    const r = a * Math.PI / 180;
    points.push([lat + radiusKm / 111 * Math.cos(r),
      lng + radiusKm / (111 * Math.cos(lat * Math.PI / 180)) * Math.sin(r)]);
  }
  const found = await Promise.all(points.map(([a, o]) =>
    get(`${GEO}?lat=${a.toFixed(4)}&lon=${o.toFixed(4)}&fields=codeDepartement`, 'json')));
  return [...new Set(found.flat().map(c => c.codeDepartement))];
}
