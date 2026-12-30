import fs from 'node:fs';
import path from 'node:path';
import { DATA, LOG } from './paths.js';

export function read(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, `${name}.json`), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw e;
  }
}

export function write(name, value) {
  const file = path.join(DATA, `${name}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function log(message) {
  const line = `${new Date().toISOString()} ${message}`;
  console.log(line);
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1_000_000) fs.renameSync(LOG, `${LOG}.old`);
    fs.appendFileSync(LOG, `${line}\n`);
  } catch { /* logging must never stop a check */ }
}

/** The last lines of the log, newest first. */
export function tail(count) {
  try { return fs.readFileSync(LOG, 'utf8').trimEnd().split('\n').slice(-count).reverse(); } catch { return []; }
}

const LOCK = path.join(DATA, 'check.lock');
const alive = pid => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

export function checkRunning() {
  try {
    const age = Date.now() - fs.statSync(LOCK).mtimeMs;
    return age < 45 * 60_000 && alive(Number(fs.readFileSync(LOCK, 'utf8')));
  } catch { return false; }
}

/** Runs fn unless another check is already running. */
export async function withLock(fn) {
  if (checkRunning()) return false;
  fs.rmSync(LOCK, { force: true });
  try {
    fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' });
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
  try { await fn(); } finally { fs.rmSync(LOCK, { force: true }); }
  return true;
}
