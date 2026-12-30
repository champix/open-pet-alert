// Run with: bun test   (or: BUN_BE_BUN=1 opencode test)
import { afterAll, beforeAll, expect, mock, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'opa-test-'));
process.env.OPA_HOME = home;
const R = { ...await import('../src/recipes.js'), recipesFile: JSON.parse(fs.readFileSync(new URL('../recipes.json', import.meta.url), 'utf8')) };
const F = await import('../src/facebook.js');
const U = await import('../src/update.js');
const { publicUrl } = await import('../src/net.js');
const { parsePlaces } = await import('../src/places.js');
const { parseEvents, FreeLimit } = await import('../src/ai.js');
const { withLock, write } = await import('../src/store.js');
const { serve } = await import('../src/server.js');

// Stand-ins for the websites, the AI and the desktop notifications, used by the tests of a whole check.
const fake = { events: [], notes: [], page: null, ai: null };
const net = { ...await import('../src/net.js') }, ai = { ...await import('../src/ai.js') }, desktop = { ...await import('../src/notify.js') };
mock.module('../src/net.js', () => ({ ...net, sleep: ms => net.sleep(Math.min(ms, 40)),
  get: async (url, type) => (type === 'bytes' ? new Uint8Array([0xff, 0xd8, 0xff]) : fake.page(url)) }));
mock.module('../src/ai.js', () => ({ ...ai, models: async () => ['m'], compare: async (...a) => fake.ai(...a) }));
mock.module('../src/notify.js', () => ({ ...desktop, notify: title => { fake.notes.push(title); return true; } }));
process.env.OPA_OFFLINE_RECIPES = '1';
const { check } = await import('../src/check.js');
const { read } = await import('../src/store.js');

let base, server, cookie;
beforeAll(async () => {
  const started = await serve();
  server = started.server;
  base = `http://127.0.0.1:${server.port}`;
  const r = await fetch(started.url, { redirect: 'manual' });
  expect(r.status).toBe(303);
  cookie = r.headers.get('set-cookie').split(';')[0];
});
afterAll(() => { server.stop(true); fs.rmSync(home, { recursive: true, force: true }); });

const recipe = name => R.recipesFile.find(r => r.name === name);
const parse = async (html, name, species) => (await R.parse(html, recipe(name), species)).listings;

test('petalert.fr listings', async () => {
  const html = `<input name="reference"><a href="/fr/alerte-decouverte/380392-chat-trouve"><h6 class="card-title"><i></i> Chat trouv&eacute; </h6>
    <img src="/fr/image/380392-pet-alert-small-1.jpg"><span class="badgekey badge-dark col-12 ">Saint-L&#xF4;</span>
    <span class="badgekey badge-dark col-5" itemprop="date">09.12.2026</span></a>`;
  expect(await parse(html, 'petalert.fr', 'cat')).toEqual([{ id: 'petalert.fr:https://www.petalert.fr/fr/alerte-decouverte/380392-chat-trouve',
    source: 'petalert.fr', url: 'https://www.petalert.fr/fr/alerte-decouverte/380392-chat-trouve', title: 'Chat trouvé', place: 'Saint-Lô',
    date: '2026-12-09', posted: undefined, photo: 'https://www.petalert.fr/fr/image/380392-pet-alert-standard-1.jpg' }]);
  await expect(parse('<html>maintenance</html>', 'petalert.fr', 'cat')).rejects.toThrow();
});

test('petalertglobal.com listings, without solved ones', async () => {
  const items = [{ publicId: 'F1', type: 'FOUND', species: 'dog', city: 'Brécey', publishedAt: '2026-12-30T12:00:00Z', photoUrl: '/p' },
    { publicId: 'F2', type: 'SEEN', species: 'cat', resolvedAt: '2026-12-30' }];
  const out = await parse(JSON.stringify({ items }), 'petalertglobal.com', 'dog');
  expect(out.length).toBe(1);
  expect(out[0]).toMatchObject({ url: 'https://www.petalertglobal.com/fr/alerts/F1', place: 'Brécey', date: '2026-12-30', photo: 'https://www.petalertglobal.com/p' });
  await expect(parse('{"error":{}}', 'petalertglobal.com', 'dog')).rejects.toThrow();
});

test('alerte-animal.fr listings, filtered by species', async () => {
  const item = (t, d) => `<a href="https://alerte-animal.fr/animaux-trouves/x-${t.length}/" class="animal_link"><img src="https://alerte-animal.fr/nopic.png"><h3>${t}</h3><div class="animal_info_date">Le ${d}</div><div class="animal_info_ville margin">À Ormes (45)</div></a>`;
  const html = item('Chatte trouvée', '2 août 2026') + item('Chienne trouvée', '1er mai 2026') + item('Rat trouvé', '3 mai 2026');
  const get = (h, s) => parse(h, 'alerte-animal.fr', s);
  expect((await get(html, 'cat'))[0]).toMatchObject({ place: 'Ormes (45)', date: '2026-08-02', photo: null });
  expect((await get(html, 'dog'))[0].date).toBe('2026-05-01');
  expect((await get(html, 'other')).map(l => l.title)).toEqual(['Rat trouvé']);
  expect(await get('animaux-trouves Aucun animal trouvé', 'cat')).toEqual([]);
  await expect(get('<html>animaux-trouves</html>', 'cat')).rejects.toThrow();
});

test('dates in several languages', () => {
  expect(R.parseDate('12/30/2026', 'MDY')).toBe('2026-12-30');
  expect(R.parseDate('3. März 2026', 'DMY', 'de')).toBe('2026-03-03');
  expect(R.parseDate('5 de diciembre de 2026', 'DMY', 'es')).toBe('2026-12-05');
  expect(R.parseDate('December 5, 2026', 'MDY', 'en')).toBe('2026-12-05');
  for (const bad of ['31.02.2026', 'yesterday', '']) expect(R.parseDate(bad, 'DMY')).toBeNull();
});

test('unsafe recipes and addresses are refused', () => {
  const good = recipe('petalert.fr');
  expect(R.recipesFile.every(R.validRecipe)).toBe(true);
  for (const bad of [{ search: 'http://www.petalert.fr/{area}' }, { search: 'https://evil.example/{area}' }, { search: 'https://{area}.petalert.fr/' },
    { search: 'https://petalert.fr.evil.example/{area}' }, { name: 'localhost' }, { format: 'js' }, { fields: {} }, { pages: 5000 }, { areas: undefined }]) {
    expect(R.validRecipe({ ...good, ...bad })).toBe(false);
  }
  for (const bad of ['http://a.fr/', 'https://localhost/', 'https://127.0.0.1/', 'https://[::1]/', 'https://nas.local/', 'https://2130706433/', 'https://a.fr:8080/', 'file:///etc/passwd']) {
    expect(publicUrl(bad)).toBeNull();
  }
});

test('a recipe visits every page once, slowly, and stops at the date of the loss', async () => {
  const asked = [], waits = [];
  const page = (n, day) => JSON.stringify({ items: Array.from({ length: 25 }, (_, i) => ({ publicId: `F${n}-${i}`, publishedAt: day })) });
  const download = async url => { asked.push(url); return page(asked.length, asked.length < 3 ? '2026-12-20' : '2026-12-01'); };
  const { listings: out } = await R.run(recipe('petalertglobal.com'), { species: 'cat', lat: 1, lng: 2, radiusKm: 40, lostDate: '2026-12-17' }, { download, wait: async ms => { waits.push(ms); } });
  expect(asked.length).toBe(3);
  expect(waits).toEqual([2000, 2000]);
  expect(out.length).toBe(75);
  expect(asked[1]).toContain('lat=1&lng=2&radiusKm=40&page=2');
  expect(R.covers(recipe('petalert.fr'), { species: 'cat', departments: [] })).toBe(false);
});

test('one page of the latest listings replaces the pages of each department', async () => {
  const item = (n, where, day) => `<a href="/fr/alerte-decouverte/${n}-chat-trouve-france-${where}-x"><h6>Chat</h6><span itemprop="date">${day}</span></a>`;
  let national = [item(9, 'manche', '30.12.2026'), item(8, 'paris', '29.12.2026'), item(7, 'orne', '26.12.2026')], asked = [];
  const download = async url => { const area = url.match(/province_id=(\d*)/)[1]; asked.push(area || 'latest'); return `name="reference" ${area ? item(`5${area}`, 'x', '20.12.2026') : national.join('')}`; };
  const cfg = { species: 'cat', departments: ['50', '61'], lostDate: '2026-12-17' }, steps = [];
  const go = (c, seen) => { asked = []; return R.run(recipe('petalert.fr'), c, { download, wait: async () => {}, seen, onPage: (l, p) => steps.push(p) }); };
  const ids = r => r.listings.map(l => l.url.match(/(\d+)-chat/)[1]);
  const first = await go(cfg);
  expect(asked).toEqual(['latest', '50', '61']);
  expect(ids(first)).toEqual(['9', '7', '550', '561']); // not Paris
  expect(steps.at(-1)).toEqual({ done: 2, total: 2 });
  expect(steps.filter(p => p.next > Date.now()).length).toBe(2);
  national.unshift(item(10, 'orne', '30.12.2026'));
  expect(ids(await go(cfg, first.seen))).toEqual(['10', '9', '7']);
  expect(asked).toEqual(['latest']);
  await go({ ...cfg, lostDate: '2026-12-28' }); expect(asked).toEqual(['latest']); // reaches back to the loss
  national = [item(20, 'orne', '30.12.2026')];
  await go(cfg, first.seen); expect(asked).toEqual(['latest', '50', '61']); // away for too long
});

test('Facebook: found pets only', () => {
  const cases = [['cat', '𝗖𝗵𝗮𝘁 𝘁𝗿𝗼𝘂𝘃é à Brécey', true], ['cat', '𝗣𝗘𝗥𝗗𝗨𝗘 𝗖𝗵𝗶𝗲𝗻𝗻𝗲 à Houesville\n--\nchiens et chats retrouvés', false],
    ['dog', 'Chien trouvé', true], ['cat', 'Chien trouvé\n--\nPet Alert, chats retrouvés', false], ['cat', 'Lost cat, found near the river', false],
    ['cat', 'Found: tabby cat', true], ['dog', 'Perro encontrado en Madrid', true], ['cat', 'Katze zugelaufen in Berlin', true],
    ['other', 'Lapin trouvé', true], ['other', 'Chat trouvé', false], ['cat', 'Protégeons nos chats ce soir', false], ['cat', 'Château trouvé', false]];
  for (const [species, message, expected] of cases) expect([message, F.isFound(message, species)]).toEqual([message, expected]);
});

test('Facebook: page addresses, posts and login wall', async () => {
  expect(F.pageUrl('facebook.com/Pet.Alert.Fr.50?ref=x')).toBe('https://www.facebook.com/Pet.Alert.Fr.50/');
  expect(F.pageUrl('https://m.facebook.com/profile.php?id=100069288368688')).toBe('https://www.facebook.com/profile.php?id=100069288368688');
  for (const bad of ['https://www.facebook.com/groups/123/', 'https://evil.example/facebook.com', 'https://facebook.com.evil.example/x', 'x', '']) expect(F.pageUrl(bad)).toBeNull();
  expect(F.pagesFor({ facebook: true, departments: ['44', '50', '35', '53', '14', '61'] }).length).toBe(4);
  expect(F.pagesFor({ facebook: false, departments: ['50'] })).toEqual([]);
  const html = String.raw`{"owning_profile":{"__typename":"User","name":"Pet Alert Manche 50","id":"1"},"post_id":"77","creation_time":1798660038,"permalink_url":"https:\/\/www.facebook.com\/a\/posts\/b","photo_image":{"uri":"https:\/\/scontent.xx.fbcdn.net\/a.jpg"},"message":{"__typename":"TextWithEntities","text":"Chat trouv\u00e9 \"noir\""}`;
  const { listings } = await F.facebook(['https://www.facebook.com/a/'], { species: 'cat' }, async () => html);
  expect(listings).toEqual([{ id: 'facebook.com:77', source: 'facebook.com', url: 'https://www.facebook.com/a/posts/b', title: 'Chat trouvé "noir"',
    place: 'Pet Alert Manche 50', date: '2026-12-30', photo: 'https://scontent.xx.fbcdn.net/a.jpg' }]);
  await expect(F.facebook(['https://www.facebook.com/a/'], { species: 'cat' }, async () => '<title>Se connecter à Facebook</title>')).rejects.toBeInstanceOf(F.LoginWall);
});

test('places anywhere in the world', () => {
  const f = (properties, coordinates = [1, 2]) => ({ properties: { osm_key: 'place', ...properties }, geometry: { coordinates } });
  const out = parsePlaces({ features: [f({ name: 'Portland', type: 'city', county: 'Multnomah', state: 'Oregon', country: 'United States', countrycode: 'US' }, [-122.6, 45.5]),
    f({ name: '10115', type: 'other', city: 'Berlin', country: 'Germany', countrycode: 'DE' }), f({ name: 'Museum', osm_key: 'tourism', countrycode: 'DE' })] });
  expect(out).toEqual([{ name: 'Portland, Oregon, United States', country: 'US', lat: 45.5, lng: -122.6 }, { name: '10115, Berlin, Germany', country: 'DE', lat: 2, lng: 1 }]);
});

test('people to contact: only usable details, nearest first, no doubles', async () => {
  const N = await import('../src/nearby.js'), at = { lat: 48.6, lng: -1.1 };
  const e = (id, lat, tags) => ({ type: 'node', id, lat, lon: -1.1, tags });
  const all = N.parseOverpass({ elements: [
    e(1, 48.7, { amenity: 'veterinary', name: 'Far', phone: '+33 2 33 00 00 00;+33 6 00 00 00 00', email: 'a@b.fr' }), e(2, 48.61, { amenity: 'veterinary' }),
    e(3, 48.6101, { amenity: 'veterinary', name: 'Near', 'contact:phone': '02 33 11 11 11', website: 'javascript:alert(1)' }),
    e(4, 49.5, { amenity: 'veterinary', name: 'Too far' }), e(5, 48.6, { amenity: 'bar' }),
    { type: 'way', id: 6, center: { lat: 48.65, lon: -1.1 }, tags: { amenity: 'animal_shelter', name: 'SPA', email: 'x@y.fr?bcc=z@z.fr', phone: 'call me' } }] }, at);
  expect(N.pick(all, 'vet').map(c => [c.name, c.phone, c.email, c.website])).toEqual([['Near', '02 33 11 11 11', '', ''], ['Far', '+33 2 33 00 00 00', 'a@b.fr', '']]);
  expect(N.pick(all, 'shelter')).toMatchObject([{ id: 'way6', name: 'SPA', phone: '', email: '' }]);
  const shelter = (tags, type = 'way') => N.parseOverpass({ elements: [{ ...e(9, 48.6, { amenity: 'animal_shelter', ...tags }), type }] }, at).map(c => c.name);
  for (const shed of [{ building: 'yes' }, { building: 'stable', animal_shelter: 'horse' }, { building: 'yes', name: 'Cuisine des animaux' }, {}]) expect(shelter(shed)).toEqual([]);
  expect(shelter({ operator: 'Centre Animalier SACPA', email: 'betton@sacpa.fr' })).toEqual(['Centre Animalier SACPA']);
  expect(shelter({ name: 'SPA', building: 'yes', 'addr:street': 'Rue A' })).toEqual(['SPA']);
  const [hall] = N.parseDirectory({ results: [{ nom: 'Mairie - Ducey', code_insee_commune: '50168', adresse_courriel: 'accueil@ducey.fr', telephone: '[{"valeur":"02 33 48 50 52"}]', site_internet: null,
    adresse: '[{"nom_commune":"Ducey","latitude":"48.62","longitude":"-1.29"}]' }, { nom: 'No address', adresse: 'broken' }] }, at);
  expect(hall).toMatchObject({ id: 'mairie50168', phone: '02 33 48 50 52', email: 'accueil@ducey.fr', town: 'Ducey' });
  N.saveLetter({ phone: '06', id: 'way6', done: true }); N.saveLetter({ id: '../x', done: true });
  expect(N.saveLetter({ owner: 'Sam' })).toEqual({ owner: 'Sam', phone: '06', marks: '', done: ['way6'] });
  expect(N.saveLetter({ id: 'way6', done: false }).done).toEqual([]);
});

test('web search: only what is really written, without AI or with it', async () => {
  const W = await import('../src/web.js'), N = await import('../src/nearby.js'), FR = { country: 'FR', place: 'Isigny, Manche, France', lat: 48.6, lng: -1.1 };
  for (const [v, c, want] of [['+332.33.58.32.34', 'FR', '02 33 58 32 34'], ['+33(0)2 33 89 29 40', 'FR', '02 33 89 29 40'], ['48.6815601', 'FR', ''], ['804091403', 'FR', ''], ['0892 68 24 46', 'FR', ''],
    ['914 29 35 02', 'ES', '914 29 35 02'], ['(514) 735-2711', 'CA', '(514) 735-2711'], ['2024-12-17', 'DE', '']]) expect(W.realPhone(v, c)).toBe(want);
  const page = (url, title, content) => ({ url, title, content }), about = { name: 'Refuge Passerelles', town: 'Le Petit-Celland' };
  const a = page('https://a.fr/x', 'Refuge Passerelles', 'Le Petit-Celland 02 33 58 32 34, mairie 02 33 89 29 40'), b = page('https://b.fr/y', 'Refuge Passerelles', 'Celland, le petit : 0233583234 p@x.fr'), other = page('https://c.fr', 'Refuge Balou', 'Le Petit-Celland 02 11 11 11 11');
  expect(W.detailsOf(about, ['passerelles'], [a, b, other], FR)).toMatchObject({ phone: '02 33 58 32 34', email: 'p@x.fr' });
  expect(W.detailsOf(about, ['passerelles'], [a, other], FR).phone).toBe(''); // two numbers, no way to tell
  const says = p => W.verify({ places: [{ kind: 'pound', name: 'Refuge Passerelles', town: 'Le Petit-Celland', phone: '', email: '', sources: [1], ...p }] }, [a], FR);
  expect(says({ phone: '+33 2 33 58 32 34' })).toMatchObject([{ kind: 'shelter', phone: '02 33 58 32 34', source: 'https://a.fr/x' }]);
  expect(says({ phone: '02 99 99 99 99', email: 'made@up.fr' })).toMatchObject([{ phone: '', email: '' }]);
  for (const bad of [{ name: 'Refuge Inventé' }, { town: 'Paris' }, { sources: [7] }, { kind: 'shop' }]) expect(says(bad)).toEqual([]);
  expect(W.queries(FR, ['Avranches'], 'en').map(q => q.q)).toContain('animal perdu trouvé fourrière Avranches Manche France');
  const known = [{ id: 'node1', kind: 'vet', name: 'Vétérinaires du Mascaret', town: 'Ducey', lat: 48.6, lng: -1.1, phone: '' }, { id: 'node2', kind: 'vet', name: '', town: 'Ducey', lat: 48.6, lng: -1.1, phone: '' }];
  const merged = N.merge(known, [{ kind: 'vet', name: 'Clinique vétérinaire du Mascaret', town: 'Ducey', lat: 48.61, lng: -1.1, phone: '02 33 48 35 40', source: 'https://a.fr' }]);
  expect(merged).toMatchObject([{ id: 'node1', phone: '02 33 48 35 40' }]); expect(merged.length).toBe(1);
  const card = (kind, name) => `<a class="sc-card sc-action" href="/refuge/normandie/x-1"><h2 class="h6">${name}</h2><p class="org small"><i></i> AVRANCHES (50)</p><span class="sc-badge">${kind}</span></a>`;
  expect(await N.parseSecondeChance(card('Chat', 'L&#039;Arche') + card('Chien', 'B'), 'cat')).toMatchObject([{ name: "L'Arche", town: 'AVRANCHES' }]);
});

test('map settings and files', async () => {
  const { validMap, map } = await import('../src/map.js');
  expect(validMap(map)).toBe(true);
  expect(validMap({ ...map, tiles: 'http://127.0.0.1/{z}/{x}/{y}' })).toBe(false);
  const res = await fetch(`${base}/`, { headers: { Cookie: cookie } });
  expect(res.headers.get('content-security-policy')).toContain('https://tile.openstreetmap.org;');
  for (const f of ['/leaflet.js', '/leaflet.css']) expect((await fetch(base + f, { headers: { Cookie: cookie } })).status).toBe(200);
  expect((await fetch(`${base}/api/place?lat=&lng=2`, { headers: { Cookie: cookie } })).status).toBe(400);
});

test('AI answers, errors and free limit', () => {
  const text = t => JSON.stringify({ type: 'text', part: { text: t } });
  expect(parseEvents(`noise\n${text('```json\n{"score": 72.4, "reason": "ok"}\n```')}`)).toEqual({ score: 72, reason: 'ok' });
  for (const bad of ['no idea', '{"reason":"x"}', '{"score":900}', '{"score":null}']) expect(() => parseEvents(text(bad))).toThrow();
  try {
    parseEvents(JSON.stringify({ type: 'error', error: { type: 'provider.free-limit', status: 429, retryAfterMs: 5000 } }));
    throw new Error('should have thrown');
  } catch (e) { expect(e).toBeInstanceOf(FreeLimit); expect(e.retryAfterMs).toBe(5000); }
});

test('only one check at a time', async () => {
  let inner;
  expect(await withLock(async () => { inner = await withLock(async () => {}); })).toBe(true);
  expect(inner).toBe(false);
});

const CFG = { petName: 'Rex', species: 'cat', country: 'FR', lat: 48.6, lng: -1.1, radiusKm: 40, lostDate: '2026-12-17', useAi: true,
  facebook: false, pages: [], departments: ['50', '35', '53'], ready: true };
const card = (n, day) => `<a href="/fr/alerte-decouverte/${n}-chat"><h6>Chat</h6><img src="/fr/image/${n}-small-1.jpg"><span itemprop="date">${day}</span></a>`;
const site = async url => {
  if (url.includes('petalertglobal')) return '{"items":[]}';
  if (url.includes('alerte-animal')) return 'animaux-trouves Aucun animal trouvé';
  if (url.includes('province_id=&')) { fake.events.push('latest'); return fake.latest ?? `name="reference" ${card('999', '30.12.2026')}`; }
  const area = url.match(/province_id=(\d+)/)[1];
  fake.events.push(`read ${area}`);
  return `name="reference" ${card(`${area}1`, '20.12.2026')}${card(`${area}2`, '01.12.2026')}`;
};
const fresh = cfg => { for (const f of ['listings', 'state', 'dismissed']) write(f, {}); write('config', cfg); Object.assign(fake, { events: [], notes: [], page: site, latest: null }); };

test('the AI starts while websites are still being read', async () => {
  fresh(CFG);
  fake.ai = async () => { fake.events.push('compare'); return { score: 80, reason: 'same' }; };
  await check();
  expect(fake.events.indexOf('compare')).toBeLessThan(fake.events.indexOf('read 53'));
  const all = Object.values(read('listings', {}));
  expect(all.map(l => [l.status, l.date])).toEqual(Array(3).fill(['done', '2026-12-20'])); // nothing from before the loss
  expect(fake.notes.length).toBe(1);
  const { sites } = read('state', {});
  expect(sites['petalert.fr'].visited).toBeGreaterThan(0);
  expect(sites['petalert.fr'].links.map(l => l.label)).toEqual(['50', '35', '53']);
  expect(sites['petalertglobal.com'].links[0].url).toBe('https://www.petalertglobal.com/fr/search');
  expect(sites['petalert.fr'].reading).toBeUndefined();
  fake.events = []; await check(); expect(fake.events).toEqual([]); // nothing is due yet
  write('config', { ...CFG, petName: 'Max' }); await check(); expect(fake.events).toEqual([]); // no need to read again
  write('config', { ...CFG, radiusKm: 20 }); await check(); expect(fake.events.length).toBe(4);
});

test('each website is visited as often as the user chose', async () => {
  const T = await import('../src/timing.js'), HOUR = 3_600_000, now = Date.now();
  const ago = h => write('state', { ...read('state', {}), sites: Object.fromEntries(Object.entries(read('state', {}).sites).map(([n, s]) => [n, { ...s, visited: now - h * HOUR }])) });
  fresh({ ...CFG, useAi: false }); expect(T.nextCheck()).toBe(null); await check();
  ago(0); expect(T.nextCheck()).toBe(now + HOUR);
  const send = hours => fetch(`${base}/api/hours`, { method: 'POST', body: JSON.stringify({ hours }), headers: { Cookie: cookie, Origin: base } }).then(r => r.status);
  for (const bad of [0, 0.1, '6', null]) expect(await send(bad)).toBe(400);
  expect(await send(6)).toBe(200); expect(T.nextCheck()).toBe(now + 6 * HOUR);
  fake.events = []; ago(5); await check(); expect(fake.events).toEqual([]);
  ago(5.95); await check(); expect(fake.events).toEqual(['latest']);
  expect(T.dueAt('facebook.com', { visited: now })).toBe(now + 6 * HOUR);
  expect(await send(1)).toBe(200); expect(T.dueAt('facebook.com', { visited: now })).toBe(now + HOUR / 4);
  expect(T.isDue('facebook.com', { visited: 0, pausedUntil: now + HOUR })).toBe(false);
});

test('the free limit and errors are reported, and photos keep waiting', async () => {
  fresh(CFG);
  let n = 0;
  fake.ai = async () => { if (n++) throw new FreeLimit(3_600_000); throw new Error('too slow'); };
  await check();
  const state = read('state', {});
  expect(state.aiRetryAt).toBeGreaterThan(Date.now());
  expect(state.aiError).toBe('too slow');
  expect(Object.values(read('listings', {})).every(l => l.status === 'pending')).toBe(true);
  n = 0; fake.page = async url => { if (url.includes('petalert.fr')) throw new Error('HTTP 500'); return site(url); };
  await check({ all: true });
  expect(n).toBe(0); // paused
  expect(read('state', {}).sites['petalert.fr'].error).toBe('HTTP 500');
});

test('dismissed listings are not compared', async () => {
  fresh({ ...CFG, useAi: false }); await check();
  const [gone, ...rest] = Object.keys(read('listings', {}));
  write('dismissed', { [gone]: true }); write('config', CFG);
  const seen = []; fake.ai = async (m, file) => { seen.push(file); return { score: 5, reason: '' }; };
  await check();
  expect(seen.length).toBe(rest.length);
  expect(read('listings', {})[gone].status).toBe('pending');
});

test('settings saved during a check apply at once', async () => {
  fresh(CFG);
  fake.ai = async () => ({ score: 10, reason: '' });
  fake.page = async url => { if (url.includes('province_id=50') && fake.events.length === 1) write('config', { ...CFG, departments: ['14'] }); return site(url); };
  await check();
  expect(fake.events).toEqual(['latest', 'read 50', 'latest', 'read 14']);
  expect(read('state', {}).sites['petalert.fr'].links.map(l => l.label)).toEqual(['14']);
  for (const f of ['config', 'state', 'listings']) fs.rmSync(path.join(home, 'data', `${f}.json`), { force: true });
});

test('the page refuses strangers', async () => {
  const get = (p, headers = {}) => fetch(base + p, { headers, redirect: 'manual' }).then(r => r.status);
  expect(await get('/')).toBe(403);
  expect(await get('/?t=wrong')).toBe(403);
  expect(await get('/api/status')).toBe(403);
  expect(await get('/', { Cookie: cookie })).toBe(200);
  expect(await get('/api/status', { Cookie: cookie, Host: 'evil.example' })).toBe(403);
  expect(await get('/paw.png')).toBe(403);
  for (const f of ['/paw.png', '/home.svg']) expect(await get(f, { Cookie: cookie })).toBe(200);
  const post = origin => fetch(`${base}/api/dismiss`, { method: 'POST', body: '{"id":"a","dismissed":true}', headers: { Cookie: cookie, ...(origin && { Origin: origin }) } }).then(r => r.status);
  expect(await post('https://evil.example')).toBe(403);
  expect(await post()).toBe(403);
  expect(await post(base)).toBe(200);
  expect(await get('/photo/pet/..%2f..%2fdata%2ftoken.json', { Cookie: cookie })).toBe(404);
});

test('photos and settings are validated', async () => {
  const send = (p, body) => fetch(base + p, { method: 'POST', body, headers: { Cookie: cookie, Origin: base } });
  expect((await send('/api/photos', 'not a photo')).status).toBe(400);
  const r = await send('/api/photos', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
  expect((await r.json()).photos.length).toBe(1);
  const add = async () => (await (await send('/api/photos', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).json());
  let last; for (let i = 0; i < 11; i++) last = await add();
  expect(last.photos.length).toBe(12);
  expect((await add()).error).toBe('too many');
  const chosen = last.photos[7];
  const after = (await (await send(`/api/photos/${chosen}/first`)).json()).photos;
  expect(after).toEqual([chosen, ...last.photos.filter(f => f !== chosen)]);
  expect((await (await send('/api/photos/unknown.jpg/first')).json()).photos).toEqual(after);
  const ok = { country: 'FR', species: 'cat', lat: 48.6, lng: -1.1, radiusKm: 40, lostDate: '2026-12-17', useAi: false };
  for (const bad of [{ species: 'dragon' }, { lat: 'x' }, { radiusKm: 5000 }, { lostDate: 'hier' }, { useAi: 'yes' }, { country: 'France' },
    { facebook: true, pages: ['https://www.facebook.com/groups/1/'] }]) {
    expect((await send('/api/config', JSON.stringify({ ...ok, ...bad }))).status).toBe(400);
  }
});

test('language, version and updates', async () => {
  const send = (p, body) => fetch(base + p, { method: 'POST', body: JSON.stringify(body), headers: { Cookie: cookie, Origin: base } });
  const status = async () => (await fetch(`${base}/api/status`, { headers: { Cookie: cookie } })).json();
  expect((await status()).lang).toBe('en');
  const open = async accept => (await (await fetch(`${base}/`, { headers: { Cookie: cookie, 'Accept-Language': accept } })).text()).match(/<html lang="(..)"/)[1];
  expect(await open('fr-FR,fr;q=0.9,en;q=0.8')).toBe('fr');
  expect((await status()).lang).toBe('fr');
  expect(await open('de-DE,de;q=0.9')).toBe('en');
  await send('/api/language', { lang: 'en' });
  expect(await open('fr-FR')).toBe('en'); // the choice made in the settings wins
  expect((await send('/api/language', { lang: 'xx' })).status).toBe(400);
  expect((await send('/api/language', { lang: 'fr' })).status).toBe(200);
  expect(await status()).toMatchObject({ lang: 'fr', version: U.VERSION, installed: false });
  // A working copy must never update or uninstall itself.
  for (const p of ['/api/update', '/api/uninstall']) expect((await send(p)).status).toBe(400);
  const answers = ok => async (url, type) => {
    if (type === 'text') return 'plain';
    if (!ok) throw new Error('HTTP 403');
    return { encoding: 'base64', content: Buffer.from('é fresh').toString('base64') };
  };
  expect(await U.newest('x', answers(true))).toBe('é fresh');
  expect(await U.newest('x', answers(false))).toBe('plain');
  expect(U.newer('0.10.0', '0.9.9')).toBe(true);
  expect(U.newer('0.2.0', '0.2.0')).toBe(false);
  expect(U.newer('0.1.9', '0.2.0')).toBe(false);
});

test('an update says what changed, once, or why it failed', () => {
  const D = path.join(home, 'data'), settings = v => write('settings', v);
  const changes = JSON.parse(fs.readFileSync(new URL('../changes.json', import.meta.url), 'utf8'));
  expect(changes[0].version).toBe(U.VERSION); // every release explains itself
  expect(changes.every(c => c.en.length && c.en.length === c.fr.length)).toBe(true);
  const log = fs.readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  for (const c of changes) expect(log).toContain(`## ${c.version}\n\n${c.en.map(l => `- ${l}`).join('\n')}\n`);
  settings({}); U.noticeVersion(); // first install, or no trace of an older version
  write('config', null); settings({ version: '0.2.2', lang: 'fr' }); U.noticeVersion();
  const since = changes.slice(0, changes.findIndex(c => c.version === '0.2.2'));
  expect(U.news('fr').changes).toEqual(since.flatMap(c => c.fr));
  U.noticeVersion(); expect(U.news('en').version).toBe(U.VERSION); // kept until closed
  U.closeNews(); expect(U.news('en')).toBeNull();
  settings({ browserLang: 'fr' }); U.noticeVersion(); expect(U.news('fr').changes).toEqual(changes[0].fr); // from before 0.2.4
  U.closeNews();
  expect(U.outcome()).toBeNull();
  fs.writeFileSync(path.join(D, 'update.code'), '1\r\n');
  fs.writeFileSync(path.join(D, 'update.log'), Buffer.from('\ufeffInstalling\r\nError: pas de réseau\r\n', 'utf16le'));
  expect(U.outcome()).toEqual({ ok: false, reason: 'pas de réseau' });
  fs.writeFileSync(path.join(D, 'update.code'), '0\n');
  expect(U.outcome().ok).toBe(true);
});

test('a second start reuses the running page', async () => {
  write('server', { port: server.port });
  expect((await serve()).server).toBeUndefined();
});
