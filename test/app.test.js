// Run with: bun test   (or: BUN_BE_BUN=1 opencode test)
import { afterAll, beforeAll, expect, mock, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'opa-test-'));
process.env.OPA_HOME = home; process.env.OPA_NO_ALIKE = '1';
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
  // Without a year: the last time that day came.
  const back = n => new Date(Date.now() - n * 86_400_000), short = (d, l) => new Intl.DateTimeFormat(l, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
  for (const n of [0, 7, 200, 330]) {
    expect(R.parseDate(`Listed: ${short(back(n), 'en-NZ')}`, 'DMY', 'en')).toBe(back(n).toISOString().slice(0, 10));
    expect(R.parseDate(short(back(n), 'en-US'), 'MDY', 'en')).toBe(back(n).toISOString().slice(0, 10));
  }
  expect(R.parseDate('Mina Way, Auckland', 'DMY', 'en')).toBeNull();
  expect(R.parseDate('3. März 2026', 'DMY', 'de')).toBe('2026-03-03');
  expect(R.parseDate('5 de diciembre de 2026', 'DMY', 'es')).toBe('2026-12-05');
  expect(R.parseDate('December 5, 2026', 'MDY', 'en')).toBe('2026-12-05');
  const ago = n => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  for (const [text, days] of [['yesterday', 1], ['Reported 10 mins ago', 0], ['3 days ago', 3], ['il y a 2 semaines', 14], ['vor 5 Tagen', 5], ['hace 4 días', 4], ['a month ago', 30]]) expect([text, R.parseDate(text, 'DMY')]).toEqual([text, ago(days)]);
  for (const bad of ['31.02.2026', '3 cats', 'a while ago', '']) expect(R.parseDate(bad, 'DMY')).toBeNull();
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

const PAGE = n => `<html><head><script>x</script></head><body><a href="/found/cats">Found cats</a>${[1, 2, 3].map(i => `<div class="card" data-id="${n}${i}"><a href="/pet/${n}${i}"><img src="/img/${n}${i}.jpg"><h3>Found cat ${i}</h3></a><p class="town">Miami</p><small>Reported ${i} days ago</small></div>`).join('')}</body></html>`;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff]);
const MIAMI = { species: 'cat', place: 'Miami, Florida, United States', country: 'US', lat: 25.76, lng: -80.19, radiusKm: 40, lostDate: '' };
const GOOD = { search: 'https://pets.example.com/found/cats?p={page}', pages: 3, item: 'div.card', fields: { url: { select: 'a', attr: 'href' }, title: { select: 'h3' }, place: { select: '.town' }, date: { select: 'small' }, photo: { select: 'img', attr: 'src' } } };
const load = async (url, type) => (type === 'bytes' ? JPEG : PAGE(new URL(url).searchParams.get('p') ?? 1));

test('robots.txt is respected', async () => {
  const { allowed } = await import('../src/adapters.js');
  const robots = 'User-agent: badbot\nDisallow: /\n\nUser-agent: *\nDisallow: /login\nDisallow: /*?*page=\nDisallow: /private/\nAllow: /private/open$\nDisallow:';
  for (const [p, ok] of [['/found/cats', true], ['/login', false], ['/miami?page=2', false], ['/private/a', false], ['/private/open', true], ['/private/open/x', false]]) {
    expect([p, allowed(robots, `https://a.example.com${p}`)]).toEqual([p, ok]);
  }
});

test('local websites: one address each, no login walls, none we already read', async () => {
  const { candidates } = await import('../src/adapters.js');
  const r = (url, title = '') => ({ url, title, content: '' });
  const found = candidates([r('https://www.facebook.com/groups/1', 'found cats'), r('https://pets.example.com/blog/article', 'advice'), r('https://pets.example.com/found/cats', 'Found cats'),
    r('https://www.petalert.fr/x', 'found'), r('https://town.example.org/faq', 'lost pet faq')], ['petalert.fr']);
  expect(found.map(s => s.url)).toEqual(['https://pets.example.com/found/cats', 'https://town.example.org/faq']);
});

test('OpenCode writes a recipe: mistakes are sent back, only a working one is kept', async () => {
  const { writeRecipe } = await import('../src/adapters.js');
  const asked = [], site = { name: 'pets.example.com', url: 'https://pets.example.com/' }, tools = { load, permitted: async () => true };
  const answers = [{ open: 'https://pets.example.com/found/cats' }, { recipe: { ...GOOD, item: '.nothing' } }, { recipe: GOOD }];
  const done = await writeRecipe(site, MIAMI, { ...tools, question: async (q, text) => { asked.push(q); expect(text).toContain('class="card"'); expect(text).not.toContain('<script'); return answers.shift(); } });
  expect(asked[2]).toContain('matched nothing');
  expect(done.listings).toHaveLength(3);
  expect(done.recipe.pages).toBe(3);
  expect(done.listings[0].date).toBe(new Date(Date.now() - 86_400_000).toISOString().slice(0, 10));
  // Another website, a photo that is not one, links that are all the same: refused.
  for (const bad of [{ ...GOOD, search: 'https://evil.example.net/' }, { ...GOOD, fields: { ...GOOD.fields, url: { select: 'h3' } } }, { ...GOOD, fields: { ...GOOD.fields, photo: undefined } }]) {
    expect((await writeRecipe({ ...site }, MIAMI, { ...tools, question: async () => ({ recipe: bad }) })).recipe).toBeUndefined();
  }
  expect(await writeRecipe(site, MIAMI, { ...tools, question: async () => ({ open: 'https://evil.example.net/' }) })).toMatchObject({ no: 'no list' });
});

test('local websites survive the end of the free quota', async () => {
  const { discover, local, localRecipes } = await import('../src/adapters.js');
  const { FreeLimit } = await import('../src/ai.js');
  let searches = 0, limited = true; const fresh = [];
  const tools = { load, permitted: async () => true, search: async () => { searches++; return [{ url: 'https://pets.example.com/found/cats', title: 'Found cats', content: '' }]; },
    ask: async () => { if (limited) throw new FreeLimit(1000); return { recipe: GOOD }; } };
  await expect(discover(MIAMI, 'en', { alone: false, tools })).rejects.toThrow(FreeLimit);
  expect(local(MIAMI).sites).toMatchObject([{ name: 'pets.example.com', status: 'waiting' }]);
  limited = false;
  await discover(MIAMI, 'en', { alone: false, tools, onSite: async r => { fresh.push(r.name); } });
  expect([searches, fresh, localRecipes(MIAMI).length]).toEqual([1, ['pets.example.com'], 1]);
  expect(localRecipes({ ...MIAMI, lat: 40 })).toEqual([]);
});

test('adapters: photos on the page of each animal, words in the link, wide lists', async () => {
  const { writeRecipe, pagePhoto } = await import('../src/adapters.js');
  const { farFrom } = await import('../src/places.js');
  const list = [1, 2, 3].map(i => `<li class="row"><a href="/${i < 3 ? 'found/cat' : 'lost/cat'}/${i}">Tabby ${i}</a><b>Miami</b></li>`).join('');
  const load2 = async (url, type) => {
    if (url.endsWith('/gone')) throw new Error('HTTP 404');
    return type === 'bytes' ? JPEG : /\/\d$/.test(url) ? `<meta property="og:image" content="/big${url.at(-1)}.jpg">` : `<ul>${list}</ul>`;
  };
  const recipe = { search: 'https://pets.example.com/all', item: 'li.row', titleWords: { cat: ['cat'] }, foundWords: ['found'],
    fields: { url: { select: 'a', attr: 'href', template: 'https://pets.example.com{value}' }, title: { select: 'a' }, kind: { select: 'a', attr: 'href' }, place: { select: 'b' } } };
  const site = { name: 'pets.example.com', url: 'https://pets.example.com/gone', others: ['https://pets.example.com/all'] };
  const done = await writeRecipe(site, MIAMI, { load: load2, permitted: async () => true, question: async () => ({ recipe }) });
  expect(done.listings.map(l => [l.url, l.photo])).toEqual([1, 2].map(i => [`https://pets.example.com/found/cat/${i}`, `https://pets.example.com/big${i}.jpg`]));
  expect(done.recipe).toMatchObject({ pagePhoto: true });
  expect(pagePhoto('<p>none</p>', 'https://a.example.com/')).toBeNull();
  const towns = { Springfield: [{ country: 'US', lat: 25.8, lng: -80.2 }, { country: 'US', lat: 39.8, lng: -89.6 }], Boston: [{ country: 'US', lat: 42.4, lng: -71 }] };
  expect(await Promise.all(['Springfield', 'Boston', 'Nowhere', ''].map(p => farFrom(MIAMI, p, async n => towns[n] ?? [])))).toEqual([false, true, false, false]);
});

test('adapters: no found cat today is not a broken recipe', async () => {
  const { tryRecipe, cleanRecipe } = await import('../src/adapters.js');
  const page = ['lost/cat', 'found/dog', 'lost/dog'].map((k, i) => `<div class="c"><a href="/${k}/${i}"><img src="/${i}.jpg">${k} number ${i}</a></div>`).join('');
  const tools = { permitted: async () => true, load: async (u, type) => (type === 'bytes' ? JPEG : page) };
  const made = found => cleanRecipe({ search: 'https://pets.example.com/all', item: '.c', titleWords: { cat: ['cat'], dog: ['dog'] }, foundWords: [found], fields: { url: { select: 'a', attr: 'href' }, title: { select: 'a' }, photo: { select: 'img', attr: 'src' } } }, 'pets.example.com', MIAMI);
  const { recipe, listings } = await tryRecipe(made('found'), MIAMI, tools);
  expect([listings.length, recipe.foundWords]).toEqual([0, ['found']]);
  await expect(tryRecipe(made('stray'), MIAMI, tools)).rejects.toThrow('removed them all');
});

const ENTRY = async () => { const { cleanRecipe } = await import('../src/adapters.js'); const { pack } = await import('../src/shared.js');
  return pack(cleanRecipe(GOOD, 'pets.example.com', MIAMI), { ...MIAMI, petName: 'Rex', lat: 25.76171, lng: -80.19182 }); };

test('sharing: nothing about the pet leaves, and only people nearby receive it', async () => {
  const { fitting, validShared } = await import('../src/shared.js');
  const e = await ENTRY();
  expect(Object.keys(e).sort()).toEqual(['country', 'km', 'lat', 'lng', 'recipe', 'species', 'v']);
  expect([e.lat, e.lng, JSON.stringify(e).includes('Rex')]).toEqual([25.8, -80.2, false]);
  expect(validShared(e)).toBe(true);
  for (const bad of [{ petName: 'Rex' }, { v: 2 }, { country: 'us' }, { species: 'cow' }, { lat: '25' }, { km: 5000 }, { recipe: { ...e.recipe, search: 'https://evil.example.net/' } }]) expect(validShared({ ...e, ...bad })).toBe(false);
  const names = cfg => fitting([e, { ...e, lat: 40 }, { bad: 1 }], { ...MIAMI, ...cfg }).map(r => r.name);
  expect([names({}), names({ lat: 30 }), names({ country: 'MX' }), names({ species: 'dog' })]).toEqual([['pets.example.com'], [], [], []]);
  expect(fitting([{ ...e, recipe: { ...e.recipe, wide: true } }], { ...MIAMI, lat: 47 })).toHaveLength(1);
});

test('relay: refuses rubbish and floods, never leaks the key', async () => {
  const relay = (await import('../relay/relay.js')).default;
  const e = await ENTRY(), env = { REPO: 'a/b', GITHUB_TOKEN: 'SECRET' }; let waiting = []; const made = [];
  const call = async (url, o) => { expect(o.headers.Authorization).toBe('Bearer SECRET'); if (o.method === 'GET') return Response.json(waiting); made.push(JSON.parse(o.body)); return Response.json({}, { status: 201 }); };
  const post = async (body, who = 'x', now = 1e12) => { const r = await relay.fetch(new Request('https://r.example.com/', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), env, null, { call, who, now }); expect(await r.text()).not.toContain('SECRET'); return r.status; };
  expect([await post('{'), await post({ ...e, extra: 1 }), await post('x'.repeat(7000)), await post({ ...e, recipe: null })]).toEqual([400, 400, 413, 400]);
  expect(await post(e)).toBe(201);
  expect(made[0].labels).toEqual(['adapter']);
  waiting = [{ title: made[0].title }];
  expect([await post(e), made.length]).toEqual([200, 1]);
  waiting = Array(60).fill({ title: 'other' });
  expect(await post(e)).toBe(503);
  waiting = [];
  const many = []; for (let i = 0; i < 7; i++) many.push(await post(e, 'flood'));
  expect(many).toEqual([201, 201, 201, 201, 201, 429, 429]);
  expect(await post(e, 'flood', 1e12 + 3_700_000)).toBe(201);
});

test('from one volunteer to the next: relay, test on GitHub, approval, shared list', async () => {
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opa-repo-')), origin = `${dir}/origin.git`, repo = `${dir}/repo`;
  const sh = (...a) => execFileSync('git', a, { cwd: fs.existsSync(repo) ? repo : dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
  sh('init', '-q', '--bare', '-b', 'main', origin); sh('clone', '-q', origin, repo);
  sh('checkout', '-q', '-B', 'main'); sh('config', 'user.name', 'test'); sh('config', 'user.email', 'test@example.com');
  fs.mkdirSync(`${repo}/adapters`); fs.writeFileSync(`${repo}/adapters/.gitkeep`, ''); fs.writeFileSync(`${repo}/recipes.json`, '[]');
  sh('add', '.'); sh('commit', '-q', '-m', 'start'); sh('push', '-q', 'origin', 'main');
  process.env.OPA_REPO_DIR = repo;
  const T = await import('../tools/adapters.mjs'), relay = (await import('../relay/relay.js')).default, { fitting } = await import('../src/shared.js');
  const issues = [], comments = [], pulls = [];
  const github = async (method, route, body) => {
    const n = Number(route.match(/^\/issues\/(\d+)/)?.[1]), issue = issues.find(i => i.number === n);
    if (method === 'GET') return issues.filter(i => i.state === 'open').reverse();
    if (route === '/pulls') { pulls.push(body); return {}; }
    if (route.endsWith('/comments')) comments.push([n, body.body]);
    else if (route.endsWith('/labels')) issue.labels.push(...body.labels.map(name => ({ name })));
    else if (method === 'PATCH') issue.state = body.state;
    return {};
  };
  const call = async (url, o) => { if (o.method === 'GET') return Response.json(issues.filter(i => i.state === 'open')); const b = JSON.parse(o.body); issues.push({ number: issues.length + 1, state: 'open', title: b.title, body: b.body, labels: b.labels.map(name => ({ name })) }); return Response.json({}, { status: 201 }); };
  const share = async e => (await relay.fetch(new Request('https://r.example.com/', { method: 'POST', body: JSON.stringify(e) }), { REPO: 'a/b', GITHUB_TOKEN: 'x' }, null, { call, who: 'me' })).status;
  const tools = { load, permitted: async () => true }, e = await ENTRY();

  // A new website: tested, then a pull request waits for a person. Nothing reaches the shared list by itself.
  expect(await share(e)).toBe(201);
  await T.test({ github, git: T.realGit, tools });
  expect(pulls).toMatchObject([{ head: 'adapter-1', base: 'main' }]);
  expect(comments[0][1]).toContain('3 listing(s)');
  expect(fs.existsSync(`${repo}/${T.fileOf(e)}`)).toBe(false);
  await T.test({ github, git: T.realGit, tools });
  expect(pulls).toHaveLength(1); // not tested twice
  // Approved: merged, and the list is made again.
  sh('merge', '-q', 'adapter-1'); T.index(); sh('add', '.'); sh('commit', '-q', '-m', 'list'); sh('push', '-q', 'origin', 'main'); issues[0].state = 'closed';
  const list = () => JSON.parse(sh('show', 'origin/main:adapters/US.json'));
  expect(fitting(list(), { ...MIAMI, lat: 25.9 })[0].item).toBe('div.card');
  // Same website, another town: added without a person. A broken one is not.
  expect(await share({ ...e, lat: 40.7, lng: -74 })).toBe(201);
  expect(await share({ ...e, lat: 41.9, recipe: { ...e.recipe, item: '.gone' } })).toBe(201);
  await T.test({ github, git: T.realGit, tools });
  expect(list().map(x => x.lat).sort()).toEqual([25.8, 40.7]);
  expect([issues[1].state, issues[2].state, issues[2].labels.at(-1).name, pulls.length]).toEqual(['closed', 'open', 'failed', 1]);
  delete process.env.OPA_REPO_DIR;
  fs.rmSync(dir, { recursive: true, force: true });
}, 30_000);

test('adapters: what Lisbon taught: empty icons, accents, doubles, mixed lists, a field beside the others', async () => {
  const { tryRecipe, cleanRecipe } = await import('../src/adapters.js');
  const card = (k, i, town = 'Lisboa') => `<a class="c" href="/${k}/${i}"><img src="/${i}.jpg"><h3>P${i}</h3><i class="g"></i><i class="g">${town}</i></a>`;
  const page = [card('gato', 1), card('cao', 2), card('gato', 3, 'Coimbra, há 115 dias'), card('gato', 1), card('cao', 4)].join('');
  const tools = html => ({ permitted: async () => true, load: async (u, type) => (type === 'bytes' ? JPEG : html) });
  const made = extra => cleanRecipe({ search: 'https://pets.example.com/all', item: 'a.c', fields: { url: { attr: 'href' }, title: { select: 'h3' }, place: { select: '.g' }, photo: { select: 'img', attr: 'src' } }, ...extra }, 'pets.example.com', MIAMI);
  await expect(tryRecipe(made({}), MIAMI, tools(page))).rejects.toThrow('mixes cats and dogs');
  const { listings } = await tryRecipe(made({ titleWords: { cat: ['Gato'], dog: ['cão'] }, kind: { attr: 'href' } }), MIAMI, tools(page));
  expect(listings.map(l => [l.title, l.place])).toEqual([['P1', 'Lisboa'], ['P3', 'Coimbra']]);
  await expect(tryRecipe(made({}), MIAMI, tools([1, 2, 3].map(i => card('gato', i, '')).join('')))).rejects.toThrow('place is empty');
});

test('sharing: tries again after a hiccup, not after a refusal', async () => {
  const { send } = await import('../src/shared.js');
  const e = await ENTRY(), go = async (...codes) => { let n = 0; const error = await send(e, { to: 'https://r.example.com/', wait: async () => {}, post: async () => new Response('', { status: codes[n++] }) }).then(() => 'sent', x => x.message); return [error, n]; };
  expect([await go(502, 201), await go(502, 502, 502), await go(429)]).toEqual([['sent', 2], ['HTTP 502', 3], ['HTTP 429', 1]]);
});

test('adapters: adoption ads and very old lists are refused', async () => {
  const { tryRecipe, cleanRecipe } = await import('../src/adapters.js');
  const day = n => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const run = (text, age = 3) => tryRecipe(cleanRecipe(GOOD, 'pets.example.com', MIAMI), MIAMI, { permitted: async () => true, load: async (u, type) => {
    if (type === 'bytes') return JPEG;
    const n = u.match(/\/pet\/(\d+)/)?.[1];
    return n ? `<nav>Adopt</nav><p>${text(Number(n))}</p><h4>Similar</h4><b>Adoção</b><i>Can be adopted after 0${n % 9}/01</i>` : (PAGE(1) + PAGE(2)).replace(/Reported \d days ago/g, day(age));
  } });
  expect((await run(n => `Found in street ${n}, looking for the owner`)).listings).toHaveLength(6);
  expect((await run(n => (n < 20 ? `${'very '.repeat(n - 10)}sweet, para adoção` : `${'very '.repeat(n - 20)}shy, looking for the owner or adoption`))).listings).toHaveLength(6);
  await expect(run(n => `${'very '.repeat(n - 10)}sweet, quem quer adotar?`)).rejects.toThrow('offered for adoption');
  await expect(run(n => `Found ${n}`, 400)).rejects.toThrow('too old');
});

test('likeness on this computer: the closest first, kept, and never blocking', async () => {
  const { alike, likeness, points } = await import('../src/alike.js'), P = await import('../src/paths.js'), { petPhotos } = await import('../src/photos.js');
  const icon = fs.readFileSync(new URL('../icons/paw.png', import.meta.url));
  expect(points(Buffer.from(await new Bun.Image(icon).resize(4, 4, { fit: 'fill' }).png().bytes())).length).toBe(48);
  expect(alike([1, 0], [2, 0])).toBe(1); expect(alike([1, 0], [0, 3])).toBe(0);
  for (const f of petPhotos()) fs.rmSync(path.join(P.PET_PHOTOS, f));
  fs.writeFileSync(path.join(P.PET_PHOTOS, 'mine.jpg'), Uint8Array.of(9, 1)); fs.writeFileSync(path.join(P.FOUND_PHOTOS, 'a.jpg'), Uint8Array.of(9, 2)); fs.writeFileSync(path.join(P.FOUND_PHOTOS, 'b.jpg'), Uint8Array.of(1, 9)); fs.writeFileSync(path.join(P.FOUND_PHOTOS, 'c.jpg'), Uint8Array.of(0));
  let asked = 0; const load = async () => async b => { asked++; if (b.length < 2) throw new Error('broken'); return Float32Array.from(b); }, list = () => ({ a: { file: 'a.jpg' }, b: { file: 'b.jpg' }, c: { file: 'c.jpg' }, d: {} });
  const go = async (listings, more) => { const n = likeness(listings, { save() {}, stop: () => true, load, wait: 1, ...more }); expect(n.ready(listings.d)).toBe(true); expect(n.ready(listings.a)).toBe(false); await n.done; expect(Object.values(listings).every(n.ready)).toBe(true); return listings; };
  const one = await go(list());
  expect(one.a.alike).toBeGreaterThan(0.95); expect(one.b.alike).toBeLessThan(0.7); expect(one.c.alike).toBeNull(); expect(asked).toBe(4);
  await go(list()); expect(asked).toBe(4); // each photo is described once
  const none = await go(list(), { load: async () => { throw new Error('no download'); } }); expect(none.a.alike).toBeGreaterThan(0.95);
  fs.rmSync(path.join(P.DATA, 'alike.json'));
  expect((await go(list(), { load: async () => { throw new Error('no download'); } })).a.alike).toBeUndefined();
  for (const f of ['pet/mine.jpg', 'found/a.jpg', 'found/b.jpg', 'found/c.jpg']) fs.rmSync(path.join(P.DATA, f));
});

test('the pet is back: the searches stop, and the website that helped is thanked', async () => {
  fresh(CFG);
  write('listings', { a: { id: 'a', source: 'helped.example', url: 'https://helped.example/1', status: 'done' }, b: { id: 'b', source: 'busy.example', status: 'done' }, c: { id: 'c', source: 'busy.example', status: 'done' } });
  write('state', { sites: { 'helped.example': { links: [{ url: 'https://pets.helped.example/found?page=1' }] } } });
  const say = body => fetch(`${base}/api/home`, { method: 'POST', headers: { Cookie: cookie, Origin: base }, body: JSON.stringify(body) });
  const seen = async () => (await (await fetch(`${base}/api/status`, { headers: { Cookie: cookie } })).json()).home;
  expect(await seen()).toBeUndefined();
  await say({ home: true, id: 'a' });
  expect(await seen()).toMatchObject({ sad: false, where: { name: 'helped.example', sure: true, url: 'https://pets.helped.example/' } });
  await check({ all: true }); expect(fake.events).toEqual([]); // no website is read any more
  await say({ home: true, sad: true });
  expect(await seen()).toMatchObject({ sad: true, where: { name: 'busy.example', sure: false } });
  for (const f of ['config', 'state', 'listings', 'home']) fs.rmSync(path.join(home, 'data', `${f}.json`), { force: true });
});

test('an AI account of your own: tried first, kept secret, with its own pause', async () => {
  const A = await import('../src/account.js');
  const call = (method, body) => fetch(`${base}/api/ai`, { method, headers: { Cookie: cookie, Origin: base }, body: body && JSON.stringify(body) });
  const state = { aiRetryAt: Date.now() + 60_000 };
  expect(A.pausedUntil(state)).toBeGreaterThan(Date.now());
  expect((await call('POST', { provider: 'constructor', key: 'k'.repeat(30) })).status).toBe(400);
  expect((await call('POST', { provider: 'google', key: 'bad key\n--x' })).status).toBe(400);
  expect(A.account()).toBeNull();
  A.connect('google', 'SECRET-key-0123456789');
  expect(await ai.models()).toEqual(A.PROVIDERS.google.models);
  expect(A.pausedUntil(state)).toBe(0); // the pause was for the free models
  const page = await (await fetch(`${base}/api/status`, { headers: { Cookie: cookie } })).text();
  expect(page).toContain('"connected":"Google Gemini"'); expect(page).not.toContain('SECRET');
  expect([A.aiInfo('FR').providers.map(p => p.paid), A.aiInfo('NZ').providers.map(p => p.paid)]).toEqual([[false, true], [false, false]]);
  expect((await call('DELETE')).status).toBe(200);
  expect(A.account()).toBeNull();
  expect(A.pausedUntil(state)).toBeGreaterThan(Date.now());
});

test('a busy AI model: the next one is asked, and OpenCode does not retry for ever', async () => {
  const { anyModel, Busy, givenUp } = await import('../src/ai.js');
  const retry = n => JSON.stringify({ type: 'retry', attempt: n, error: { status: 429 } });
  expect(givenUp(`${retry(2)}\n${retry(3)}\n{"type":"ret`)).toBeNull();
  expect(givenUp(`${retry(3)}\n${retry(4)}\n`)).toMatchObject({ attempt: 4 });
  const asked = [], put = fails => async m => { asked.push(m); if (fails[m]) throw fails[m]; return m; };
  expect(await anyModel(['a', 'b'], put({ a: new Busy() }))).toBe('b');
  await expect(anyModel(['a', 'b'], put({ a: new Busy(), b: new Error('nonsense') }))).rejects.toThrow('busy');
  asked.length = 0;
  expect(await anyModel(['a', 'b'], put({}))).toBe('b'); // a was busy a moment ago
  asked.length = 0;
  await expect(anyModel(['c', 'b'], put({ c: new FreeLimit(1000) }))).rejects.toThrow('free usage limit');
  expect(asked).toEqual(['c']);
});

test('the page can show what is going on while a website is learned', async () => {
  const { discover, local } = await import('../src/adapters.js');
  const cfg = { ...MIAMI, lat: 27 }, steps = [], look = () => { const { step } = local(cfg); steps.push([step.doing, step.n, step.of, step.at > Date.now() - 5000]); };
  await discover(cfg, 'en', { alone: false, tools: { permitted: async () => true, load: async (u, type) => { look(); return load(u, type); }, search: async () => [{ url: 'https://pets.example.com/found/cats', title: 'Found cats', content: '' }],
    ask: async () => { look(); return { recipe: GOOD }; } } });
  expect(steps.slice(0, 3)).toEqual([['open', 1, 1, true], ['ask', 1, 1, true], ['test', 1, 1, true]]);
  expect(local(cfg).step).toBeUndefined();
});

test('the same animal keeps the same address, whatever code the website adds to its links', async () => {
  const r = { name: 'pets.example.com', search: 'https://pets.example.com/', format: 'html', item: 'a', species: { cat: ['all'] }, fields: { url: { attr: 'href' }, title: {} } };
  const urls = async code => (await R.parse(`<a href="/cat?id=7&rsqid=${code}">A</a><a href="/pet/8?utm_source=${code}">B</a><a href="/x?a=b%20c">C</a>`, r, 'cat')).listings.map(l => l.url);
  expect(await urls('aaa')).toEqual(['https://pets.example.com/cat?id=7', 'https://pets.example.com/pet/8', 'https://pets.example.com/x?a=b%20c']);
  expect(await urls('bbb')).toEqual(await urls('aaa'));
});

test('a listing that only tells its region: far only when the whole region is', async () => {
  const { farFrom } = await import('../src/places.js');
  const akl = { country: 'NZ', lat: -36.85, lng: 174.76, radiusKm: 40 }, boxes = { Canterbury: [169.5, -41.9, 174.2, -45.1], Waikato: [174.5, -36.3, 176.5, -39.3] };
  const far = p => farFrom(akl, p, async () => [], async n => (boxes[n] ? [{ country: 'NZ', lat: 0, lng: 0, box: boxes[n] }] : []));
  expect([await far('Canterbury'), await far('Waikato'), await far('Nowhere at all')]).toEqual([true, false, false]);
});

test('a busy AI: your click tries again, a used up quota still waits', async () => {
  const A = await import('../src/account.js'), { Busy } = await import('../src/ai.js');
  const before = { state: read('state', {}), config: read('config', null) }, state = {};
  const click = () => fetch(`${base}/api/check`, { method: 'POST', headers: { Cookie: cookie, Origin: base } });
  A.pause(state, new Busy()); expect(state.aiBusy).toBe(true);
  write('config', null); write('state', state); await click();
  expect(read('state', {}).aiRetryAt).toBe(0);
  A.pause(state, new FreeLimit(60_000)); write('state', state); await click();
  expect(read('state', {}).aiRetryAt).toBeGreaterThan(Date.now());
  write('state', before.state); write('config', before.config);
});

test('no local website works: asked again, the search is done again and refused ones stay refused', async () => {
  const { discover, local } = await import('../src/adapters.js');
  const cfg = { ...MIAMI, lat: 28 }, names = ['one', 'two']; let n = 0;
  const tools = { load, permitted: async () => true, ask: async () => ({ no: 'adoption only' }), search: async () => { n++; return names.slice(0, n).map(x => ({ url: `https://${x}.example.com/found/cats`, title: 'Found cats', content: '' })); } };
  await discover(cfg, 'en', { alone: false, tools }); await discover(cfg, 'en', { alone: false, tools, again: true });
  expect(n).toBe(1); // too soon
  write('adapters', { ...local(cfg), at: Date.now() - 600_000 });
  await discover(cfg, 'en', { alone: false, tools, again: true });
  expect([n, local(cfg).sites.map(s => [s.name, s.status])]).toEqual([2, [['one.example.com', 'no'], ['two.example.com', 'no']]]);
});

// ---- Recipes without any AI
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]);
const daysAgo = n => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const web = pages => ({ permitted: async () => true, load: async (url, type) => { if (type === 'bytes') return PNG; const p = pages[url]; if (p === undefined) throw new Error('HTTP 404'); return p; }, places: async (t, c) => (await import('../src/places.js')).arePlaces(t, c, async () => []), far: async (cfg, n) => (await import('../src/places.js')).farFrom(cfg, n, undefined, async () => []) });
const LEEDS = { species: 'cat', place: 'Leeds, England, United Kingdom', country: 'GB', lat: 53.8, lng: -1.55, radiusKm: 40 };
const row = (kind, animal, n, town, day) => `<div class="card tw-1/2"><a href="/pet/${n}"><img src="/img/${n}.jpg"></a><h3>${kind} ${animal}</h3><p class="x">Black and white</p><p class="x">${town}</p><span class="when">${day.split('-').reverse().join('/')}</span></div>`;
const listOf = rows => `<html lang="en"><head><title>Lost and found pets</title></head><body><nav><a href="/">Home</a><a href="/lost">Lost</a></nav><main>${rows.join('')}</main></body></html>`;
const animalPage = '<html><body><h1>Found</h1><p>Please call us if this is yours.</p></body></html>';

test('without AI: finds the list, its fields, cats from dogs, found from lost', async () => {
  const { writeAlone } = await import('../src/adapters.js');
  const rows = [row('Found', 'cat', 1, 'Leeds, West Yorkshire', daysAgo(1)), row('Lost', 'cat', 2, 'Bradford', daysAgo(2)), row('Found', 'dog', 3, 'Harrogate', daysAgo(3)), row('Found', 'kitten', 4, 'Wakefield', daysAgo(4)), row('Found', 'cat', 5, 'Plymouth', daysAgo(5))];
  const pages = { 'https://pets.example.org/list': listOf(rows), ...Object.fromEntries([1, 2, 3, 4, 5].map(n => [`https://pets.example.org/pet/${n}`, animalPage])) };
  const { recipe, listings, no } = await writeAlone({ name: 'pets.example.org', url: 'https://pets.example.org/list', others: [] }, LEEDS, web(pages));
  expect(no).toBeUndefined();
  expect(listings.map(l => [l.url.split('/').at(-1), l.place, l.date])).toEqual([['1', 'Leeds, West Yorkshire', daysAgo(1)], ['4', 'Wakefield', daysAgo(4)], ['5', 'Plymouth', daysAgo(5)]]);
  expect(listings.every(l => l.photo.endsWith('.jpg'))).toBe(true);
  expect(recipe.wide).toBe(true); // Plymouth is far away
  expect(R.validRecipe(recipe)).toBe(true);
});

test('without AI: follows the links to the list, tries the same page for the other animal, reads several pages', async () => {
  const { writeAlone } = await import('../src/adapters.js');
  const dogs = n => listOf([1, 2, 3].map(i => `<li class="ad"><a href="/ad/${n}${i}">Found dog in Leeds, brown</a><img data-src="/p/${n}${i}.jpg" src="/blank.gif"><time datetime="${daysAgo(n * 3 + i)}">recently</time></li>`)).replace('<main>', '<main><a href="/found/dogs?page=2">2</a>');
  const pages = { 'https://a.example.org/': '<html><title>Pets</title><body><a href="/advice/how-to">Advice</a><a href="/found/cats">Found cats</a></body></html>', 'https://a.example.org/found/cats': '<html><title>Found cats</title><body>Nothing today</body></html>',
    'https://a.example.org/found/dogs': dogs(0), 'https://a.example.org/found/dogs?page=1': dogs(0), 'https://a.example.org/found/dogs?page=2': dogs(1), ...Object.fromEntries(['01', '02', '03', '11', '12', '13'].map(n => [`https://a.example.org/ad/${n}`, animalPage])) };
  const { recipe, listings } = await writeAlone({ name: 'a.example.org', url: 'https://a.example.org/', others: [] }, { ...LEEDS, species: 'dog' }, web(pages));
  expect(recipe).toMatchObject({ search: 'https://a.example.org/found/dogs?page={page}', pages: 4 });
  expect(listings.length).toBe(3); expect(listings[0]).toMatchObject({ date: daysAgo(1), photo: 'https://a.example.org/p/01.jpg' });
  expect(listings[0].place).toContain('Leeds');
});

test('without AI: reads the data a page asks for, and refuses news, advice, adoption and lost animals', async () => {
  const { writeAlone } = await import('../src/adapters.js');
  const data = JSON.stringify({ results: [1, 2, 3, 4].map(id => ({ id: 70 + id, title: `${id === 2 ? 'Lost' : 'Found'} Female Cat, tabby`, place: 'Leeds', dateLostOrFound: daysAgo(id), listingPreviewLink: `https://vue.example.org/view/${70 + id}`, avatar: null })) });
  const app = '<html><title>Lost and found</title><body><div id="app"></div></body></html>', api = 'https://vue.example.org/search?found=true';
  const tools = { ...web({ 'https://vue.example.org/lostpet': app, [api]: data, ...Object.fromEntries([71, 73, 74].map(n => [`https://vue.example.org/view/${n}`, animalPage])) }), look: async () => ({ html: app, data: [{ url: api, body: data }] }) };
  const { recipe, listings } = await writeAlone({ name: 'vue.example.org', url: 'https://vue.example.org/lostpet', others: [] }, LEEDS, tools);
  expect(recipe).toMatchObject({ format: 'json', search: api, item: 'results' }); expect(listings.length).toBe(3);
  const refused = async (title, cards) => (await writeAlone({ name: 'n.example.org', url: 'https://n.example.org/x', others: [] }, LEEDS, web({ 'https://n.example.org/x': `<html><title>${title}</title><body>${cards}</body></html>`, ...Object.fromEntries([1, 2, 3].map(n => [`https://n.example.org/pet/${n}`, animalPage])) }))).no;
  expect(await refused('Lost cats in Leeds', [1, 2, 3].map(n => row('Lost', 'cat', n, 'Leeds', daysAgo(n))).join(''))).toContain('lost animals only');
  expect(await refused('Found cats in Leeds', [1, 2, 3].map(n => `<div class="post"><a href="/guides/${n}"><img src="/i/${n}.jpg"><h2>What to do with a cat, part ${n}</h2></a></div>`).join(''))).toBeTruthy();
  expect(await refused('Cats in Leeds', [1, 2, 3].map(n => row('Adopt this', 'cat', n, 'Leeds', daysAgo(n))).join(''))).toContain('nothing says');
});

test('places: towns are known without asking anyone, even inside a sentence or an address', async () => {
  const { townIn, towns, spotsIn, farFrom } = await import('../src/places.js'), gb = await towns('GB'), us = await towns('US');
  expect(townIn('Found Dog Akita Ware Hertfordshire SG12', gb)).toBe('Ware, Hertfordshire');
  expect(townIn('Black cat with yellow eyes', gb)).toBe('');
  expect(townIn('/lost-found/found-cat-boca-raton-fl-eb0ee711', us)).toBe('Boca Raton, FL');
  expect(townIn('Perro encontrado: Desconocido en Gójar (Granada)', await towns('ES'))).toBe('Gójar, Granada');
  expect(spotsIn('Springfield, IL', us).every(s => s.region.startsWith('IL'))).toBe(true);
  const ISIGNY = { country: 'FR', lat: 48.62, lng: -1.17, radiusKm: 50 };
  for (const [t, far] of [['TOULOUSE Entrée le 30/12/2026', true], ['Montigny-Mornay ( 21 ) - 30/12/2026', true], ['Didier (972)', true], ['Avranches Entrée le 30/12/2026', false]]) expect([t, await farFrom(ISIGNY, t)]).toEqual([t, far]);
  expect(spotsIn('Bretteville-sur-Ay (50)', await towns('FR')).length).toBeGreaterThan(0);
  const { townsLike, townNear } = await import('../src/places.js');
  expect((await townsLike('Isigny-le-Buat', [], 'fr'))[0]).toMatchObject({ country: 'FR' });
  expect((await townsLike('bristol, uk', [], 'en')).length + (await townsLike('Bristol, United Kingdom', [], 'en')).length).toBeGreaterThan(0);
  expect((await townsLike('Springfield, IL', ['US'], 'en'))[0].name).toContain('Illinois'); expect(await townsLike('zzzzqq', [], 'en')).toEqual([]);
  expect((await townNear(53.8, -1.55, ['GB'], 'en')).name).toContain('United Kingdom'); expect(await townNear(0, -30, ['GB'], 'en')).toBeNull();
  // Anywhere in the world, whatever the language of the browser.
  for (const [lat, lng, country, name] of [[40.4168, -3.7038, 'ES', 'Madrid'], [36.74, -5.16, 'ES', 'Ronda'], [28.1, -15.42, 'ES', 'Palmas'], [-33.87, 151.21, 'AU', 'Sydney'], [35.68, 139.7, 'JP', ''], [-16.5, -68.15, 'BO', 'La Paz'], [-17.8, 177.42, 'FJ', 'Nadi'], [43.34, -1.79, 'ES', 'Ir']]) {
    const p = await townNear(lat, lng, [], 'fr'); expect([lat, p?.country]).toEqual([lat, country]); expect(p.name).toContain(name);
  }
  for (const [said, country, name] of [['Madrid', 'ES', 'Madrid'], ['Séville', 'ES', 'Sevilla'], ['ronda', 'ES', 'Ronda'], ['barcelo', 'ES', 'Barcelona'], ['Madrid, Espagne', 'ES', 'Madrid'], ['Espagne', 'ES', 'Madrid'], ['Lisbonne', 'PT', 'Lisbo'], ['Sydney', 'AU', 'Sydney'], ['Paris', 'FR', 'Paris'], ['Rennes', 'FR', 'Rennes']]) {
    // A name known in several countries, or only begun: the town is among the first to choose from.
    const p = (await townsLike(said, [], 'fr')).slice(0, /^(ronda|barcelo)$/.test(said) ? 3 : 1).find(t => t.country === country);
    expect([said, p?.country]).toEqual([said, country]); expect(p.name).toContain(name);
  }
  const { foreign } = await import('../src/places.js'), es = await towns('ES');
  expect(['Avellaneda, AR', 'La Paz — Bolivia', 'Madrid, ES', 'Madrid, España', 'Girona, Cataluña'].map(t => foreign(t, 'ES', es))).toEqual([true, true, false, false, false]);
  expect(['Paris, TX', 'Atlanta, Georgia', 'Paris, France'].map(t => foreign(t, 'US', us))).toEqual([false, false, true]);
  expect(await farFrom(LEEDS, 'Bradford')).toBe(false); expect(await farFrom(LEEDS, 'Plymouth, Devon')).toBe(true);
});

test('recipes: several places read together, a town after its label, two digit years', async () => {
  const html = [1, 2].map(n => `<li class="a"><b class="s">Found</b><i class="k">Cat</i><a href="/${n}">Date: 12.03.26 Location: Levin Colour: black</a></li>`).join('');
  const recipe = { name: 'x.example.org', search: 'https://x.example.org/l', format: 'html', item: 'li.a', foundWords: ['found'], titleWords: { cat: ['cat'], dog: ['dog'] },
    fields: { url: { select: 'a', attr: 'href' }, kind: { select: '.s,.k', join: true }, place: { select: 'a', after: ['Location:'], until: ['Colour'] }, date: { select: 'a', order: 'DMY' } } };
  expect(R.validRecipe(recipe)).toBe(true);
  const { listings } = await R.parse(html, recipe, 'cat');
  expect(listings.map(l => [l.place, l.date])).toEqual([['Levin', '2026-03-12'], ['Levin', '2026-03-12']]);
});

test('discovery works with the AI off', async () => {
  const { discover, local, localRecipes } = await import('../src/adapters.js'), fresh = [];
  const pages = { 'https://b.example.org/found-cats': listOf([1, 2, 3].map(n => row('Found', 'cat', n, 'Leeds', daysAgo(n)))), ...Object.fromEntries([1, 2, 3].map(n => [`https://b.example.org/pet/${n}`, animalPage])) };
  const never = () => { throw new Error('the AI must not be asked'); };
  await discover(LEEDS, 'en', { useAi: false, onSite: async r => { fresh.push(r.name); }, tools: { ...web(pages), ask: never, search: async () => [{ url: 'https://b.example.org/found-cats', title: 'Found cats', content: '' }, { url: 'https://c.example.org/', title: 'Lost and found', content: '' }] } });
  expect(fresh).toEqual(['b.example.org']); expect(localRecipes(LEEDS).length).toBe(1);
  expect(local(LEEDS).sites.find(s => s.name === 'c.example.org')).toMatchObject({ status: 'waiting', why: 'HTTP 404' });
});

// ---- Cats and dogs
// A home page as found on a real website, with invented content: parts of a page that each name several animals, and three lost ones.
const lostCard = (kind, name, text) => `<article><img src="/photo/${name}"><span>Perdido</span><span>${kind}</span><h3>${name}</h3><p>${text}</p><a href="/avisos/${name}">Ver aviso</a></article>`;
const section = (title, link, body) => `<section class="pt-4"><h2 class="big">${title}</h2><a class="gap-2" href="${link}">Ver todos</a><div class="pb-6">${body}</div></section>`;
const HOME_PAGE = `<html lang="es"><head><title>Animales perdidos y encontrados</title></head><body><main>
  ${section('Red de colaboradores', '/red', '<article><img src="/logo/1">Protectora recogidas. Atiende: Perros Gatos</article><article><img src="/logo/2">Atiende: Gatos</article>')}
  ${section('Animales que buscan hogar', '/adopcion', '<article><img src="/a/1">Gato en adopción</article><article><img src="/a/2">Perro en adopción</article>')}
  ${section('Animales que buscamos', '/avisos', lostCard('Perro', 'Toby', 'Sustraído en Madrid.') + lostCard('Gato', 'Nube', 'Gatita perdida. Si alguien la ha visto o encontrado, avise.') + lostCard('Perro', 'Roco', 'Se perdió en Toledo.'))}
</main></body></html>`;
const BY_SECTION = { name: 'home.example.org', search: 'https://home.example.org/', format: 'html', item: 'section.pt-4', titleWords: { cat: ['gato', 'gata', 'gatita'], dog: ['perro', 'perra'] }, foundWords: ['encontrado', 'recogidas', 'visto'], wide: true,
  fields: { url: { select: 'a.gap-2', attr: 'href' }, title: { select: 'h2.big' }, photo: { select: 'img', attr: 'src' }, kind: { select: 'article:nth-child(2),div.pb-6', join: true }, place: { select: 'p' } } };

test('a block that names cats and dogs alike is not one animal: never shown, and the recipe is refused', async () => {
  const { tryRecipe, writeAlone } = await import('../src/adapters.js'), tools = web({ 'https://home.example.org/': HOME_PAGE });
  for (const species of ['cat', 'dog']) {
    const { listings } = await R.parse(HOME_PAGE, BY_SECTION, species, 'ES');
    expect(listings).toEqual([]);
    // Nor when "kind" happens to read the card of one of them: the picture is another one's.
    expect((await R.parse(HOME_PAGE, { ...BY_SECTION, fields: { ...BY_SECTION.fields, kind: { select: 'article:nth-child(2) span' } } }, species, 'ES')).listings).toEqual([]);
    await expect(tryRecipe(BY_SECTION, { ...LEEDS, species, country: 'ES' }, tools)).rejects.toThrow('cannot be told from dogs');
    const { recipe, no } = await writeAlone({ name: 'home.example.org', url: 'https://home.example.org/', others: [] }, { ...LEEDS, species, country: 'ES' }, tools);
    expect([recipe, !!no]).toEqual([undefined, true]);
  }
});

test('cats and dogs: the title of the animal comes first, whatever the language, and the other one is never shown', async () => {
  const mixed = { name: 'm.example.org', search: 'https://m.example.org/', format: 'html', item: 'li', titleWords: { cat: ['gato', 'gata', 'cat'], dog: ['perro', 'perra', 'dog'] }, fields: { url: { select: 'a', attr: 'href' }, title: { select: 'b' }, kind: { select: 'p' } } };
  const li = (n, title, text) => `<li><a href="/ad/${n}">ver</a><b>${title}</b><p>${text}</p></li>`;
  const html = [li(1, 'Gato encontrado', 'Convive bien con perros'), li(2, 'Perro encontrado', 'No le gustan los gatos'), li(3, 'Cadela atopada', 'Estaba a xogar cos gatos'), li(4, 'Gos trobat', 'jugaba con un gato'), li(5, 'Can atopado en Vigo', 'andaba tras un gato'),
    li(6, 'Cão encontrado', 'brincava com uma gata'), li(7, 'Animal encontrado', 'Un gato o un perro'), li(8, 'Toby', 'perra'), li(9, 'Toby', 'gata'), li(10, 'Animal encontrado', 'sin más'), li(11, 'Perdido: gato', 'gato'), li(12, 'Gato encontrado', 'Perro')].join('');
  const ids = async (recipe, species) => (await R.parse(html, recipe, species)).listings.map(l => +l.url.split('/').at(-1));
  expect([await ids(mixed, 'cat'), await ids(mixed, 'dog'), await ids(mixed, 'other')]).toEqual([[1, 9], [2, 3, 4, 5, 6, 8], [10]]);
  // A list said to hold one animal only: what a listing says about itself still wins.
  const { titleWords, ...rest } = mixed;
  expect(await ids({ ...rest, species: { cat: ['all'] } }, 'cat')).toEqual([1, 7, 8, 9, 10, 12]);
  expect(await ids({ ...rest, species: { dog: ['all'] } }, 'dog')).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(F.isFound('Perro encontrado, se lleva bien con gatos', 'cat')).toBe(false);
  expect(F.isFound('Perro encontrado, se lleva bien con gatos', 'dog')).toBe(true);
});

test('recipes written under older rules are dropped with what they found', async () => {
  const { local, localRecipes, retire } = await import('../src/adapters.js'), before = { adapters: read('adapters', null), listings: read('listings', {}) };
  const cfg = { ...MIAMI }, key = JSON.stringify([cfg.species, cfg.lat.toFixed(2), cfg.lng.toFixed(2)]);
  write('adapters', { key, at: Date.now(), sites: [{ name: 'home.example.org', status: 'read', recipe: BY_SECTION }] });
  write('listings', { a: { id: 'a', source: 'home.example.org' }, b: { id: 'b', source: 'petalert.fr' } });
  expect([local(cfg).sites, localRecipes(cfg)]).toEqual([null, []]);
  expect(retire()).toBe(true);
  expect(Object.keys(read('listings', {}))).toEqual(['b']);
  expect(retire()).toBe(false);
  write('adapters', before.adapters); write('listings', before.listings);
});
