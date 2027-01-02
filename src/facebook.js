// Public Facebook pages, read without an account. Facebook then only shows the latest
// post, so pages are checked often, and only a few of them to stay light.
import { get } from './net.js';

export const MAX_PAGES = 4;
// Pet Alert has one page per French department. These do not follow the usual address.
const NO_PAGE = ['44', '971', '972', '973', '974', '976'];

export class LoginWall extends Error {}

/** Cleans the address of a public page, or returns null. Groups cannot be read without an account. */
export function pageUrl(value) {
  let u;
  try { u = new URL(/^https?:/i.test(value) ? value : `https://${value}`); } catch { return null; }
  if (!/(^|\.)(facebook|fb)\.com$/i.test(u.hostname)) return null;
  if (u.pathname === '/profile.php') {
    const id = u.searchParams.get('id');
    return /^\d{5,20}$/.test(id ?? '') ? `https://www.facebook.com/profile.php?id=${id}` : null;
  }
  const [first, second, third] = u.pathname.split('/').filter(Boolean);
  if (first === 'p' && /^[\p{L}\p{N}%.-]+$/u.test(second ?? '')) return `https://www.facebook.com/p/${second}/`;
  if (first === 'people' && /^\d{5,20}$/.test(third ?? '')) return `https://www.facebook.com/profile.php?id=${third}`;
  if (!/^[A-Za-z0-9.-]{3,80}$/.test(first ?? '') || /^(groups|watch|events|marketplace|share|sharer|login|photo|reel|hashtag|help|pages|story\.php|permalink\.php|photo\.php)$/i.test(first)) return null;
  return `https://www.facebook.com/${first}/`;
}

export const pagesFor = cfg => (cfg.facebook ? [...new Set([
  ...(cfg.pages ?? []),
  ...(cfg.departments ?? []).filter(d => !NO_PAGE.includes(d)).map(d => `https://www.facebook.com/Pet.Alert.Fr.${d}/`),
])].slice(0, MAX_PAGES) : []);

const words = s => new RegExp(`(?<!\\p{L})(${s})(?!\\p{L})`, 'u');
// French, English, German, Spanish, Italian, Portuguese, Dutch.
const PET = {
  cat: words('chat(te|on|onne)?s?|cats?|kittens?|katzen?|kater|kätzchen|gat[oai]s?|gatt[oaie]|gattin[oaie]|gatit[oa]s?|gatinh[oa]s?|kat|katten|poes|kitten'),
  dog: words('chien(ne)?s?|chiots?|dogs?|pupp(y|ies)|hunde?|hündin|welpen?|perr[oa]s?|perrit[oa]s?|cachorr[oa]s?|can[ei]|cagnolin[oaie]|cão|cães|cadela|honde?n?|pup'),
};
const FOUND = /trouv|aper[çc]u|errant|recueilli|(?<!\p{L})vue?(?!\p{L})|found|spotted|sighted|stray|gefunden|zugelaufen|fundtier|gesichtet|encontrad|hallad|avistad|callejer|trovat|avvistat|randagi|achado|gevonden|gezien|zwerf/u;
const LOST = /^[^\p{L}]*(perdue?|disparue?|vol[ée]e?|lost|missing|stolen|vermisst|entlaufen|gesucht|gestohlen|perdid[oa]|desaparecid[oa]|robad[oa]|se busca|smarrit[oa]|pers[oa]|scompars[oa]|rubat[oa]|roubad[oa]|vermist|verloren|gestolen)(?!\p{L})/u;

/** Does this post announce a found pet of the right kind? */
export function isFound(message, species) {
  // NFKC: titles are often in fake bold letters. Pet Alert's signature follows a "--" line.
  const s = message.normalize('NFKC').toLowerCase().split(/\n\s*--+\s*(?:\n|$)|pet alert, c.est/)[0];
  if (LOST.test(s) || !FOUND.test(s)) return false;
  const at = p => { const m = s.match(p); return m ? m.index : Infinity; };
  // "Found dog, gets on well with cats": the animal named first is the one found.
  return species === 'other' ? !PET.cat.test(s) && !PET.dog.test(s) : at(PET[species]) < at(PET[species === 'cat' ? 'dog' : 'cat']);
}

const string = (html, re) => {
  const m = html.match(re);
  try { return m ? JSON.parse(m[1]) : null; } catch { return null; }
};
const STR = '("(?:[^"\\\\]|\\\\.)*")';

/** The latest post of a page: { id, message, url, date, photo }. */
export function parsePage(html) {
  const message = string(html, new RegExp(`"message":\\{"__typename":"TextWithEntities","text":${STR}`));
  if (message == null) {
    if (/<title>[^<]*(Se connecter|Log in|Log into)/i.test(html)) throw new LoginWall('Facebook asks to log in');
    throw new Error('no readable post');
  }
  const time = Number(html.match(/"creation_time":(\d{9,11})/)?.[1]);
  return {
    message,
    id: html.match(/"post_id":"(\d+)"/)?.[1] ?? message.slice(0, 150),
    page: string(html, /"owning_profile":\{[^{}]*?"name":("(?:[^"\\]|\\.)*")/),
    url: string(html, new RegExp(`"permalink_url":${STR}`)),
    date: time ? new Date(time * 1000).toISOString().slice(0, 10) : null,
    photo: string(html, new RegExp(`"photo_image":\\{"uri":${STR}`)),
  };
}

export async function facebook(pages, cfg, download = get) {
  const out = [], errors = [];
  let read = 0;
  for (const page of pages) {
    let post;
    try { post = parsePage(await download(page, 'text', { lang: cfg.lang, tries: 1 })); } catch (e) {
      if (e instanceof LoginWall) { if (out.length) break; throw e; }
      errors.push(`${page}: ${e.message}`);
      continue;
    }
    read++;
    if (!isFound(post.message, cfg.species)) continue;
    const words = post.message.normalize('NFKC').replace(/\s+/g, ' ').trim();
    out.push({
      id: `facebook.com:${post.id}`, source: 'facebook.com', url: post.url?.startsWith('https://www.facebook.com/') ? post.url : page,
      title: words.length > 160 ? `${words.slice(0, 157)}…` : words, place: post.page ?? '', date: post.date, photo: post.photo,
    });
  }
  if (!read) throw new Error(errors.join('; ') || 'no readable page');
  return { listings: out, errors };
}
