const TEXT = {
  fr: {
    match: (name, n) => n > 1 ? `${n} animaux ressemblent à ${name}` : `Un animal ressemble à ${name}`,
    unsorted: n => n > 1 ? `${n} nouvelles annonces` : 'Nouvelle annonce',
    unsortedText: () => "Pas encore comparé par l'IA. Ouvre Open Pet Alert pour regarder.",
    siteBroken: site => `${site} ne répond plus`,
    siteBrokenText: () => 'Regarde ce site toi-même en attendant une correction.',
    shortcut: () => 'Open Pet Alert - Retrouver mon animal',
  },
  en: {
    match: (name, n) => n > 1 ? `${n} pets look like ${name}` : `A pet looks like ${name}`,
    unsorted: n => n > 1 ? `${n} new listings` : 'New listing',
    unsortedText: () => 'Not compared by the AI yet. Open Open Pet Alert to have a look.',
    siteBroken: site => `${site} is not answering`,
    siteBrokenText: () => 'Please check that website yourself until this is fixed.',
    shortcut: () => 'Open Pet Alert - Find my pet',
  },
};

export const t = (lang, key, ...args) => (TEXT[lang] ?? TEXT.en)[key](...args);
