// Santa Secret — page de l'organisateur : il joue comme tout le monde (en haut)
// et pilote le tirage (en dessous).
import { createApp } from './app.js';
import { mountGuest } from './guest.js';
import { mountHost } from './host.js';

const guestRoot = document.getElementById('guest-root');
const hostRoot = document.getElementById('host-root');

/** Affiche une des cartes de secours de la page (ou aucune) et signale que le site a démarré. */
function settle(card) {
  window.__ssBooted = true;
  for (const id of ['loading', 'load-error', 'unsupported']) {
    const node = document.getElementById(id);
    if (node) node.hidden = id !== card;
  }
}

(async () => {
  try {
    const app = await createApp({ loopback: true });
    if (app.supported) {
      mountGuest(app, guestRoot, { embedded: true });
      mountHost(app, hostRoot);
      document.getElementById('host-heading').hidden = false;
      settle(null);
    } else {
      settle(app.reason === 'load' ? 'load-error' : 'unsupported');
    }
  } catch (error) {
    console.error(error);
    settle('unsupported');
  }
})();
