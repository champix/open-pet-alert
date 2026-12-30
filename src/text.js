import { read } from './store.js';

const TEXT = {
  fr: {
    match: (name, n) => n > 1 ? `${n} animaux ressemblent à ${name}` : `Un animal ressemble à ${name}`,
    unsorted: n => n > 1 ? `${n} nouvelles annonces` : 'Nouvelle annonce',
    unsortedText: () => "Pas encore comparé par l'IA. Ouvre Open Pet Alert pour regarder.",
    siteBroken: site => `${site} ne répond plus`,
    siteBrokenText: () => 'Regarde ce site toi-même en attendant une correction.',
    found: species => ({ cat: 'Chat trouvé ou aperçu', dog: 'Chien trouvé ou aperçu' }[species] ?? 'Animal trouvé ou aperçu'),
    shortcut: () => 'Open Pet Alert - Retrouver mon animal',
  },
  en: {
    match: (name, n) => n > 1 ? `${n} pets look like ${name}` : `A pet looks like ${name}`,
    unsorted: n => n > 1 ? `${n} new listings` : 'New listing',
    unsortedText: () => 'Not compared by the AI yet. Open Open Pet Alert to have a look.',
    siteBroken: site => `${site} is not answering`,
    siteBrokenText: () => 'Please check that website yourself until this is fixed.',
    found: species => ({ cat: 'Cat found or seen', dog: 'Dog found or seen' }[species] ?? 'Pet found or seen'),
    shortcut: () => 'Open Pet Alert - Find my pet',
  },
};

export const t = (lang, key, ...args) => (TEXT[lang] ?? TEXT.en)[key](...args);

// English unless the user picked another language in the settings.
export const LANGUAGES = Object.keys(TEXT);
export const language = () => { const l = read('settings', {}).lang; return LANGUAGES.includes(l) ? l : 'en'; };
