import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { PET_PHOTOS } from './paths.js';
import { read, write } from './store.js';

export const MAX_PHOTOS = 12;
/** The AI only looks at the first ones: more photos would slow it down without helping much. */
export const COMPARED = 3;

/** Photos of the lost pet, in the order chosen by the user, then by age. */
export function petPhotos() {
  const files = fs.readdirSync(PET_PHOTOS).filter(f => f.endsWith('.jpg')).sort();
  const order = read('photo-order', []).filter(f => files.includes(f));
  return [...order, ...files.filter(f => !order.includes(f))];
}

export function addPhoto(bytes) {
  const order = petPhotos();
  const name = `${Date.now()}-${randomBytes(4).toString('hex')}.jpg`;
  fs.writeFileSync(path.join(PET_PHOTOS, name), bytes, { mode: 0o600 });
  write('photo-order', [...order, name]);
}

export function removePhoto(name) { fs.rmSync(path.join(PET_PHOTOS, name), { force: true }); }

/** Puts a photo first, so that it is one of those compared. */
export function preferPhoto(name) {
  const all = petPhotos();
  if (all.includes(name)) write('photo-order', [name, ...all.filter(f => f !== name)]);
}
