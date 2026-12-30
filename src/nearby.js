// Who can help near the place of the loss. Only public directories are used, never an AI: it could invent a phone number.
import { get } from './net.js';
import { log, read, write } from './store.js';

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const DIRECTORY = 'https://api-lannuaire.service-public.gouv.fr/api/explore/v2.1/catalog/datasets/api-lannuaire-administration/records';
const COMMUNES = 'https://geo.api.gouv.fr/communes';
const KEEP_MS = 30 * 86_400_000;
// How far to look (km) and how many to show, nearest first.
const REACH = { hall: [12, 10], shelter: [70, 8], vet: [30, 15] };

const km = (a, b) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111;
const text = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 120) : '');
/** These end up in links, so anything unusual is dropped. */
export const phone = v => text(v).split(/[;,/]/)[0].trim().match(/^\+?[\d ().-]{3,24}$/)?.[0] ?? '';
export const email = v => text(v).split(/[;, ]/)[0].match(/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/)?.[0] ?? '';
export const website = v => {
  try { const u = new URL(/^https?:/i.test(v) ? v : `https://${text(v)}`); return v && u.hostname.includes('.') && !u.username ? u.href : ''; } catch { return ''; }
};

/** On the map, "animal shelter" is also used for sheds, stables and wildlife centres. */
function realShelter(tags, reachable) {
  const animals = tags.animal_shelter ?? '';
  if (animals && !/cat|dog|yes|chat|chien/i.test(animals)) return false;
  const known = reachable || tags.operator || tags['addr:street'] || animals;
  return !!(known || (tags.name && !tags.building));
}

export function parseOverpass({ elements = [] }, cfg) {
  const kinds = { veterinary: 'vet', animal_shelter: 'shelter', townhall: 'hall' };
  return elements.flatMap(({ type, id, lat, lon, center, tags = {} }) => {
    const at = { lat: lat ?? center?.lat, lng: lon ?? center?.lon }, kind = kinds[tags.amenity];
    if (!kind || !Number.isFinite(at.lat) || !Number.isFinite(at.lng)) return [];
    const tag = key => tags[`contact:${key}`] ?? tags[key];
    const reach = { phone: phone(tag('phone') ?? tag('mobile')), email: email(tag('email')), website: website(tag('website') ?? '') };
    if (kind === 'shelter' && !realShelter(tags, reach.phone || reach.email || reach.website)) return [];
    return [{ id: `${type}${id}`, kind, name: text(tags.name ?? tags.operator), town: text(tags['addr:city']), ...at, km: km(cfg, at), ...reach, source: `https://www.openstreetmap.org/${type}/${id}` }];
  });
}

const list = v => { try { return JSON.parse(v) ?? []; } catch { return []; } };
/** Town halls, from the official French directory. In France they are in charge of stray animals. */
export function parseDirectory({ results = [] }, cfg) {
  return results.flatMap(r => {
    const place = list(r.adresse).find(a => a.latitude && a.longitude);
    if (!place) return [];
    const at = { lat: Number(place.latitude), lng: Number(place.longitude) };
    return [{ id: `mairie${text(r.code_insee_commune)}`, kind: 'hall', name: text(r.nom), town: text(place.nom_commune), ...at, km: km(cfg, at),
      phone: phone(list(r.telephone)[0]?.valeur), email: email(r.adresse_courriel), website: website(list(r.site_internet)[0]?.valeur ?? '') }];
  });
}

async function overpass(query) {
  let error;
  for (const server of OVERPASS) {
    try { return await get(`${server}?${new URLSearchParams({ data: `[out:json][timeout:25];${query}` })}`, 'json', { tries: 2 }); } catch (e) { error = e; }
  }
  throw error;
}

async function townHalls(cfg, circle) {
  const { elements = [] } = await overpass(`rel[boundary=administrative]["ref:INSEE"][admin_level=8]${circle};out center tags 300;`);
  const codes = elements.map(e => ({ code: e.tags?.['ref:INSEE'], km: e.center ? km(cfg, { lat: e.center.lat, lng: e.center.lon }) : 999 }))
    .filter(c => /^\d[\dAB]\d{3}$/.test(c.code)).sort((a, b) => a.km - b.km).slice(0, 40).map(c => `"${c.code}"`);
  if (!codes.length) return [];
  const q = new URLSearchParams({ where: `pivot like "mairie" and code_insee_commune in (${codes})`,
    select: 'nom,telephone,adresse_courriel,adresse,site_internet,code_insee_commune', limit: 100 });
  // Several offices can serve one town: the first is enough.
  const seen = new Set();
  return parseDirectory(await get(`${DIRECTORY}?${q}`, 'json', { tries: 2 }), cfg).filter(h => !seen.has(h.id) && seen.add(h.id));
}

/** Nearest first, without doubles: the same place is often mapped twice. */
export function pick(all, kind) {
  const [reach, most] = REACH[kind], kept = [];
  for (const c of all.filter(x => x.kind === kind && x.km <= reach).sort((a, b) => a.km - b.km)) {
    const twin = kept.find(k => km(k, c) < 0.15 && (!k.name || !c.name || k.name === c.name));
    if (twin) for (const f of ['name', 'town', 'phone', 'email', 'website']) twin[f] ||= c[f];
    else kept.push(c);
  }
  return kept.slice(0, most);
}

/** Adds the missing town names. Nothing depends on them: without one, the distance is shown anyway. */
async function nameTowns(contacts, french) {
  const todo = contacts.filter(c => !c.town);
  if (!todo.length) return;
  try {
    if (french) {
      await Promise.all(todo.map(async c => { c.town = text((await get(`${COMMUNES}?lat=${c.lat}&lon=${c.lng}&fields=nom`, 'json', { tries: 2 }))[0]?.nom); }));
      return;
    }
    const { elements = [] } = await overpass(`(${todo.map(c => `node[place~"^(city|town|village)$"](around:8000,${c.lat},${c.lng});`).join('')});out;`);
    // A village must be close to count, a city spreads further.
    const spread = { city: 8, town: 4, village: 2 };
    for (const c of todo) {
      const ranked = elements.map(e => ({ name: e.tags?.name, d: km(c, { lat: e.lat, lng: e.lon }) / spread[e.tags?.place] })).filter(e => e.d <= 1).sort((a, b) => a.d - b.d);
      c.town = text(ranked[0]?.name);
    }
  } catch (e) { log(`town names: ${e.message}`); }
}

/** { contacts, failed }, kept a month because these addresses hardly change. */
export async function nearby(cfg) {
  const key = ['v2', cfg.lat, cfg.lng, cfg.country].join() /* v2: doubtful shelters left out */, kept = read('nearby', {});
  if (kept.key === key && Date.now() - kept.at < KEEP_MS) return { contacts: kept.contacts, failed: '' };
  const around = kind => `(around:${REACH[kind][0] * 1000},${cfg.lat},${cfg.lng})`;
  const french = cfg.country === 'FR';
  const parts = await Promise.allSettled([
    overpass(`(nwr[amenity=veterinary]${around('vet')};nwr[amenity=animal_shelter]${around('shelter')};${french ? '' : `nwr[amenity=townhall]${around('hall')};`});out center tags 2000;`).then(r => parseOverpass(r, cfg)),
    french ? townHalls(cfg, around('hall')) : [],
  ]);
  const all = parts.flatMap(p => p.value ?? []);
  const contacts = ['hall', 'shelter', 'vet'].flatMap(kind => pick(all, kind));
  await nameTowns(contacts, french);
  const failed = parts.find(p => p.reason)?.reason.message ?? '';
  if (failed) log(`people to contact: ${failed}`); else write('nearby', { key, at: Date.now(), contacts });
  return { contacts, failed };
}

/** What the user typed for the messages, and who has been contacted. Stays on this computer. */
export const letter = () => ({ owner: '', phone: '', marks: '', done: [], ...read('letter', {}) });
export function saveLetter(body) {
  const old = letter(), next = { ...old };
  for (const [f, max] of [['owner', 80], ['phone', 40], ['marks', 300]]) if (typeof body[f] === 'string') next[f] = body[f].slice(0, max);
  if (typeof body.id === 'string' && /^[a-z]+[\dAB]+$/.test(body.id)) {
    next.done = old.done.filter(id => id !== body.id);
    if (body.done === true) next.done.push(body.id);
  }
  write('letter', next);
  return next;
}
