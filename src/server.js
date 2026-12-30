import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { APP, FOUND_PHOTOS, PET_PHOTOS } from './paths.js';
import { checkRunning, log, read, write } from './store.js';
import { departmentsAround, searchTown, SPECIES } from './sources.js';

const IDLE_MS = 60 * 60_000;
const MAX_PHOTOS = 6;
const MAX_UPLOAD = 6_000_000;
const PORTS = [4825, 4826, 4827, 0];

const same = (a, b) => {
  const [x, y] = [Buffer.from(String(a ?? '')), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};
const json = (value, status = 200) => Response.json(value, { status });

function startCheck() {
  if (checkRunning()) return;
  spawn(process.execPath, [path.join(APP, 'src', 'main.js'), 'check'], {
    env: { ...process.env, BUN_BE_BUN: '1' }, stdio: 'ignore', detached: true, windowsHide: true,
  }).unref();
}

const petPhotos = () => fs.readdirSync(PET_PHOTOS).filter(f => f.endsWith('.jpg')).sort();

function status() {
  const dismissed = read('dismissed', {});
  const state = read('state', {});
  const listings = Object.values(read('listings', {})).map(({ id, source, url, title, place, date, status: s, score, reason, file }) =>
    ({ id, source, url, title, place, date, status: s, score, reason, file, dismissed: !!dismissed[id] }));
  return {
    config: read('config', null), photos: petPhotos(), listings, checking: checkRunning(),
    lastCheck: state.lastCheck, aiRetryAt: state.aiRetryAt, failures: state.failures ?? {},
  };
}

async function saveConfig(body) {
  const lat = Number(body.lat), lng = Number(body.lng), radiusKm = Number(body.radiusKm);
  if (!SPECIES.includes(body.species) || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)
    || !(radiusKm >= 5 && radiusKm <= 100) || !/^(\d{4}-\d{2}-\d{2})?$/.test(body.lostDate ?? '')
    || typeof body.useAi !== 'boolean') return json({ error: 'invalid' }, 400);
  if (!petPhotos().length && body.useAi) return json({ error: 'photo' }, 400);
  const old = read('config', null);
  const cfg = {
    petName: String(body.petName ?? '').trim().slice(0, 60) || '?', species: body.species,
    place: String(body.place ?? '').slice(0, 100), lat, lng, radiusKm, lostDate: body.lostDate || '',
    useAi: body.useAi, lang: body.lang === 'fr' ? 'fr' : 'en',
    departments: await departmentsAround(lat, lng, radiusKm), ready: true,
  };
  if (!cfg.departments.length) return json({ error: 'place' }, 400);
  if (old && old.species !== cfg.species) write('listings', {});
  write('config', cfg);
  startCheck();
  return json({ ok: true });
}

async function api(req, url) {
  const route = `${req.method} ${url.pathname}`;
  if (route === 'GET /api/status') return json(status());
  if (route === 'GET /api/towns') {
    const q = (url.searchParams.get('q') ?? '').trim();
    return json(q.length < 2 ? [] : await searchTown(q.slice(0, 80)));
  }
  if (route === 'POST /api/config') return saveConfig(await req.json());
  if (route === 'POST /api/check') { startCheck(); return json({ ok: true }); }
  if (route === 'POST /api/dismiss') {
    const { id, dismissed } = await req.json();
    const all = read('dismissed', {});
    if (dismissed) all[String(id)] = true; else delete all[String(id)];
    write('dismissed', all);
    return json({ ok: true });
  }
  if (route === 'POST /api/photos') {
    if (petPhotos().length >= MAX_PHOTOS) return json({ error: 'too many' }, 400);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > MAX_UPLOAD || bytes[0] !== 0xff || bytes[1] !== 0xd8) return json({ error: 'not a jpeg' }, 400);
    fs.writeFileSync(path.join(PET_PHOTOS, `${Date.now()}-${randomBytes(4).toString('hex')}.jpg`), bytes, { mode: 0o600 });
    return json({ photos: petPhotos() });
  }
  const del = req.method === 'DELETE' && url.pathname.match(/^\/api\/photos\/([\w-]+\.jpg)$/);
  if (del) { fs.rmSync(path.join(PET_PHOTOS, del[1]), { force: true }); return json({ photos: petPhotos() }); }
  return json({ error: 'not found' }, 404);
}

function photo(url) {
  const m = url.pathname.match(/^\/photo\/(pet|found)\/([\w-]+\.jpg)$/);
  const file = m && path.join(m[1] === 'pet' ? PET_PHOTOS : FOUND_PHOTOS, m[2]);
  return file && fs.existsSync(file) ? new Response(Bun.file(file), { headers: { 'Content-Type': 'image/jpeg' } })
    : new Response('', { status: 404 });
}

export async function serve() {
  let token = read('token', null);
  if (!token) write('token', token = randomBytes(24).toString('hex'));

  const running = read('server', null);
  if (running) {
    try {
      const r = await fetch(`http://127.0.0.1:${running.port}/api/status`, {
        headers: { Cookie: `opa=${token}` }, signal: AbortSignal.timeout(2000) });
      if (r.ok && r.headers.get('x-open-pet-alert')) return { url: `http://127.0.0.1:${running.port}/?t=${token}` };
    } catch { /* not running any more */ }
  }

  let last = Date.now();
  let server;
  const page = fs.readFileSync(path.join(APP, 'src', 'ui.html'));
  const handle = async req => {
    const url = new URL(req.url);
    const origin = `http://127.0.0.1:${server.port}`;
    // Refuses other websites (and DNS rebinding) even though we only listen on this computer.
    if (req.headers.get('host') !== `127.0.0.1:${server.port}`) return new Response('', { status: 403 });
    if (url.pathname === '/' && same(url.searchParams.get('t'), token)) {
      return new Response(null, { status: 303, headers: {
        Location: '/', 'Set-Cookie': `opa=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` } });
    }
    if (!same(req.headers.get('cookie')?.match(/(?:^|;\s*)opa=([0-9a-f]+)/)?.[1], token)) {
      return new Response('Open Pet Alert: please use the shortcut to open this page.', { status: 403 });
    }
    if (req.method !== 'GET' && req.headers.get('origin') !== origin) return new Response('', { status: 403 });
    last = Date.now();
    if (url.pathname === '/') return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    if (url.pathname.startsWith('/photo/')) return photo(url);
    return api(req, url);
  };
  const fetchHandler = async req => {
    let res;
    try { res = await handle(req); } catch (e) { log(`page error: ${e.message}`); res = json({ error: 'internal' }, 500); }
    res.headers.set('X-Open-Pet-Alert', '1');
    res.headers.set('Cache-Control', 'no-store');
    res.headers.set('Referrer-Policy', 'no-referrer');
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('Content-Security-Policy',
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    return res;
  };
  for (const port of PORTS) {
    try { server = Bun.serve({ hostname: '127.0.0.1', port, fetch: fetchHandler, maxRequestBodySize: MAX_UPLOAD + 1000 }); break; } catch (e) {
      if (port === 0) throw e;
    }
  }
  write('server', { port: server.port });

  // Also check from here, for computers without any scheduler.
  setInterval(() => {
    if (Date.now() - last > IDLE_MS) process.exit(0);
    const lastCheck = Date.parse(read('state', {}).lastCheck ?? 0) || 0;
    if (read('config', null)?.ready && Date.now() - lastCheck > 65 * 60_000) startCheck();
  }, 60_000);
  return { url: `http://127.0.0.1:${server.port}/?t=${token}`, server };
}
