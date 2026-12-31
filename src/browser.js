// Some websites show their listings only once their scripts have run. For those, a browser already on the computer
// (Edge, Chrome, Brave, Chromium) opens the page out of sight, with an empty profile of its own, and gives back the result.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publicUrl, sleep, UA } from './net.js';

/** The first browser found, or null. */
export function findBrowser() {
  if (process.env.OPA_BROWSER) return process.env.OPA_BROWSER;
  const e = process.env;
  if (process.platform === 'win32') {
    const parts = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe', 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'];
    return parts.flatMap(p => [e['ProgramFiles(x86)'], e.ProgramFiles, e.LOCALAPPDATA].filter(Boolean).map(d => path.join(d, p))).find(f => fs.existsSync(f)) ?? null;
  }
  if (process.platform === 'darwin') {
    return ['Google Chrome', 'Microsoft Edge', 'Brave Browser', 'Chromium'].flatMap(n => ['/Applications', path.join(os.homedir(), 'Applications')].map(d => `${d}/${n}.app/Contents/MacOS/${n}`)).find(f => fs.existsSync(f)) ?? null;
  }
  return ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge-stable', 'brave', 'brave-browser'].map(n => Bun.which(n)).find(Boolean) ?? null;
}

// Visitor counters and ads: our visits are not to be counted.
const COUNTERS = /(^|\.)(googletagmanager|google-analytics|doubleclick|googlesyndication|googleadservices|hotjar|clarity|facebook|connect\.facebook|segment)\.(com|net|io|ms)$|^www\.google\.com$/;

const PROFILE = 'opa-browser-', running = new Set();
const kill = (pid, group) => { try { process.kill(group ? -pid : pid, 'SIGKILL'); } catch { /* already gone */ } };
// Stopped in the middle of a page: the browser must not stay behind, out of sight.
const leave = () => { for (const c of running) kill(c.pid, process.platform !== 'win32'); };
let ready = false;
function prepare() {
  if (ready) return;
  ready = true;
  process.on('exit', leave);
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(1));
  // What a power cut or a forced stop left there.
  for (const name of fs.readdirSync(os.tmpdir()).filter(n => n.startsWith(PROFILE))) try {
    const dir = path.join(os.tmpdir(), name);
    if (Date.now() - fs.statSync(dir).mtimeMs < 3_600_000) continue;
    const pid = process.platform !== 'win32' && Number(fs.readlinkSync(path.join(dir, 'SingletonLock'), 'utf8').match(/-(\d+)$/)?.[1]);
    // Its number may belong to another program by now.
    if (pid > 1 && String(spawnSync('ps', ['-o', 'command=', '-p', String(pid)]).stdout || '').includes(dir)) kill(pid, true);
    fs.rmSync(dir, { recursive: true, force: true });
  } catch { /* in use, or not ours */ }
}

let queue = Promise.resolve();
/** The page once its scripts have run, and the data it asked its own website for: { html, data: [{ url, body }] }. One at a time, to stay light. permitted: what robots.txt allows, for the data the page asks for too. */
export function render(url, options) {
  const mine = queue.then(() => open(url, options));
  queue = mine.catch(() => {});
  return mine;
}

async function open(url, { permitted = async () => true, timeoutMs = 40_000 } = {}) {
  const exe = findBrowser();
  if (!exe) throw new Error('this website needs a browser such as Edge or Chrome');
  if (!publicUrl(url)) throw new Error('address refused');
  prepare();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), PROFILE)), end = Date.now() + timeoutMs;
  const child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-sync', '--disable-background-networking', '--disable-gpu', '--mute-audio', '--window-size=1280,2400', 'about:blank'], { stdio: 'ignore', windowsHide: true, detached: process.platform !== 'win32' });
  if (child.pid) running.add(child);
  let failed; child.on('error', e => { failed = e; });
  let ws, send;
  try {
    const late = () => { if (failed) throw failed; if (Date.now() > end) throw new Error('the browser took too long'); };
    let port;
    while (!port) { late(); await sleep(100); try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* starting */ } }
    let page;
    while (!page) { late(); page = (await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => [])).find(p => p.type === 'page'); if (!page) await sleep(100); }
    ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('the browser did not answer')); });
    let id = 0, busy = new Set(), quiet = Date.now(), loaded = false, status = 0;
    const asked = new Map(), data = [];
    const waiting = new Map(); send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++id, [ok, no]); ws.send(JSON.stringify({ id, method, params })); });
    ws.onclose = () => { for (const [, no] of waiting.values()) no(new Error('the browser closed')); };
    const own = new URL(url).hostname, site = own.replace(/^www\./, ''), ours = u => { const h = publicUrl(u) && new URL(u).hostname; return !!h && (h === site || h.endsWith(`.${site}`)); };
    ws.onmessage = async ({ data: message }) => {
      const m = JSON.parse(message), p = m.params;
      if (m.id) { const [ok, no] = waiting.get(m.id) ?? []; waiting.delete(m.id); if (m.error) no?.(new Error(m.error.message)); else ok?.(m.result); return; }
      if (m.method === 'Fetch.requestPaused') {
        const to = publicUrl(p.request.url);
        // Never the user's own network; and what robots.txt refuses is not asked for either.
        const fine = to && !COUNTERS.test(new URL(to).hostname) && (new URL(to).hostname !== own || !['XHR', 'Fetch', 'Document'].includes(p.resourceType) || await permitted(to).catch(() => false));
        send(fine ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId: p.requestId, ...(fine ? {} : { errorReason: 'BlockedByClient' }) }).catch(() => {});
      }
      if (m.method === 'Network.requestWillBeSent' && ['Document', 'Script', 'XHR', 'Fetch'].includes(p.type) && ours(p.request.url)) { busy.add(p.requestId); quiet = Date.now(); if (p.request.method === 'GET') asked.set(p.requestId, p.request.url); }
      if (m.method === 'Network.responseReceived' && !(['XHR', 'Fetch'].includes(p.type) && /json/.test(p.response.mimeType) && p.response.status === 200)) asked.delete(p.requestId);
      if (m.method === 'Network.loadingFailed') { busy.delete(p.requestId); quiet = Date.now(); }
      if (m.method === 'Network.loadingFinished') {
        // The lists a page asks for: reading them directly is lighter than the page.
        if (asked.has(p.requestId) && data.length < 12) await send('Network.getResponseBody', { requestId: p.requestId }).then(r => { if (!r.base64Encoded && r.body.length < 12_000_000) data.push({ url: asked.get(p.requestId), body: r.body }); }).catch(() => {});
        busy.delete(p.requestId); quiet = Date.now();
      }
      if (m.method === 'Network.responseReceived' && p.type === 'Document' && !status) status = p.response.status;
      if (m.method === 'Page.loadEventFired') loaded = true;
    };
    await Promise.all([send('Page.enable'), send('Network.enable'), send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })]);
    const { userAgent } = await send('Browser.getVersion');
    await send('Network.setUserAgentOverride', { userAgent: `${userAgent} ${UA}` });
    const { errorText } = await send('Page.navigate', { url });
    if (errorText) throw new Error(errorText);
    // Ready once nothing has been downloaded for a while; some pages never stop, so not for ever.
    const start = Date.now();
    while (!(loaded && !busy.size && Date.now() - quiet > 1500) && Date.now() - start < 15_000) { late(); await sleep(200); }
    if (status >= 400) throw new Error(`HTTP ${status}`);
    const { result } = await send('Runtime.evaluate', { expression: 'document.documentElement.outerHTML', returnByValue: true });
    return { html: String(result.value ?? '').slice(0, 12_000_000), data };
  } finally {
    // Asked politely first: on some computers the program we started is only a launcher.
    if (send && ws?.readyState === 1) await Promise.race([send('Browser.close').catch(() => {}), sleep(2000)]);
    ws?.close(); if (child.exitCode === null) await Promise.race([new Promise(ok => child.once('exit', ok)), sleep(1500)]);
    // On Linux and macOS it has a group of its own, so that nothing it started stays behind.
    try { process.platform === 'win32' ? child.kill() : process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    if (child.exitCode === null && !failed) await Promise.race([new Promise(ok => child.once('exit', ok)), sleep(3000)]);
    running.delete(child);
    // Its helpers stop a moment after it.
    for (let i = 0; i < 10 && fs.existsSync(profile); i++) try { fs.rmSync(profile, { recursive: true, force: true }); } catch { await sleep(300); }
  }
}
