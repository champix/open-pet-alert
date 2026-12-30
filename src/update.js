import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { APP, DATA, ROOT } from './paths.js';
import { get } from './net.js';
import { powershell } from './notify.js';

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

const sh = s => `'${String(s).replaceAll("'", "'\\''")}'`;
const ps = s => `'${String(s).replaceAll("'", "''")}'`;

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
  const report = path.join(DATA, 'update.log');
  const options = { cwd: os.tmpdir(), env, stdio: 'ignore', windowsHide: true };
  if (WINDOWS) {
    const [exe, args] = powershell(`& { try { & ${ps(file)} } catch { "Error: $_" } }${update ? ` *> ${ps(report)}` : ''}
      Remove-Item -LiteralPath ${ps(dir)} -Recurse -Force -ErrorAction SilentlyContinue
      ${update ? `& ${ps(path.join(ROOT, 'open-pet-alert.cmd'))} ui --no-browser` : ''}`);
    // PowerShell needs a console and must outlive this program: a first one opens it, hidden.
    const list = ['--headless', exe, ...args].map(ps).join(',');
    const opener = powershell(`$ErrorActionPreference='Stop'; Start-Process "$env:SystemRoot\\System32\\conhost.exe" -WindowStyle Hidden -ArgumentList ${list}`);
    return new Promise((ok, no) => {
      const child = spawn(...opener, options);
      child.on('error', no);
      child.on('exit', code => (code === 0 ? ok() : no(new Error(`the installer did not start (${code})`))));
    });
  }
  const steps = [`sh ${sh(file)} ${update ? `install >${sh(report)} 2>&1` : 'uninstall'}`, `rm -rf ${sh(dir)}`,
    ...(update ? [`exec ${sh(path.join(ROOT, 'open-pet-alert'))} ui --no-browser`] : [])].join('; ');
  spawn('/bin/sh', ['-c', steps], { ...options, detached: true }).unref();
}

/** Installs the newest version, then opens the page server again. */
export const update = async () => launch(await newest(SCRIPT), 'update');
export const remove = () => launch(fs.readFileSync(path.join(APP, SCRIPT), 'utf8'), 'uninstall');
