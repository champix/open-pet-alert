// How much two photos look alike, worked out on this computer: no AI service, no account, and no photo leaves.
// It only sorts: the animals that look most like the lost pet come first. On its own it proves nothing.
// Model: DINOv2 small (Meta, Apache 2.0), run by ONNX Runtime Web (Microsoft, MIT). Both are downloaded once, 39 MB, and their checksums are verified.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { FOUND_PHOTOS, PET_PHOTOS, ROOT } from './paths.js';
import { petPhotos } from './photos.js';
import { log, read, write } from './store.js';

const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist';
const FILES = {
  'ort.mjs': [`${ORT}/ort.wasm.bundle.min.mjs`, '51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd'],
  'ort.wasm': [`${ORT}/ort-wasm-simd-threaded.wasm`, '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d'],
  'model.onnx': ['https://huggingface.co/Xenova/dinov2-small/resolve/c2bb04a51fab207c420665f1946016107bffc701/onnx/model_quantized.onnx', '3afdc8bc63b50558d6e5770f5b799bb82455c2311183a2de43803f343a29d917'],
};
const DIR = path.join(ROOT, 'alike'), SIDE = 224, SIZE = 384;
/** Measured on 190 found cats: one in ten, then one in a hundred, look this much like a given cat without being it. */
export const CLOSE = 0.42, VERY_CLOSE = 0.57;

const sum = bytes => createHash('sha256').update(bytes).digest('hex');
async function files() {
  fs.mkdirSync(DIR, { recursive: true });
  const all = {};
  await Promise.all(Object.entries(FILES).map(async ([name, [url, sha]]) => {
    const file = path.join(DIR, name);
    try { const b = fs.readFileSync(file); if (sum(b) === sha) { all[name] = b; return; } } catch { /* not here yet */ }
    const r = await fetch(url, { signal: AbortSignal.timeout(300_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const b = Buffer.from(await r.arrayBuffer());
    if (sum(b) !== sha) throw new Error(`${name} is damaged`);
    fs.writeFileSync(`${file}.new`, b); fs.renameSync(`${file}.new`, file); all[name] = b;
  }));
  return all;
}

/** The colours of a PNG, three numbers per point. */
export function points(png) {
  let w, h, kind; const parts = [];
  for (let p = 8; p < png.length;) {
    const n = png.readUInt32BE(p), type = png.toString('latin1', p + 4, p + 8), d = png.subarray(p + 8, p + 8 + n);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); kind = d[9]; if (d[8] !== 8 || d[12]) throw new Error('PNG not supported'); }
    if (type === 'IDAT') parts.push(d);
    p += 12 + n;
  }
  const c = { 0: 1, 2: 3, 4: 2, 6: 4 }[kind]; if (!c) throw new Error('PNG not supported');
  const raw = inflateSync(Buffer.concat(parts)), line = w * c, out = new Uint8Array(w * h * 3); let above = new Uint8Array(line), at = 0;
  for (let y = 0; y < h; y++) {
    const how = raw[at++], row = new Uint8Array(line);
    for (let i = 0; i < line; i++) {
      const left = i >= c ? row[i - c] : 0, up = above[i], corner = i >= c ? above[i - c] : 0, e = left + up - corner;
      const a = Math.abs(e - left), b = Math.abs(e - up), d = Math.abs(e - corner);
      row[i] = raw[at++] + [0, left, up, (left + up) >> 1, a <= b && a <= d ? left : b <= d ? up : corner][how];
    }
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) out[(y * w + x) * 3 + k] = row[x * c + (c < 3 ? 0 : k)];
    above = row;
  }
  return out;
}

/** Loads everything: gives a function from the bytes of a photo to its description, 384 numbers. */
async function engine() {
  if (typeof Bun === 'undefined' || typeof Bun.Image !== 'function') throw new Error('this OpenCode cannot open photos');
  const got = await files(), ort = await import(path.join(DIR, 'ort.mjs'));
  Object.assign(ort.env.wasm, { numThreads: 1, wasmBinary: got['ort.wasm'] });
  const session = await ort.InferenceSession.create(got['model.onnx']), MEAN = [0.485, 0.456, 0.406], SPREAD = [0.229, 0.224, 0.225], n = SIDE * SIDE;
  return async bytes => {
    const rgb = points(Buffer.from(await new Bun.Image(bytes).resize(SIDE, SIDE, { fit: 'fill' }).png().bytes())), input = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) input[k * n + i] = (rgb[i * 3 + k] / 255 - MEAN[k]) / SPREAD[k];
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]) });
    return out[session.outputNames[0]].data.slice(0, SIZE);
  };
}

const pack = v => { const n = Math.hypot(...v); return Buffer.from(Int8Array.from(v, x => Math.max(-127, Math.min(127, Math.round(x / n * 400)))).buffer).toString('base64'); };
const unpack = s => { const b = Buffer.from(s, 'base64'); return new Int8Array(b.buffer, b.byteOffset, b.length); };
export const alike = (a, b) => { let ab = 0, aa = 0, bb = 0; for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; } return ab / Math.sqrt(aa * bb || 1); };

/**
 * Gives a likeness to every listing with a photo, while websites are still being read: stop() tells when no more will come.
 * Returns { off }: off() is true when it cannot work here, so that nobody waits for it.
 */
export function likeness(listings, { save, stop, outdated = () => false, load = engine, wait = 300 }) {
  let off = !!(process.env.OPA_OFFLINE_MODELS || process.env.OPA_NO_ALIKE) && load === engine;
  const done = (async () => {
    if (off) return;
    const known = read('alike', {}), mine = petPhotos(), key = mine.join();
    const todo = () => Object.values(listings).filter(l => l.file && !l.same && l.alikeTo !== key);
    let describe;
    const of = async (dir, file) => {
      if (known[file] === undefined) {
        describe ??= await load();
        try { known[file] = pack(await describe(fs.readFileSync(path.join(dir, file)))); } catch (e) { log(`${file}: cannot be compared here (${e.message})`); known[file] = ''; }
      }
      return known[file] && unpack(known[file]);
    };
    try {
      if (!mine.length) { off = true; return; }
      let count = 0, pets;
      while (!outdated()) {
        const l = todo()[0];
        if (!l) { if (stop()) break; await new Promise(ok => setTimeout(ok, wait)); continue; }
        if (!pets) { pets = []; for (const f of mine) { const v = await of(PET_PHOTOS, f); if (v) pets.push(v); } }
        const v = await of(FOUND_PHOTOS, l.file);
        l.alike = v && pets.length ? Math.round(pets.reduce((n, p) => n + alike(p, v), 0) / pets.length * 1000) / 1000 : null; l.alikeTo = key;
        if (++count % 5 === 0) save();
        await new Promise(ok => setTimeout(ok, 0));
      }
      if (count) {
        log(`${count} photo(s) compared on this computer`);
        const used = new Set([...mine, ...Object.values(listings).map(l => l.file)]);
        write('alike', Object.fromEntries(Object.entries(known).filter(([f]) => used.has(f)))); save();
      }
    } catch (e) { log(`photos cannot be compared on this computer: ${e.message}`); } finally { off = true; }
  })();
  return { done, off: () => off, ready: l => off || !l.file || l.alike !== undefined };
}
