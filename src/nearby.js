// Who can help near the place of the loss: public directories first, then the web (see web.js).
import { get, sleep } from './net.js';
import { askAbout, detailsOf, queries, readResults, search } from './web.js';
import { FreeLimit } from './ai.js';
import { language } from './text.js';
import { log, read, write } from './store.js';

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const DIRECTORY = 'https://api-lannuaire.service-public.gouv.fr/api/explore/v2.1/catalog/datasets/api-lannuaire-administration/records';
const COMMUNES = 'https://geo.api.gouv.fr/communes';
const KEEP_MS = 30 * 86_400_000;
// How far to look (km) and how many to show, nearest first.
const REACH = { hall: [12, 10], shelter: [70, 15], vet: [30, 20] };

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
    try { return await get(`${server}?${new URLSearchParams({ data: `[out:json][timeout:25];${query}` })}`, 'json', { tries: 1, timeoutMs: 12_000 }); } catch (e) { error = e; }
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


const plain = v => String(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const slug = v => plain(v).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const same = v => (v ?? '').replace(/\D/g, '').slice(-9);
const COMMON = new Set('clinique cabinet veterinaire veterinaires docteur dr vet refuge association asso spa les des aux the animal animaux animalier animaliere clinic veterinary shelter clinica veterinaria centro centre mairie pour chats chat chiens chien'.split(' '));
const ownWords = v => (plain(v).match(/[a-z0-9]{3,}/g) ?? []).filter(w => !COMMON.has(w));

/** Adds places found elsewhere: completes the ones we know, appends the others. */
export function merge(known, extra) {
  const all = known.map(c => ({ ...c }));
  for (const c of extra) {
    const mine = ownWords(c.name), number = same(c.phone);
    const twin = all.find(k => k.kind === c.kind && km(k, c) < 12 && ((number && number === same(k.phone)) || (() => {
      const theirs = ownWords(k.name);
      return mine.length && theirs.length && (mine.every(w => theirs.includes(w)) || theirs.every(w => mine.includes(w)));
    })()));
    if (twin) { for (const f of ['name', 'phone', 'email', 'website']) if (!twin[f] && c[f]) { twin[f] = c[f]; twin.source = c.source; } } else all.push({ ...c });
  }
  // A place without a name or any contact is no use once a real one is known in the same town.
  const named = new Set(all.filter(c => c.name && (c.phone || c.email)).map(c => `${c.kind} ${plain(c.town)}`));
  return all.filter(c => c.name || c.phone || c.email || !named.has(`${c.kind} ${plain(c.town)}`));
}

/** Where a town is, if it is close enough to matter. */
const located = new Map();
async function locate(town, cfg) {
  const key = `${plain(town)} ${cfg.lat} ${cfg.lng}`;
  if (located.has(key)) return located.get(key);
  let spots = [];
  if (cfg.country === 'FR') {
    // "Ducey" is also Ducey-les-Chéris, but "Bretagne" is no town.
    const parts = v => plain(v).replace(/\bste?\b/g, m => (m === 'st' ? 'saint' : 'sainte')).match(/[a-z]+/g) ?? [], mine = parts(town.replace(/\s+cedex.*$/i, ''));
    spots = (await get(`${COMMUNES}?${new URLSearchParams({ nom: mine.join(' '), fields: 'nom,centre', type: 'commune-actuelle,commune-associee-deleguee', limit: 20 })}`, 'json', { tries: 3 }))
      .filter(c => c.centre && mine.length && mine.every((w, n) => parts(c.nom)[n] === w)).map(c => ({ town: c.nom, lat: c.centre.coordinates[1], lng: c.centre.coordinates[0] }));
  } else {
    const q = new URLSearchParams({ q: town, lat: cfg.lat, lon: cfg.lng, limit: 5 });
    for (const l of ['city', 'district', 'locality']) q.append('layer', l);
    spots = ((await get(`https://photon.komoot.io/api/?${q}`, 'json', { tries: 2, waitMs: 1000 })).features ?? []).map(f => ({ lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] }));
  }
  const best = spots.map(p => ({ ...p, km: km(cfg, p) })).sort((a, b) => a.km - b.km)[0] ?? null;
  located.set(key, best && best.km <= REACH.shelter[0] ? best : null);
  return located.get(key);
}
const code = v => { let h = 7n; for (const c of v) h = (h * 31n + BigInt(c.codePointAt(0))) % 9007199254740881n; return String(h); };
const calm = v => (v === v.toUpperCase() ? v.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, m => m.toUpperCase()) : v);
async function place(found, cfg) {
  const out = [], todo = [...found];
  // The French service is fast; Photon asks for one request at a time.
  await Promise.all(Array.from({ length: cfg.country === 'FR' ? 6 : 1 }, async () => {
    for (let c; (c = todo.shift());) {
      const at = await locate(c.town, cfg).catch(e => { log(`where is ${c.town}: ${e.message}`); return null; });
      if (at) out.push({ website: '', phone: '', email: '', ...c, id: `web${code(plain(c.name + c.town))}`, ...at, name: calm(c.name) });
    }
  }));
  return out;
}

/** French shelters and associations, from the department pages of secondechance.org. */
export async function parseSecondeChance(html, species) {
  const found = []; let card = null, part = null;
  const add = f => ({ element() { if (card) part = f; }, text(t) { if (card && part === f) { card[f] += t.text; if (t.lastInTextNode) part = null; } } });
  await new HTMLRewriter()
    .on('a.sc-action[href^="/refuge/"]', { element(e) { card = { path: e.getAttribute('href'), name: '', town: '', badges: '' }; found.push(card); } })
    .on('a.sc-action h2', add('name')).on('a.sc-action p.org', { text(t) { if (card) card.town += t.text; } }).on('a.sc-action .sc-badge', { text(t) { if (card) card.badges += `${t.text} `; } })
    .transform(new Response(html)).text();
  const wanted = { cat: /chat/i, dog: /chien/i }[species], clean = v => text(v.replace(/&#0?39;|&rsquo;/g, "'").replace(/&amp;/g, '&'));
  return found.filter(c => c.name && c.town && (!wanted || !c.badges.trim() || wanted.test(c.badges)))
    .map(c => ({ kind: 'shelter', name: clean(c.name), town: clean(c.town).replace(/\s*\(\w+\)$/, ''), source: `https://www.secondechance.org${c.path}`, website: `https://www.secondechance.org${c.path}` }));
}
async function secondeChance(cfg, onStep) {
  const found = [], list = cfg.departments ?? [];
  for (const [i, dep] of list.entries()) {
    onStep(i, list.length);
    try {
      if (i) await sleep(1000);
      const d = await get(`https://geo.api.gouv.fr/departements/${dep}?fields=nom,region`, 'json', { tries: 2 });
      found.push(...await parseSecondeChance(await get(`https://www.secondechance.org/refuge/${slug(d.region.nom)}/${slug(d.nom)}`, 'text', { tries: 2 }), cfg.species));
    } catch (e) { log(`secondechance.org, department ${dep}: ${e.message}`); }
  }
  return place(found, cfg);
}

/** The biggest towns nearby: small villages are hardly ever named in web pages. */
async function mainTowns(cfg) {
  const { elements = [] } = await overpass(`node[place~"^(city|town)$"](around:25000,${cfg.lat},${cfg.lng});out;`);
  return elements.map(e => ({ name: e.tags?.name, weight: (Number(e.tags?.population) || 3000) / (5 + km(cfg, { lat: e.lat, lng: e.lon })) }))
    .filter(e => e.name).sort((a, b) => b.weight - a.weight).slice(0, 3).map(e => e.name);
}

const keyOf = cfg => ['v3', cfg.lat, cfg.lng, cfg.country, cfg.species].join();
const keep = value => write('nearby', value);
let job = null;

// What takes longer goes on in the background, step by step, while the first contacts are already shown.
async function lookFurther(cfg, saved) {
  const step = (name, done, total) => { job = { key: saved.key, step: name, done, total }; };
  const add = extra => { const all = merge(saved.contacts, extra); saved.contacts = ['hall', 'shelter', 'vet'].flatMap(kind => pick(all, kind)); keep(saved); };
  if (!saved.directory && cfg.country === 'FR') {
    step('directory');
    add(await secondeChance(cfg, (n, t) => step('directory', n, t)));
    saved.directory = true;
    keep(saved);
  }
  try {
    step('search');
    const towns = await mainTowns(cfg).catch(() => []);
    const vague = c => c.kind === 'hall' || c.phone || !ownWords(c.name).length;
    const general = queries(cfg, towns, language()), missing = saved.contacts.filter(c => !vague(c)).slice(0, 20);
    const pages = await search([...general, ...askAbout(missing, cfg, language())], (n, t) => step('search', n, t));
    for (const c of missing) {
      const d = detailsOf(c, ownWords(c.name), pages, cfg);
      if (d.phone) Object.assign(c, { phone: d.phone, email: c.email || d.email, source: d.source });
    }
    const local = [cfg.place.split(',')[0], ...towns].map(plain);
    saved.pages = pages.filter(p => p.kind === 'lost' && local.some(n => plain(p.title + p.content).includes(n))).slice(0, 6).map(({ url, title }) => ({ url, title: text(title) || url }));
    saved.web = { at: Date.now(), ai: false };
    keep(saved);
    if (cfg.useAi) {
      step('read');
      add(await place(await readResults(pages.filter(p => p.kind !== 'about'), cfg, towns), cfg));
      saved.web = { at: Date.now(), ai: true };
    }
  } catch (e) {
    log(`web search: ${e.message}`);
    saved.web = { at: saved.web?.at, error: e instanceof FreeLimit ? 'limit' : text(e.message), retryAt: Date.now() + (e instanceof FreeLimit ? e.retryAfterMs : 15 * 60_000) };
  }
  keep(saved);
}

/** { contacts, failed, step, web, pages }. Kept a month, because these addresses hardly change. */
export async function nearby(cfg, again = false) {
  const key = keyOf(cfg);
  let saved = read('nearby', {}), failed = '';
  if (saved.key !== key || Date.now() - saved.at > KEEP_MS) {
    const around = kind => `(around:${REACH[kind][0] * 1000},${cfg.lat},${cfg.lng})`;
    const french = cfg.country === 'FR';
    const parts = await Promise.allSettled([
      overpass(`(nwr[amenity=veterinary]${around('vet')};nwr[amenity=animal_shelter]${around('shelter')};${french ? '' : `nwr[amenity=townhall]${around('hall')};`});out center tags 2000;`).then(r => parseOverpass(r, cfg)),
      french ? townHalls(cfg, around('hall')) : [],
    ]);
    const all = parts.flatMap(p => p.value ?? []);
    const contacts = ['hall', 'shelter', 'vet'].flatMap(kind => pick(all, kind));
    await nameTowns(contacts, french);
    failed = parts.find(p => p.reason)?.reason.message ?? '';
    saved = { key, at: Date.now(), contacts };
    if (failed) { log(`people to contact: ${failed}`); return { contacts, failed }; }
    keep(saved);
  }
  const webDue = (!saved.web?.at || saved.web.error || (cfg.useAi && !saved.web.ai)) && (again || !(saved.web?.retryAt > Date.now()));
  if (!job && (webDue || (!saved.directory && cfg.country === 'FR'))) {
    job = { key, step: 'directory' };
    lookFurther(cfg, saved).catch(e => log(`people to contact: ${e.message}`)).finally(() => { job = null; });
  }
  return { contacts: saved.contacts, failed, job: job?.key === key ? job : null, web: saved.web ?? null, pages: saved.pages ?? [] };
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
