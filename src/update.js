import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { APP, DATA, ROOT } from './paths.js';
import { get } from './net.js';
import { powershell } from './notify.js';
import { read, write } from './store.js';

const REPO = 'https://raw.githubusercontent.com/champix/open-pet-alert/main';
const API = 'https://api.github.com/repos/champix/open-pet-alert/contents';
const WINDOWS = process.platform === 'win32';
const SCRIPT = WINDOWS ? 'install.ps1' : 'install.sh';
const valid = v => (/^\d+\.\d+\.\d+$/.test(v ?? '') ? v : null);

export const VERSION = JSON.parse(fs.readFileSync(path.join(APP, 'version.json'), 'utf8')).version;
export const INSTALLED = path.basename(APP) === 'app' && path.dirname(APP) === ROOT;

export function newer(a, b) {
  const [x, y] = [a, b].map(v => v.split('.').map(Number));
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

// The plain address can lag several minutes behind a release. The API does not, but it
// limits the number of requests, so the plain address remains as a fallback.
export async function newest(name, download = get) {
  try {
    const { content, encoding } = await download(`${API}/${name}?ref=main`, 'json', { tries: 1 });
    if (encoding !== 'base64' || !content) throw new Error('unexpected answer');
    return Buffer.from(content, 'base64').toString('utf8');
  } catch { return download(`${REPO}/${name}`, 'text', { tries: 1 }); }
}

export async function latest() {
  const v = valid(JSON.parse(await newest('version.json')).version);
  if (!v) throw new Error('unreadable version');
  return v;
}

const REPORT = path.join(DATA, 'update.log');
const CODE = path.join(DATA, 'update.code'); // written when the installer ends: 0 means it worked

function report() {
  // Windows PowerShell writes UTF-16.
  try { const b = fs.readFileSync(REPORT); return b.toString(b[0] === 0xff && b[1] === 0xfe ? 'utf16le' : 'utf8'); } catch { return ''; }
}

// What the installer prints, and the step of the update it stands for.
const STEPS = [['restart', /^Installed in /m], ['install', /^Setting up/m], ['download', /^Installing Open Pet Alert/m], ['engine', /^Downloading OpenCode/m]];
let started = false;
/** Where the update asked from the page stands, or null when there is none. */
export const step = () => (started ? STEPS.find(([, line]) => line.test(report()))?.[0] ?? 'prepare' : null);

/** How the last update from the page ended: null while running, else { ok, reason }. */
export function outcome() {
  let code;
  try { code = fs.readFileSync(CODE, 'latin1').replace(/[^0-9]/g, ''); } catch { return null; }
  if (!code) return null;
  const reason = report().split(/\r?\n/).map(l => l.trim()).filter(l => l.startsWith('Error: ')).at(-1)?.slice(7, 307) ?? '';
  return { ok: code === '0', reason };
}

/** Called when the page starts: remembers that a new version replaced an older one. */
export function noticeVersion() {
  const s = read('settings', {});
  if (s.version === VERSION) return;
  // Versions before 0.2.4 did not write their number, but they left settings behind.
  const from = valid(s.version), updated = from ? newer(VERSION, from) : !!read('config', null) || Object.keys(s).length > 0;
  write('settings', { ...s, version: VERSION, updated: updated ? { from } : undefined });
}

/** What the last update changed, until the user closes the message. */
export function news(lang) {
  const { updated } = read('settings', {});
  if (!updated) return null;
  const all = JSON.parse(fs.readFileSync(path.join(APP, 'changes.json'), 'utf8'));
  const seen = all.filter(c => (updated.from ? newer(c.version, updated.from) : c.version === VERSION));
  return { version: VERSION, changes: seen.flatMap(c => c[lang] ?? c.en) };
}
export const closeNews = () => write('settings', { ...read('settings', {}), updated: undefined });

const sh = s => `'${String(s).replaceAll("'", "'\\''")}'`;
const ps = s => `'${String(s).replaceAll("'", "''")}'`;

export const windowsSteps = ({ file, dir, report: log, code, launcher }) => `$c = 1
      & { try { & ${ps(file)}; $script:c = 0 } catch { "Error: $_" } }${log ? ` *> ${ps(log)}` : ''}
      Remove-Item -LiteralPath ${ps(dir)} -Recurse -Force -ErrorAction SilentlyContinue
      ${log ? `Set-Content -LiteralPath ${ps(code)} -Value $c -Encoding Ascii; & ${ps(launcher)} ui --no-browser` : ''}`;

// The installer runs from a temporary copy, on its own, because it replaces or deletes the app.
async function launch(script, action) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opa-setup-'));
  const file = path.join(dir, SCRIPT);
  fs.writeFileSync(file, script);
  const env = { ...process.env, OPA_HOME: ROOT, OPA_NO_OPEN: '1' };
  delete env.BUN_BE_BUN;
  delete env.OPA_ACTION;
  if (action === 'uninstall') env.OPA_ACTION = 'uninstall';
  const update = action === 'update';
  if (update) for (const f of [CODE, REPORT]) fs.rmSync(f, { force: true });
  const options = { cwd: os.tmpdir(), env, stdio: 'ignore', windowsHide: true };
  if (WINDOWS) {
    const [exe, args] = powershell(windowsSteps({ file, dir, report: update && REPORT, code: CODE, launcher: path.join(ROOT, 'open-pet-alert.cmd') }));
    // PowerShell needs a console and must outlive this program: a first one opens it, hidden.
    const list = ['--headless', exe, ...args].map(ps).join(',');
    const opener = powershell(`$ErrorActionPreference='Stop'; Start-Process "$env:SystemRoot\\System32\\conhost.exe" -WindowStyle Hidden -ArgumentList ${list}`);
    return new Promise((ok, no) => {
      const child = spawn(...opener, options);
      child.on('error', no);
      child.on('exit', code => (code === 0 ? ok() : no(new Error(`the installer did not start (${code})`))));
    });
  }
  const steps = [`sh ${sh(file)} ${update ? `install >${sh(REPORT)} 2>&1; echo $? >${sh(CODE)}` : 'uninstall'}`, `rm -rf ${sh(dir)}`,
    ...(update ? [`exec ${sh(path.join(ROOT, 'open-pet-alert'))} ui --no-browser`] : [])].join('; ');
  spawn('/bin/sh', ['-c', steps], { ...options, detached: true }).unref();
}

/** Installs the newest version, then opens the page server again. */
export async function update() {
  const script = await newest(SCRIPT);
  await launch(script, 'update');
  started = true;
}
export const remove = () => launch(fs.readFileSync(path.join(APP, SCRIPT), 'utf8'), 'uninstall');
