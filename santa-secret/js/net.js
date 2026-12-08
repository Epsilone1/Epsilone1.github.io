// Santa Secret — transport temps réel.
// GitHub Pages ne sait servir que des fichiers : pour que les navigateurs se parlent, on passe par
// des relais MQTT publics et gratuits (WebSocket sécurisé). On se connecte à TOUS les relais à la
// fois, on publie sur tous, et on écarte les doublons à la réception : tant qu'un seul relais
// fonctionne pour tout le monde, le tirage fonctionne.

const SEEN_LIMIT = 800;
const MAX_PAYLOAD_BYTES = 24000; // nos messages sont petits : au-delà, ce n'est pas à nous
// Sur téléphone, une page mise en arrière-plan revient souvent avec des connexions mortes qui
// n'en savent rien : on repart à neuf dès quelques secondes d'absence. Sur ordinateur, les
// connexions survivent aux changements d'onglet : on est plus patient.
const RECYCLE_AFTER_HIDDEN_MOBILE_MS = 3000;
const RECYCLE_AFTER_HIDDEN_MS = 30000;
const FROZEN_GAP_MS = 6000;
const BACKOFF_MS = [1200, 2500, 5000, 10000, 20000, 40000];
const STABLE_AFTER_MS = 8000;

/** Empreinte rapide (53 bits) pour repérer un message déjà reçu par un autre relais. */
function fingerprint(text) {
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

function randomClientId() {
  const bytes = new Uint8Array(10);
  globalThis.crypto.getRandomValues(bytes);
  return `ss${Array.from(bytes, (b) => (b % 36).toString(36)).join('')}`;
}

/** Correspondance d'un sujet avec un filtre MQTT (jokers + et #). */
export function topicMatches(filter, topic) {
  const f = filter.split('/');
  const t = topic.split('/');
  for (let i = 0; i < f.length; i++) {
    if (f[i] === '#') return true;
    if (i >= t.length) return false;
    if (f[i] !== '+' && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

/**
 * @param {object} options
 * @param {Array<string | {url: string, username?: string, password?: string}>} options.brokers
 * @param {(topic: string, payload: string, meta: {retain: boolean, broker: number}) => void} options.onMessage
 * @param {(status: {up: number, total: number}) => void} [options.onStatus]
 * @param {(broker: number) => void} [options.onUp]  un relais vient de (re)devenir joignable
 * @param {boolean} [options.loopback]  remet aussi à la page ses propres publications (page
 *   organisateur : l'organisateur et « son » participant se parlent même sans relais)
 * @param {object} [options.lib]  bibliothèque mqtt.js (par défaut : globalThis.mqtt)
 */
export function createNet({ brokers, onMessage, onStatus, onUp, loopback = false, lib }) {
  const mqtt = lib || globalThis.mqtt;
  if (!mqtt || typeof mqtt.connect !== 'function') throw new Error('Bibliothèque MQTT absente');

  const filters = new Set();
  const seen = new Set();
  const links = brokers.map((entry, index) => {
    const spec = typeof entry === 'string' ? { url: entry } : entry;
    return { ...spec, index, client: null, up: false, attempt: 0, timer: 0, upSince: 0 };
  });
  let closed = false;
  let hiddenSince = 0;
  let lastStatus = '';

  function notify() {
    const up = links.filter((l) => l.up).length;
    const key = `${up}/${links.length}`;
    if (key === lastStatus) return;
    lastStatus = key;
    if (onStatus) {
      try {
        onStatus({ up, total: links.length });
      } catch (error) {
        console.error(error);
      }
    }
  }

  function remember(key) {
    if (seen.has(key)) return false;
    seen.add(key);
    if (seen.size > SEEN_LIMIT) {
      // un Set conserve l'ordre d'insertion : on retire les plus anciens
      let extra = seen.size - SEEN_LIMIT;
      for (const old of seen) {
        seen.delete(old);
        if (--extra <= 0) break;
      }
    }
    return true;
  }

  const keyOf = (topic, text) => `${topic}\n${fingerprint(text)}\n${text.length}`;

  function deliver(topic, text, meta) {
    try {
      onMessage(topic, text, meta);
    } catch (error) {
      console.error(error);
    }
  }

  function scheduleReopen(link) {
    if (closed || link.timer) return;
    const base = BACKOFF_MS[Math.min(link.attempt, BACKOFF_MS.length - 1)];
    link.attempt++;
    const delay = Math.round(base * (0.75 + Math.random() * 0.5));
    link.timer = setTimeout(() => {
      link.timer = 0;
      open(link);
    }, delay);
  }

  function drop(link, client) {
    // la connexion `client` de ce lien est terminée : on nettoie et on programme la suivante
    if (link.client !== client) return;
    link.client = null;
    if (link.up) {
      if (Date.now() - link.upSince > STABLE_AFTER_MS) link.attempt = 0;
      link.up = false;
      notify();
    }
    try {
      client.end(true);
    } catch { /* déjà fermé */ }
    scheduleReopen(link);
  }

  function open(link) {
    if (closed || link.client) return;
    let client;
    try {
      client = mqtt.connect(link.url, {
        clientId: randomClientId(),
        clean: true,
        protocolVersion: 4, // MQTT 3.1.1, compris par tous les relais
        keepalive: 25,
        reconnectPeriod: 0, // on gère nous-mêmes les reconnexions (délais progressifs)
        connectTimeout: 12000,
        resubscribe: false,
        queueQoSZero: false,
        ...(link.username !== undefined ? { username: link.username, password: link.password ?? '' } : {}),
      });
    } catch (error) {
      console.warn('[santa-secret] relais inutilisable', link.url, error);
      scheduleReopen(link);
      return;
    }
    link.client = client;

    client.on('connect', () => {
      if (link.client !== client) return;
      link.up = true;
      link.upSince = Date.now();
      if (filters.size) client.subscribe(Array.from(filters), { qos: 1 }, () => {});
      notify();
      if (onUp) {
        try {
          onUp(link.index);
        } catch (error) {
          console.error(error);
        }
      }
    });
    client.on('close', () => drop(link, client));
    client.on('offline', () => drop(link, client));
    client.on('error', () => {}); // sans écouteur, mqtt.js lèverait une exception non interceptée
    client.on('message', (topic, payload, packet) => {
      if (link.client !== client) return;
      if (payload && payload.length > MAX_PAYLOAD_BYTES) return;
      let text;
      try {
        text = typeof payload === 'string' ? payload : new TextDecoder().decode(payload);
      } catch {
        return;
      }
      // Les messages vides (effacement d'un message conservé) ne sont pas dédoublonnés.
      if (text && !remember(keyOf(topic, text))) return;
      deliver(topic, text, { retain: !!(packet && packet.retain), broker: link.index });
    });
  }

  function recycle(link) {
    if (link.timer) {
      clearTimeout(link.timer);
      link.timer = 0;
    }
    const old = link.client;
    link.client = null;
    link.attempt = 0;
    if (link.up) {
      link.up = false;
      notify();
    }
    if (old) {
      try {
        old.end(true);
      } catch { /* déjà fermé */ }
    }
    open(link);
  }

  /** Repart de connexions neuves (retour d'un téléphone verrouillé, changement de réseau…). */
  function refresh() {
    if (closed) return;
    for (const link of links) recycle(link);
  }

  function onVisibility() {
    if (document.hidden) {
      hiddenSince = Date.now();
      return;
    }
    const away = hiddenSince ? Date.now() - hiddenSince : 0;
    hiddenSince = 0;
    // Après une longue pause, les WebSockets sont souvent morts sans le savoir : on repart à neuf.
    lastTick = Date.now();
    if (away > recycleAfter || links.every((l) => !l.up)) refresh();
  }
  function onPageShow(event) {
    if (event.persisted) refresh();
  }
  function onOnline() {
    refresh();
  }
  // Page figée puis réveillée sans prévenir (ordinateur mis en veille, onglet gelé) : l'horloge
  // a fait un bond alors que la page est visible.
  function onTick() {
    const now = Date.now();
    const gap = now - lastTick;
    lastTick = now;
    if (gap > FROZEN_GAP_MS && !document.hidden) refresh();
  }

  const hasDom = typeof document !== 'undefined' && typeof window !== 'undefined';
  let recycleAfter = RECYCLE_AFTER_HIDDEN_MS;
  let lastTick = Date.now();
  let ticker = 0;
  if (hasDom) {
    try {
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) recycleAfter = RECYCLE_AFTER_HIDDEN_MOBILE_MS;
    } catch { /* on garde la valeur par défaut */ }
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('resume', onOnline);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', onOnline);
    ticker = setInterval(onTick, 1000);
  }

  for (const link of links) open(link);
  notify();

  return {
    get up() {
      return links.filter((l) => l.up).length;
    },
    get total() {
      return links.length;
    },
    subscribe(list) {
      const fresh = list.filter((f) => !filters.has(f));
      for (const f of fresh) filters.add(f);
      if (!fresh.length) return;
      for (const link of links) {
        if (link.up && link.client) link.client.subscribe(fresh, { qos: 1 }, () => {});
      }
    },
    unsubscribe(list) {
      const known = list.filter((f) => filters.delete(f));
      if (!known.length) return;
      for (const link of links) {
        if (link.up && link.client) link.client.unsubscribe(known, () => {});
      }
    },
    /**
     * Publie sur tous les relais joignables (ou sur un seul si `only` est donné).
     * Renvoie le nombre de relais atteints.
     */
    publish(topic, payload, { retain = false, only = null } = {}) {
      if (closed) return 0;
      if (loopback && only === null && payload) {
        // remise locale immédiate ; l'écho renvoyé par les relais sera reconnu comme doublon
        let wanted = false;
        for (const f of filters) {
          if (topicMatches(f, topic)) {
            wanted = true;
            break;
          }
        }
        if (wanted && remember(keyOf(topic, payload))) {
          queueMicrotask(() => {
            if (!closed) deliver(topic, payload, { retain: false, broker: -1 });
          });
        }
      }
      let sent = 0;
      for (const link of links) {
        if (only !== null && link.index !== only) continue;
        if (!link.up || !link.client || !link.client.connected) continue;
        try {
          link.client.publish(topic, payload, { qos: 1, retain });
          sent++;
        } catch { /* ce relais vient de tomber */ }
      }
      return sent;
    },
    refresh,
    close() {
      closed = true;
      if (hasDom) {
        document.removeEventListener('visibilitychange', onVisibility);
        document.removeEventListener('resume', onOnline);
        window.removeEventListener('pageshow', onPageShow);
        window.removeEventListener('online', onOnline);
        clearInterval(ticker);
      }
      for (const link of links) {
        if (link.timer) clearTimeout(link.timer);
        link.timer = 0;
        const old = link.client;
        link.client = null;
        link.up = false;
        if (old) {
          try {
            old.end(true);
          } catch { /* déjà fermé */ }
        }
      }
    },
  };
}
