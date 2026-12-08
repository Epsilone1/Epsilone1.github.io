// Santa Secret — page des participants.
import { createApp } from './app.js?v=20261208-1840';
import { mountGuest } from './guest.js?v=20261208-1840';
import { mountChat } from './chat.js?v=20261208-1840';

const root = document.getElementById('guest-root');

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
    const app = await createApp();
    if (app.supported) {
      const chat = mountChat(app, document.getElementById('chat-root'));
      mountGuest(app, root, { chat });
      settle(null);
    } else {
      settle(app.reason === 'load' ? 'load-error' : 'unsupported');
    }
  } catch (error) {
    console.error(error);
    settle('unsupported');
  }
})();
