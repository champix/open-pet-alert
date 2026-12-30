// Run with: bun test   (or: BUN_BE_BUN=1 opencode test)
import { afterAll, beforeAll, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'opa-test-'));
process.env.OPA_HOME = home;
const S = await import('../src/sources.js');
const { parseEvents, FreeLimit } = await import('../src/ai.js');
const { withLock, write } = await import('../src/store.js');
const { serve } = await import('../src/server.js');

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

test('petalert.fr listings', () => {
  const html = `<input name="reference"><a href="/fr/alerte-decouverte/380392-chat-trouve"><h6 class="card-title"><i></i> Chat trouv&eacute; </h6>
    <img src="/fr/image/380392-pet-alert-small-1.jpg"><span class="badgekey badge-dark col-12 ">Saint-L&#xF4;</span>
    <span itemprop="date">09.12.2026</span></a>`.replace('&eacute;', 'é');
  expect(S.parsePetAlertFr(html)).toEqual([{ id: 'petalert.fr:380392', source: 'petalert.fr',
    url: 'https://www.petalert.fr/fr/alerte-decouverte/380392-chat-trouve', title: 'Chat trouvé', place: 'Saint-Lô',
    date: '2026-12-09', photo: 'https://www.petalert.fr/fr/image/380392-pet-alert-standard-1.jpg' }]);
  expect(() => S.parsePetAlertFr('<html>maintenance</html>')).toThrow();
});

test('petalertglobal.com listings, without solved ones', () => {
  const items = [{ publicId: 'F1', type: 'FOUND', species: 'dog', city: 'Brécey', publishedAt: '2026-12-30T12:00:00Z', photoUrl: '/p' },
    { publicId: 'F2', type: 'SEEN', species: 'cat', resolvedAt: '2026-12-30' }];
  const out = S.parsePetAlertGlobal({ items });
  expect(out.length).toBe(1);
  expect(out[0]).toMatchObject({ title: 'Chien trouvé', date: '2026-12-30', photo: 'https://www.petalertglobal.com/p' });
  expect(() => S.parsePetAlertGlobal({ error: {} })).toThrow();
});

test('alerte-animal.fr listings, filtered by species', () => {
  const item = (t, d) => `<a href="https://alerte-animal.fr/x-${t.length}/" class="animal_link"><img src="https://alerte-animal.fr/nopic.png"><h3>${t}</h3> Le ${d} <div class="animal_info_ville margin">À Ormes (45)</div></a>`;
  const html = item('Chatte trouvée', '2 août 2026') + item('Chienne trouvée', '1er mai 2026') + item('Rat trouvé', '3 mai 2026');
  expect(S.parseAlerteAnimal(html, 'cat')[0]).toMatchObject({ place: 'Ormes (45)', date: '2026-08-02', photo: null });
  expect(S.parseAlerteAnimal(html, 'dog')[0].date).toBe('2026-05-01');
  expect(S.parseAlerteAnimal(html, 'other').map(l => l.title)).toEqual(['Rat trouvé']);
  expect(S.parseAlerteAnimal('Aucun animal trouvé', 'cat')).toEqual([]);
  expect(() => S.parseAlerteAnimal('<html></html>', 'cat')).toThrow();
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

test('the page refuses strangers', async () => {
  const get = (p, headers = {}) => fetch(base + p, { headers, redirect: 'manual' }).then(r => r.status);
  expect(await get('/')).toBe(403);
  expect(await get('/?t=wrong')).toBe(403);
  expect(await get('/api/status')).toBe(403);
  expect(await get('/', { Cookie: cookie })).toBe(200);
  expect(await get('/api/status', { Cookie: cookie, Host: 'evil.example' })).toBe(403);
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
  const ok = { species: 'cat', lat: 48.6, lng: -1.1, radiusKm: 40, lostDate: '2026-12-17', useAi: false };
  for (const bad of [{ species: 'dragon' }, { lat: 'x' }, { radiusKm: 5000 }, { lostDate: 'hier' }, { useAi: 'yes' }]) {
    expect((await send('/api/config', JSON.stringify({ ...ok, ...bad }))).status).toBe(400);
  }
});

test('a second start reuses the running page', async () => {
  write('server', { port: server.port });
  expect((await serve()).server).toBeUndefined();
});
