// Santa Secret — démarrage commun aux deux pages : réglages, salon, transport, aiguillage des messages.
import { PROTOCOL, isSupported, deriveRoom, seal, unseal, createStore } from './core.js?v=20261208-1509';
import { resolveConfig } from './config.js?v=20261208-1509';
import { createNet } from './net.js?v=20261208-1509';
import { mountDecor } from './fx.js?v=20261208-1509';

const MAX_PENDING = 400; // messages en attente de traitement

/**
 * @param {object} [options]
 * @param {boolean} [options.loopback] page organisateur : les deux rôles de la page se parlent en direct
 * @returns {Promise<object>} contexte partagé par les rôles (participant, organisateur)
 */
export async function createApp({ loopback = false } = {}) {
  mountDecor();
  const cfg = resolveConfig();

  let storage = null;
  try {
    storage = window.localStorage;
  } catch { /* stockage interdit : on continuera en mémoire */ }
  const store = createStore(storage);

  if (!isSupported()) return { cfg, store, supported: false, reason: 'browser' };
  // la bibliothèque de connexion n'est pas arrivée : c'est le réseau, pas le navigateur
  if (!globalThis.mqtt) return { cfg, store, supported: false, reason: 'load' };

  let room;
  try {
    room = await deriveRoom(cfg.namespace, cfg.room);
  } catch (error) {
    console.error(error);
    return { cfg, store, supported: false, reason: 'browser' };
  }

  const roles = [];
  const prefix = `${room.topicBase}/`;
  let chain = Promise.resolve();
  let pending = 0;

  const net = createNet({
    brokers: cfg.brokers,
    loopback,
    onMessage(topic, payload, meta) {
      if (!topic.startsWith(prefix)) return;
      const path = topic.slice(prefix.length).split('/');
      // File d'attente : les messages sont déchiffrés puis traités un par un, dans l'ordre d'arrivée.
      // Si elle déborde (avalanche de messages), on laisse tomber : l'état est republié régulièrement.
      if (pending >= MAX_PENDING) return;
      pending++;
      chain = chain
        .then(async () => {
          pending--;
          const msg = payload ? await unseal(room.key, payload, topic) : null;
          if (payload && !msg) return; // illisible : ce n'est pas pour nous
          for (const role of roles) {
            try {
              await role.onMessage(path, msg, meta);
            } catch (error) {
              console.error(error);
            }
          }
        })
        .catch((error) => console.error(error));
    },
    onStatus(status) {
      for (const role of roles) {
        if (role.onStatus) role.onStatus(status);
      }
    },
    onUp(index) {
      for (const role of roles) {
        if (role.onUp) role.onUp(index);
      }
    },
  });

  /** Publie un objet chiffré (ou efface un message conservé si `object` est null). */
  async function send(path, object, options) {
    try {
      const topic = prefix + path;
      const payload = object === null ? '' : await seal(room.key, { v: PROTOCOL, ...object }, topic);
      return net.publish(topic, payload, options);
    } catch (error) {
      console.error(error);
      return 0;
    }
  }

  return {
    supported: true,
    cfg,
    store,
    room,
    net,
    send,
    topic: (path) => prefix + path,
    addRole(role) {
      roles.push(role);
      if (role.onStatus) role.onStatus({ up: net.up, total: net.total });
      return role;
    },
  };
}
