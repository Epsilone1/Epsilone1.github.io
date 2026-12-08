// Santa Secret — page de l'organisateur : protégée par un mot de passe ; il joue comme tout le
// monde (en haut), discute dans le chat, et pilote le tirage (en dessous).
import { createApp } from './app.js?v=20261208-1509';
import { mountGuest } from './guest.js?v=20261208-1509';
import { mountHost } from './host.js?v=20261208-1509';
import { mountChat } from './chat.js?v=20261208-1509';
import { resolveConfig } from './config.js?v=20261208-1509';
import { createStore, isSupported } from './core.js?v=20261208-1509';
import { mountDecor } from './fx.js?v=20261208-1509';
import {
  ADMIN_LOCK, isLock, isAdminKey, unlockAdmin, rememberedAdminKey, rememberAdminKey, forgetAdminKey,
} from './auth.js?v=20261208-1509';

const CARDS = ['loading', 'load-error', 'unsupported', 'gate'];

/** Affiche une des cartes de la page (ou aucune) et signale que le site a démarré. */
function settle(card) {
  window.__ssBooted = true;
  for (const id of CARDS) {
    const node = document.getElementById(id);
    if (node) node.hidden = id !== card;
  }
}

function localStore() {
  try {
    return createStore(window.localStorage);
  } catch {
    return createStore(null);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Demande le mot de passe ; se résout quand il est bon. */
function askPassword(store, lock) {
  return new Promise((resolve) => {
    const form = document.getElementById('gate-form');
    const input = document.getElementById('gate-input');
    const button = document.getElementById('gate-btn');
    const error = document.getElementById('gate-error');
    let busy = false;
    settle('gate');
    try {
      input.focus();
    } catch { /* rien */ }
    input.addEventListener('input', () => {
      error.hidden = true;
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      if (!input.value.trim()) {
        error.textContent = 'Entre le mot de passe 🙂';
        error.hidden = false;
        input.focus();
        return;
      }
      busy = true;
      button.disabled = true;
      button.textContent = 'Vérification…';
      let key = null;
      try {
        key = await unlockAdmin(input.value, lock);
      } catch (err) {
        console.error(err);
      }
      if (key) {
        rememberAdminKey(store, key);
        input.value = '';
        resolve();
        return;
      }
      await sleep(500);
      busy = false;
      button.disabled = false;
      button.textContent = 'Entrer dans l\'atelier 🔑';
      error.textContent = 'Mot de passe incorrect. Essaie encore 🎅';
      error.hidden = false;
      input.select();
      const card = document.getElementById('gate');
      card.classList.remove('shake');
      void card.offsetWidth;
      card.classList.add('shake');
    });
  });
}

(async () => {
  try {
    mountDecor();
    if (!isSupported()) {
      settle('unsupported');
      return;
    }
    const cfg = resolveConfig();
    const store = localStore();
    // En local (tests automatiques uniquement), un autre verrou peut être fourni par la page de test.
    const lock = cfg.local && isLock(window.__ssTestLock) ? window.__ssTestLock : ADMIN_LOCK;
    const remembered = rememberedAdminKey(store);
    if (!(remembered && (await isAdminKey(remembered, lock)))) {
      if (remembered) forgetAdminKey(store);
      await askPassword(store, lock);
    }
    settle('loading');

    const app = await createApp({ loopback: true });
    if (app.supported) {
      const chat = mountChat(app, document.getElementById('chat-root'));
      mountGuest(app, document.getElementById('guest-root'), { embedded: true, chat });
      mountHost(app, document.getElementById('host-root'), { chat });
      document.getElementById('host-heading').hidden = false;
      const lockLine = document.getElementById('lock-line');
      lockLine.hidden = false;
      document.getElementById('lock-btn').addEventListener('click', () => {
        forgetAdminKey(store);
        window.location.reload();
      });
      settle(null);
    } else {
      settle(app.reason === 'load' ? 'load-error' : 'unsupported');
    }
  } catch (error) {
    console.error(error);
    settle('unsupported');
  }
})();
