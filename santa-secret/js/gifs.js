// Santa Secret — les GIF du chat.
//
// Pour l'instant :
//  - une petite collection de GIF de Noël fabriqués pour ce site (dossier gifs/, recette dans
//    tools/gifs/) : on les envoie sous la forme « p:<nom> » ;
//  - ou un lien Giphy / Tenor collé par un participant (voir gifFromInput dans core.js).
// Plus tard : une vraie recherche (Giphy, Tenor…). Il faudra une clé d'API à demander à ces
// services : searchGifs() est l'endroit où la brancher.

/** Collection du site : identifiant (= nom du fichier dans gifs/) et description pour les lecteurs d'écran. */
export const GIF_PACK = [
  { id: 'ho-ho-ho', alt: 'Père Noël qui rit aux éclats : « Ho ho ho ! »' },
  { id: 'joyeux-noel', alt: 'Neige qui tombe sur un village la nuit : « Joyeux Noël ! »' },
  { id: 'cadeau', alt: 'Cadeau qui gigote puis saute en faisant des étincelles : « Un cadeau ?! »' },
  { id: 'sapin', alt: 'Sapin de Noël aux guirlandes qui scintillent : « Vive le vent ! »' },
  { id: 'chut', alt: 'Émoji qui fait chut avec le doigt : « Chut… c’est secret ! »' },
  { id: 'bonhomme', alt: 'Bonhomme de neige qui grelotte sous la neige : « Brrr ! »' },
  { id: 'traineau', alt: 'Renne et traîneau du Père Noël qui passent devant la lune : « En route ! »' },
  { id: 'hate', alt: 'Émoji aux yeux étoilés qui trépigne sous les confettis : « J’ai hâte ! »' },
];

const PACK_SIZE = { w: 240, h: 180 };

/**
 * Comment afficher une référence de GIF (déjà validée par cleanGif) : { src, alt, w, h }.
 * Renvoie null pour un GIF de collection inconnu (envoyé par une version plus récente du site).
 */
export function gifInfo(ref) {
  if (typeof ref !== 'string') return null;
  if (ref.startsWith('p:')) {
    const item = GIF_PACK.find((g) => g.id === ref.slice(2));
    if (!item) return null;
    const url = new URL(`../gifs/${item.id}.gif`, import.meta.url);
    url.search = new URL(import.meta.url).search; // même version que le site (cache des navigateurs)
    return { src: url.href, alt: item.alt, ...PACK_SIZE, pack: true };
  }
  return { src: ref, alt: 'GIF', w: 0, h: 0, pack: false };
}

/**
 * Recherche de GIF : pas encore disponible (il faudra une clé d'API Giphy ou Tenor).
 * Doit renvoyer une liste de { ref, preview, alt }, où ref passe cleanGif().
 */
export async function searchGifs() {
  return [];
}
