// Santa Secret — réglages.
import { sanitizeRoom, DEFAULT_ROOM } from './core.js?v=20261210-1133';

/** Version du site (mise à jour par tools/version.mjs) : elle figure dans l'adresse de chaque fichier. */
export const VERSION = '20261210-1133';

/** Espace de noms : change-le si tu réutilises ce site ailleurs, pour ne pas partager les salons. */
export const NAMESPACE = 'epsilone1.github.io/santa-secret';

/**
 * Relais MQTT publics et gratuits (sans compte). On les utilise tous en même temps :
 * il suffit qu'un seul fonctionne pour tout le monde. Tout ce qui y circule est chiffré.
 *  - Les deux premiers écoutent sur des ports inhabituels (8084, 8081), parfois bloqués par
 *    les Wi-Fi d'entreprise, d'école ou d'hôtel.
 *  - Les deux derniers écoutent sur le port 443 (celui du web), qui passe partout ; ils
 *    demandent un identifiant public, le même pour tout le monde.
 * Ce sont des services de test, sans garantie : pour un tirage important, fais un essai avant.
 */
export const BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
  { url: 'wss://demo.tbmq.io:443/mqtt', username: 'demo', password: '' },
  { url: 'wss://public.cloud.shiftr.io', username: 'public', password: 'public' },
];

/** Durées en millisecondes. */
export const TIMING = {
  heartbeat: 5000, // l'organisateur republie l'état
  presence: 20000, // un participant inscrit se signale
  pendingRetry: 4000, // un participant pas encore inscrit insiste
  hostSilence: 16000, // au-delà, on affiche « organisateur absent »
  playerSilence: 50000, // au-delà, un participant est affiché « hors ligne »
  lookSilence: 70000, // au-delà, un visiteur sans prénom n'est plus compté (onglet en arrière-plan : ~1 signal/min)
  resultRetry: 3000, // tirage lancé mais résultat pas encore reçu : on le redemande
  settle: 1500, // délai de réflexion avant d'abandonner une inscription
  netTrouble: 9000, // au-delà sans aucun relais, on suggère de changer de réseau
  probe: 2500, // écoute avant de devenir organisateur
  probeSlow: 4500, // première fois sur cet appareil : on laisse leur chance aux relais lents
  countdownStep: 900,
  reel: 4300,
  reveal: 600,
};

function isLocalhost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}

/**
 * Lit l'URL de la page.
 *   ?salon=amis        -> un tirage séparé (par défaut : « noel »)
 * En local uniquement (tests) :
 *   ?relais=ws://localhost:9101,ws://localhost:9102   -> relais de test
 *   ?rapide=1                                          -> animations et délais raccourcis
 */
export function resolveConfig(location = globalThis.location) {
  const params = new URLSearchParams(location.search);
  const room = sanitizeRoom(params.get('salon') ?? DEFAULT_ROOM);
  let brokers = BROKERS;
  const timing = { ...TIMING };
  const local = isLocalhost(location.hostname);
  if (local) {
    const custom = (params.get('relais') || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^wss?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/.test(s));
    if (custom.length) brokers = custom;
    if (params.get('rapide')) {
      Object.assign(timing, {
        heartbeat: 1000,
        presence: 2000,
        pendingRetry: 700,
        hostSilence: 3500,
        playerSilence: 5000,
        lookSilence: 5000,
        resultRetry: 700,
        settle: 300,
        netTrouble: 2500,
        probe: 900,
        probeSlow: 1500,
        countdownStep: 120,
        reel: 500,
        reveal: 80,
      });
    }
  }
  return { namespace: NAMESPACE, room, brokers, timing, local, isDefaultRoom: room === DEFAULT_ROOM };
}

/** Lien à partager pour ce salon (page participant). */
export function inviteUrl(location = globalThis.location, { fromAdmin = false } = {}) {
  const url = new URL(fromAdmin ? '../' : './', location.href);
  url.hash = '';
  const params = new URLSearchParams(location.search);
  const keep = new URLSearchParams();
  for (const key of ['salon', 'relais', 'rapide']) {
    if (params.has(key)) keep.set(key, params.get(key));
  }
  url.search = keep.toString();
  return url.toString();
}
