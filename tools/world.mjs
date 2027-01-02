// Makes towns/world-near.txt and towns/world-names-LETTER.txt from towns/CC.txt: in which countries to look for a spot or a name.
// Usage, after towns.py: BUN_BE_BUN=1 opencode tools/world.mjs
import fs from 'node:fs';
import path from 'node:path';
import { namesFile, plain } from '../src/places.js';

const dir = path.join(import.meta.dirname, '..', 'towns'), near = new Map(), names = new Map();
for (const file of fs.readdirSync(dir).filter(f => /^[A-Z]{2}\.txt$/.test(f)).sort()) {
  const country = file.slice(0, 2); let place = 0;
  for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split('\n')) {
    const f = line.split('\t');
    if (line[0] === '=' || f.length < 4) continue;
    place++; // the largest town comes first
    const cell = `${Math.floor(+f[1])},${Math.floor(+f[2])}`;
    near.set(cell, (near.get(cell) ?? new Set()).add(country));
    for (const n of new Set([f[0], ...(f[4]?.split('|') ?? [])].map(plain))) {
      if (n.length < 2) continue;
      if (!names.has(n)) names.set(n, new Map());
      if (!names.get(n).has(country)) names.get(n).set(country, place);
    }
  }
}
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
fs.writeFileSync(path.join(dir, 'world-near.txt'), [...near].map(([c, l]) => `${c}\t${[...l].join(' ')}`).sort(order).join('\n') + '\n');
const files = new Map();
for (const [n, l] of [...names].sort((a, b) => order(a[0], b[0]))) {
  const file = namesFile(n), line = `${n}\t${[...l].sort((a, b) => a[1] - b[1]).slice(0, 12).map(([c, p]) => c + p).join(' ')}\n`;
  files.set(file, (files.get(file) ?? '') + line);
}
for (const [file, text] of files) fs.writeFileSync(path.join(dir, file), text);
console.log(near.size, 'squares,', names.size, 'names');
