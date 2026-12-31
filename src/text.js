import { read } from './store.js';

const TEXT = {
  fr: {
    match: (name, n) => n > 1 ? `${n} animaux ressemblent à ${name}` : `Un animal ressemble à ${name}`,
    unsorted: n => n > 1 ? `${n} nouvelles annonces` : 'Nouvelle annonce',
    closest: what => `Le plus ressemblant : ${what}`,
    unsortedText: () => "Pas encore comparé par l'IA. Ouvre Open Pet Alert pour regarder.",
    siteBroken: site => `${site} ne répond plus`,
    siteBrokenText: () => 'Regarde ce site toi-même en attendant une correction.',
    found: species => ({ cat: 'Chat trouvé ou aperçu', dog: 'Chien trouvé ou aperçu' }[species] ?? 'Animal trouvé ou aperçu'),
    shortcut: () => 'Open Pet Alert - Retrouver mon animal',
  },
  en: {
    match: (name, n) => n > 1 ? `${n} pets look like ${name}` : `A pet looks like ${name}`,
    unsorted: n => n > 1 ? `${n} new listings` : 'New listing',
    closest: what => `The most alike: ${what}`,
    unsortedText: () => 'Not compared by the AI yet. Open Open Pet Alert to have a look.',
    siteBroken: site => `${site} is not answering`,
    siteBrokenText: () => 'Please check that website yourself until this is fixed.',
    found: species => ({ cat: 'Cat found or seen', dog: 'Dog found or seen' }[species] ?? 'Pet found or seen'),
    shortcut: () => 'Open Pet Alert - Find my pet',
  },
};

export const t = (lang, key, ...args) => (TEXT[lang] ?? TEXT.en)[key](...args);

export const LANGUAGES = Object.keys(TEXT);
const known = l => (LANGUAGES.includes(l) ? l : null);
/** The language picked in the settings, else the browser's when we have it, else English. */
export const language = () => { const s = read('settings', {}); return known(s.lang) ?? known(s.browserLang) ?? 'en'; };
/** First supported language of an Accept-Language header, in the user's order. */
export const fromBrowser = header => (header ?? '').split(',').map(l => l.trim().slice(0, 2).toLowerCase()).find(known) ?? 'en';
