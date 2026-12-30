import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

function defaultRoot() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'open-pet-alert');
  }
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'open-pet-alert');
  return path.join(process.env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'open-pet-alert');
}

export const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Once installed, the code sits in <root>/app, so a custom location is remembered.
export const ROOT = process.env.OPA_HOME || (path.basename(APP) === 'app' ? path.dirname(APP) : defaultRoot());
export const ICONS = path.join(APP, 'icons');
export const DATA = path.join(ROOT, 'data');
export const PET_PHOTOS = path.join(DATA, 'pet');
export const FOUND_PHOTOS = path.join(DATA, 'found');
export const AI_HOME = path.join(ROOT, 'opencode');
export const LOG = path.join(DATA, 'app.log');

for (const dir of [DATA, PET_PHOTOS, FOUND_PHOTOS]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
