import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { APP, FOUND_PHOTOS, ICONS, PET_PHOTOS } from './paths.js';
import { CLOSE, VERY_CLOSE } from './alike.js';
import { addPhoto, COMPARED, MAX_PHOTOS, petPhotos, preferPhoto, removePhoto } from './photos.js';
import { checkRunning, log, read, tail, write } from './store.js';
import { aiInfo, connect, disconnect, pausedUntil, PROVIDERS, validKey } from './account.js';
import { tryAccount } from './ai.js';
import { map, refreshMap } from './map.js';
import { letter, nearby, saveLetter } from './nearby.js';
import { departmentsAround, placeAt, searchPlaces, townNear, townsLike } from './places.js';
import { MAX_PAGES, pageUrl, pagesFor } from './facebook.js';
import { SPECIES } from './recipes.js';
import { local, markShared, retire } from './adapters.js';
import { pack, relay, send, validShared } from './shared.js';
import { dueAt, HOURS, hours, nextCheck } from './timing.js';
import { fromBrowser, language, LANGUAGES } from './text.js';
import { closeNews, INSTALLED, latest, news, newer, noticeVersion, outcome, remove, step, update, VERSION } from './update.js';

const IDLE_MS = 60 * 60_000;
const MAX_UPLOAD = 6_000_000;
const PORTS = [4825, 4826, 4827, 0];

const same = (a, b) => {
  const [x, y] = [Buffer.from(String(a ?? '')), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};
const json = (value, status = 200) => Response.json(value, { status });

function startCheck(...options) {
  if (checkRunning()) return;
  spawn(process.execPath, [path.join(APP, 'src', 'main.js'), 'check', ...options], {
    env: { ...process.env, BUN_BE_BUN: '1' }, stdio: 'ignore', detached: true, windowsHide: true,
  }).unref();
}

/** A click is worth another try with an AI that was only busy. */
function retryAi() {
  const state = read('state', null);
  if (state?.aiBusy && !checkRunning()) write('state', { ...state, aiRetryAt: 0, aiBusy: false });
}

/** The pet is back: when, thanks to which website, and where to report the next stray animal. */
function homecoming() {
  const h = read('home', null); if (!h) return undefined;
  const sites = read('state', {}).sites ?? {}, count = {};
  for (const l of Object.values(read('listings', {}))) count[l.source] = (count[l.source] ?? 0) + 1;
  // The website that had the listing; else the one with the most listings around here.
  const name = h.source ?? Object.keys(count).sort((a, b) => count[b] - count[a])[0] ?? 'petalertglobal.com';
  return { at: h.at, sad: !!h.sad, where: { name, sure: !!h.source, url: sites[name]?.links?.[0]?.url ? `${new URL(sites[name].links[0].url).origin}/` : `https://www.${name}/` } };
}

/** Local websites found on the web, without their recipes. */
function localSites() {
  const cfg = read('config', null), s = cfg?.ready ? local(cfg) : {};
  return { step: checkRunning() ? s.step : undefined, sites: (s.sites ?? []).map(({ name, url, status: state, shared, why }) => ({ name, url, why, status: state, shared: !!shared, canShare: relayOpen && !shared && !!shareable(name) })) };
}

let relayOpen = false;
const lookAtRelay = async () => { relayOpen = !!await relay().catch(() => null); };

/** What sharing this website would send, only once its recipe has really brought listings here. */
function shareable(name) {
  const cfg = read('config', null), site = cfg?.ready && local(cfg).sites?.find(s => s.name === name && s.status === 'read'), visit = read('state', {}).sites?.[name];
  if (!site || !visit?.visited || visit.error || !Object.values(read('listings', {})).some(l => l.source === name)) return null;
  const entry = pack(site.recipe, cfg);
  return validShared(entry) ? entry : null;
}

const steps = [CLOSE, VERY_CLOSE];
/** The countries this user probably means: the one of the last search, then those of the browser's languages. */
const likely = req => [read('config', null)?.country, ...[...(req.headers.get('accept-language') ?? '').matchAll(/[a-z]{2}-([A-Z]{2})\b/g)].map(m => m[1])].filter(Boolean);
function status() {
  const dismissed = read('dismissed', {});
  const state = read('state', {});
  const listings = Object.values(read('listings', {})).filter(l => !l.same).map(({ id, source, url, title, place, date, status: s, score, reason, file, alike }) =>
    ({ id, source, url, title, place, date, status: s, score, reason, file, alike, dismissed: !!dismissed[id] }));
  return {
    lang: language(), version: VERSION, installed: INSTALLED, news: news(language()), update: outcome(), step: step(), config: read('config', null), photos: petPhotos(), compared: COMPARED, close: steps, maxPhotos: MAX_PHOTOS, listings, checking: checkRunning(),
    lastCheck: state.lastCheck, nextCheck: nextCheck(), hours: hours(), hourChoices: HOURS, aiRetryAt: pausedUntil(state), ai: aiInfo(read('config', null)?.country), failures: state.failures ?? {},
    sites: Object.entries(state.sites ?? {}).map(([name, { seen, ...s }]) => ({ name, ...s, dueAt: dueAt(name, s) })), aiError: state.aiError,
    local: localSites(), home: homecoming(),
    facebookPages: pagesFor(read('config', null) ?? {}),
  };
}

async function saveConfig(body) {
  const lat = Number(body.lat), lng = Number(body.lng), radiusKm = Number(body.radiusKm);
  if (!SPECIES.includes(body.species) || !(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)
    || !(radiusKm >= 5 && radiusKm <= 100) || !/^(\d{4}-\d{2}-\d{2})?$/.test(body.lostDate ?? '')
    || typeof body.useAi !== 'boolean' || !/^[A-Z]{2}$/.test(body.country ?? '')
    || typeof (body.facebook ?? false) !== 'boolean' || !Array.isArray(body.pages ?? [])) return json({ error: 'invalid' }, 400);
  if (!petPhotos().length && body.useAi) return json({ error: 'photo' }, 400);
  const pages = (body.pages ?? []).map(p => String(p).trim()).filter(Boolean);
  if (pages.length > MAX_PAGES || !pages.every(pageUrl)) return json({ error: 'page' }, 400);
  const cfg = {
    petName: String(body.petName ?? '').trim().slice(0, 60) || '?', species: body.species,
    place: String(body.place ?? '').slice(0, 200), country: body.country, lat, lng, radiusKm, lostDate: body.lostDate || '',
    useAi: body.useAi,
    facebook: !!body.facebook, pages: [...new Set(pages.map(pageUrl))],
    departments: await departmentsAround(lat, lng, radiusKm, body.country), ready: true,
  };
  write('config', cfg); write('home', null);
  retryAi();
  startCheck();
  return json({ ok: true });
}

async function api(req, url) {
  const route = `${req.method} ${url.pathname}`;
  if (route === 'GET /api/status') return json(status());
  if (route === 'GET /api/towns') {
    const q = (url.searchParams.get('q') ?? '').trim();
    return json(q.length < 2 ? [] : await searchPlaces(q.slice(0, 80), language()).catch(() => townsLike(q.slice(0, 80), likely(req), language())));
  }
  if (route === 'GET /api/place') {
    const [lat, lng] = ['lat', 'lng'].map(k => Number(url.searchParams.get(k) || NaN));
    if (!(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)) return json({ error: 'invalid' }, 400);
    return json(await placeAt(lat, lng, language()).catch(() => townNear(lat, lng, likely(req), language())));
  }
  if (route === 'GET /api/map') return json(map);
  if (route === 'POST /api/config') return saveConfig(await req.json());
  if (route === 'POST /api/home') {
    const { home, sad, id } = await req.json();
    write('home', home ? { at: Date.now(), sad: !!sad, source: read('listings', {})[String(id)]?.source } : null);
    if (!home) startCheck();
    return json({ ok: true });
  }
  if (route === 'POST /api/check') { retryAi(); startCheck('--all'); return json({ ok: true }); }
  if (route === 'GET /api/log') return json({ lines: tail(60) });
  if (route === 'POST /api/language') {
    const { lang } = await req.json();
    if (!LANGUAGES.includes(lang)) return json({ error: 'invalid' }, 400);
    write('settings', { ...read('settings', {}), lang });
    return json({ ok: true });
  }
  if (route === 'GET /api/nearby') {
    const cfg = read('config', null);
    return cfg ? json({ ...await nearby(cfg, url.searchParams.has('again')), letter: letter() }) : json({ error: 'not configured' }, 400);
  }
  if (route === 'POST /api/letter') return json(saveLetter(await req.json()));
  if (route === 'GET /api/share') return json({ entry: shareable(url.searchParams.get('name')) });
  if (route === 'POST /api/share') {
    const { name } = await req.json(), entry = shareable(name);
    if (!entry) return json({ error: 'invalid' }, 400);
    try { await send(entry); } catch (e) { log(`sharing ${name}: ${e.message}`); return json({ error: 'relay' }, 502); }
    markShared(read('config', null), name);
    return json({ ok: true });
  }
  if (route === 'POST /api/ai') {
    const { provider, key } = await req.json(), k = String(key ?? '').trim();
    if (!Object.hasOwn(PROVIDERS, provider) || !validKey(k)) return json({ error: 'key' }, 400);
    try { await tryAccount({ ...PROVIDERS[provider], key: k }); } catch (e) { log(`${PROVIDERS[provider].name}: ${e.message}`); return json({ error: String(e.message).slice(0, 200) }, 400); }
    connect(provider, k);
    const people = read('nearby', {});
    if (people.web?.retryAt) write('nearby', { ...people, web: { ...people.web, retryAt: 0 } }); // that pause was for the other AI
    log(`AI connected: ${PROVIDERS[provider].name}`);
    if (read('config', null)?.ready) startCheck();
    return json({ ok: true });
  }
  if (route === 'DELETE /api/ai') { disconnect(); return json({ ok: true }); }
  if (route === 'POST /api/hours') {
    const { hours: h } = await req.json();
    if (!HOURS.includes(h)) return json({ error: 'invalid' }, 400);
    write('settings', { ...read('settings', {}), hours: h });
    return json({ ok: true });
  }
  if (route === 'GET /api/update') {
    const version = await latest();
    return json({ version, available: newer(version, VERSION) });
  }
  if (route === 'POST /api/update' || route === 'POST /api/uninstall') {
    if (!INSTALLED) return json({ error: 'not installed' }, 400);
    if (route === 'POST /api/update') await update();
    else { await remove(); setTimeout(() => process.exit(0), 500); }
    return json({ ok: true });
  }
  if (route === 'POST /api/news') { closeNews(); return json({ ok: true }); }
  if (route === 'POST /api/quit') { setTimeout(() => process.exit(0), 200); return json({ ok: true }); }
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
    addPhoto(bytes);
    return json({ photos: petPhotos() });
  }
  const del = req.method === 'DELETE' && url.pathname.match(/^\/api\/photos\/([\w-]+\.jpg)$/);
  if (del) { removePhoto(del[1]); return json({ photos: petPhotos() }); }
  const first = req.method === 'POST' && url.pathname.match(/^\/api\/photos\/([\w-]+\.jpg)\/first$/);
  if (first) { preferPhoto(first[1]); return json({ photos: petPhotos() }); }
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
      const version = r.ok && r.headers.get('x-open-pet-alert');
      if (version === VERSION) return { url: `http://127.0.0.1:${running.port}/?t=${token}` };
      if (version) {
        // Left over from before an update: take its place, on the same address.
        await fetch(`http://127.0.0.1:${running.port}/api/quit`, { method: 'POST',
          headers: { Cookie: `opa=${token}`, Origin: `http://127.0.0.1:${running.port}` }, signal: AbortSignal.timeout(2000) });
        await new Promise(ok => setTimeout(ok, 700));
      }
    } catch { /* not running any more */ }
  }

  noticeVersion();
  if (!checkRunning()) retire();
  refreshMap(); lookAtRelay(); setInterval(lookAtRelay, 3_600_000).unref();
  let last = Date.now();
  let server;
  const page = fs.readFileSync(path.join(APP, 'src', 'ui.html'), 'utf8');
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
    if (url.pathname === '/') {
      // Remembered, because notifications are written while no browser is open.
      const browserLang = fromBrowser(req.headers.get('accept-language')), settings = read('settings', {});
      if (settings.browserLang !== browserLang) write('settings', { ...settings, browserLang });
      return new Response(page.replace('<html lang="en">', `<html lang="${language()}">`), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    if (['/paw.png', '/home.svg'].includes(url.pathname)) return new Response(Bun.file(path.join(ICONS, url.pathname.slice(1))));
    if (['/leaflet.js', '/leaflet.css'].includes(url.pathname)) return new Response(Bun.file(path.join(APP, 'vendor', 'leaflet', url.pathname.slice(1))));
    if (url.pathname.startsWith('/photo/')) return photo(url);
    return api(req, url);
  };
  const fetchHandler = async req => {
    let res;
    try { res = await handle(req); } catch (e) { log(`page error: ${e.message}`); res = json({ error: 'internal' }, 500); }
    res.headers.set('X-Open-Pet-Alert', VERSION);
    res.headers.set('Cache-Control', 'no-store');
    res.headers.set('Referrer-Policy', 'no-referrer');
    res.headers.set('X-Content-Type-Options', 'nosniff');
    res.headers.set('Content-Security-Policy',
      `default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: ${new URL(map.tiles).origin}; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
    return res;
  };
  for (const port of PORTS) {
    try { server = Bun.serve({ hostname: '127.0.0.1', port, fetch: fetchHandler, idleTimeout: 120, maxRequestBodySize: MAX_UPLOAD + 1000 }); break; } catch (e) {
      if (port === 0) throw e;
    }
  }
  write('server', { port: server.port });

  // Also check from here: on time while the page is open, and for computers without any scheduler.
  let started = 0;
  setInterval(() => {
    if (Date.now() - last > IDLE_MS) process.exit(0);
    const lastCheck = Date.parse(read('state', {}).lastCheck ?? 0) || 0;
    const due = (nextCheck() ?? Infinity) <= Date.now() || Date.now() - lastCheck > 20 * 60_000;
    if (read('home', null)) return; // found: nothing left to look for
    // The AI was paused while websites or photos wait for it: go on as soon as it may be asked again.
    const state = read('state', {}), cfg = read('config', null), until = state.aiRetryAt ?? 0;
    if (cfg?.ready && cfg.useAi && until && until < Date.now() && until > lastCheck && !checkRunning() && Date.now() - started > 60_000
      && ((local(cfg).sites ?? []).some(s => s.status === 'waiting') || Object.values(read('listings', {})).some(l => l.status === 'pending'))) { started = Date.now(); startCheck(); }
    if (read('config', null)?.ready && due && Date.now() - started > 5 * 60_000) { started = Date.now(); startCheck(); }
  }, 60_000);
  return { url: `http://127.0.0.1:${server.port}/?t=${token}`, server };
}
