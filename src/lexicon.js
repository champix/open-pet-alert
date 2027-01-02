// The words that tell, in each language, a found animal from a lost one and a cat from a dog. Without accents; a final "s" does not count.
export const LEXICON = {
  en: { found: 'found stray sighted sighting impounded', lost: 'lost missing stolen', cat: 'cat kitten kittens feline tabby shorthair longhair dsh dlh dmh siamese ragdoll tortoiseshell calico', dog: 'dog puppy puppies pup canine labrador terrier shepherd retriever husky bulldog chihuahua poodle collie beagle rottweiler pitbull mastiff hound spaniel dachshund staffy staffordshire kelpie heeler' },
  fr: { found: 'trouve trouvee trouves trouvees recueilli recueillie errant errante divagation', lost: 'perdu perdue perdus perdues disparu disparue vole volee', cat: 'chat chatte chaton chatons felin', dog: 'chien chienne chiot chiots canin' },
  es: { found: 'encontrado encontrada hallado hallada avistado avistada visto vista recogido recogida', lost: 'perdido perdida desaparecido desaparecida extraviado extraviada robado robada busca buscado', cat: 'gato gata gatito gatita felino', dog: 'perro perra perrito perrita cachorro cachorra canino' },
  ca: { found: 'trobat trobada recollit recollida', lost: 'perdut perduda desaparegut desapareguda', cat: 'gat gata gatet gateta', dog: 'gos gossa gosset gosseta' },
  gl: { found: 'atopado atopada encontrado encontrada', lost: 'perdido perdida desaparecido desaparecida', cat: 'gato gata gatino gatina', dog: 'can cans cadela cadelo cadelino' },
  pt: { found: 'encontrado encontrada achado achada avistado avistada recolhido recolhida', lost: 'perdido perdida desaparecido desaparecida roubado roubada procura', cat: 'gato gata gatinho gatinha felino', dog: 'cao caes cadela cachorro cachorra cachorrinho cachorrinha canideo' },
  de: { found: 'gefunden gefundene gefundener gefundenes aufgefunden zugelaufen zugelaufene zugelaufener gesichtet fundtier fundtiere fundkatze fundkatzen fundhund fundhunde fundmeldung fund', lost: 'vermisst vermisste vermisster vermisstes entlaufen entlaufene entflogen gesucht verloren gestohlen', cat: 'katze katzen kater katzchen kitten fundkatze fundkatzen ekh', dog: 'hund hunde hundin rude welpe welpen fundhund fundhunde mischling' },
  it: { found: 'trovato trovata trovati trovate ritrovato ritrovata avvistato avvistata rinvenuto rinvenuta', lost: 'smarrito smarrita smarriti smarrite perso persa scomparso scomparsa rubato rubata cercasi', cat: 'gatto gatta gatti gatte gattino gattina gattini felino', dog: 'cane cani cagna cagnolino cagnolina cucciolo cucciola meticcio' },
  nl: { found: 'gevonden aangelopen gezien', lost: 'vermist vermiste verloren kwijt weggelopen gestolen', cat: 'kat katten poes kater kitten', dog: 'hond honden teef reu pup' },
  sv: { found: 'hittad hittade hittat upphittad upphittade tillvaratagen', lost: 'saknad saknade forsvunnen bortsprungen', cat: 'katt katter kattunge', dog: 'hund hundar valp' },
  da: { found: 'fundet fundne', lost: 'savnet savnede bortlobet forsvundet', cat: 'kat katte killing', dog: 'hund hunde hvalp' },
  no: { found: 'funnet funne', lost: 'savnet savnede bortkommet', cat: 'katt katter kattunge', dog: 'hund hunder valp' },
  fi: { found: 'loytynyt loydetty loytyneet', lost: 'kadonnut karannut kadonneet', cat: 'kissa kissat', dog: 'koira koirat' },
  pl: { found: 'znaleziono znaleziony znaleziona znalezione', lost: 'zaginal zaginela zaginiony zaginiona zaginione', cat: 'kot kotka koty kocur kociak', dog: 'pies psy suka suczka szczeniak' },
  cs: { found: 'nalezen nalezena nalezeno nalezeny nalezene', lost: 'ztracen ztracena ztraceno ztraceny ztratil ztratila', cat: 'kocka kocky kocour kote', dog: 'pes psi fena stene' },
  hu: { found: 'talalt megtalalt', lost: 'elveszett eltunt', cat: 'macska cica', dog: 'kutya' },
  ro: { found: 'gasit gasita gasite', lost: 'pierdut pierduta disparut', cat: 'pisica motan', dog: 'caine catel catelusa' },
  tr: { found: 'bulundu bulunan', lost: 'kayip', cat: 'kedi', dog: 'kopek' },
};
/** Words that name the animal in one language and hardly mean anything else in another: safe to read whatever the language. */
export const MARKS = {
  cat: 'cat kitten chat chatte chaton gato gata gatito gatita gatinho gatinha gat gatet katze kater katzchen gatto gatta gattino gattina kat poes'.split(' '),
  dog: 'dog puppy chien chienne chiot perro perra perrito perrita cadela cao caes cachorro cachorra gos gossa gosset hund hundin welpe cane cagnolino hond'.split(' '),
};
/** The words of these languages, together. */
export const lexicon = langs => Object.fromEntries(['found', 'lost', 'cat', 'dog'].map(k => [k, [...new Set([...new Set(langs)].flatMap(l => (LEXICON[l]?.[k] ?? '').split(' ')).filter(Boolean))]]));
