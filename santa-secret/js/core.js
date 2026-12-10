// Santa Secret — cœur logique, sans DOM ni réseau (testable sous Node).
// Hasard, prénoms, tirage au sort, chiffrement, validation des messages.

export const PROTOCOL = 1;
export const MAX_PLAYERS = 60;
export const MAX_NAME_LENGTH = 24;
export const DEFAULT_ROOM = 'noel';

const subtle = globalThis.crypto && globalThis.crypto.subtle;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

/** Le navigateur sait-il faire tout ce dont on a besoin ? */
export function isSupported() {
  return !!(
    globalThis.crypto &&
    typeof globalThis.crypto.getRandomValues === 'function' &&
    subtle &&
    typeof subtle.deriveBits === 'function' &&
    typeof globalThis.WebSocket === 'function'
  );
}

/* ------------------------------------------------------------------ */
/* Hasard                                                             */
/* ------------------------------------------------------------------ */

/** Entier uniforme dans [0, n[, sans biais de modulo. */
export function randomInt(n) {
  if (!Number.isInteger(n) || n <= 0 || n > 0x100000000) throw new RangeError('randomInt: borne invalide');
  const limit = Math.floor(0x100000000 / n) * n;
  const buf = new Uint32Array(1);
  for (;;) {
    globalThis.crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % n;
  }
}

const ID_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // 31 signes, sans caractères ambigus

export function randomId(length = 12) {
  let out = '';
  for (let i = 0; i < length; i++) out += ID_ALPHABET[randomInt(ID_ALPHABET.length)];
  return out;
}

/** Mélange de Fisher-Yates (copie). */
export function shuffle(items) {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Dérangement uniforme : permutation p de 0..n-1 telle que p[i] !== i pour tout i.
 * Tirage par rejet (≈ 2,7 essais en moyenne), donc chaque dérangement est équiprobable.
 */
export function derangement(n) {
  if (!Number.isInteger(n) || n < 2) throw new RangeError('Il faut au moins 2 participants');
  const identity = Array.from({ length: n }, (_, i) => i);
  for (;;) {
    const p = shuffle(identity);
    if (p.every((value, index) => value !== index)) return p;
  }
}

/** Tirage : renvoie [{ from: id, to: id }] — personne ne se tire soi-même. */
export function drawPairs(playerIds) {
  const ids = playerIds.slice();
  if (new Set(ids).size !== ids.length) throw new Error('Identifiants en double');
  const p = derangement(ids.length);
  return ids.map((id, i) => ({ from: id, to: ids[p[i]] }));
}

/** Vérifie qu'un tirage est valide pour cette liste de joueurs. */
export function isValidDraw(playerIds, pairs) {
  if (!Array.isArray(pairs) || pairs.length !== playerIds.length || playerIds.length < 2) return false;
  const ids = new Set(playerIds);
  const givers = new Set();
  const receivers = new Set();
  for (const pair of pairs) {
    if (!pair || !ids.has(pair.from) || !ids.has(pair.to) || pair.from === pair.to) return false;
    givers.add(pair.from);
    receivers.add(pair.to);
  }
  return givers.size === ids.size && receivers.size === ids.size;
}

/* ------------------------------------------------------------------ */
/* Prénoms et salons                                                  */
/* ------------------------------------------------------------------ */

// Caractères de contrôle, de format (zéro-largeur, marques bidi…), substituts isolés, non-caractères.
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}]/gu;

/** Nettoie un prénom saisi (ou reçu du réseau). Renvoie '' s'il ne reste rien. */
export function cleanName(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw.slice(0, 200);
  try {
    s = s.normalize('NFC');
  } catch { /* chaîne mal formée : on continue avec ce qu'on a */ }
  s = s.replace(INVISIBLE, '').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(s);
  if (chars.length > MAX_NAME_LENGTH) s = chars.slice(0, MAX_NAME_LENGTH).join('').trim();
  return s;
}

/** Un prénom doit contenir au moins une lettre ou un chiffre. */
export function isValidName(name) {
  return typeof name === 'string' && name === cleanName(name) && /[\p{L}\p{N}]/u.test(name);
}

/** Clé de comparaison : « Léa », « LEA » et « lea » désignent la même personne. */
export function nameKey(name) {
  return cleanName(name)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Nom de salon tiré de l'URL : minuscules, chiffres, tirets ; « noel » par défaut. */
export function sanitizeRoom(raw) {
  if (typeof raw !== 'string') return DEFAULT_ROOM;
  const s = raw
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  return s || DEFAULT_ROOM;
}

/* ------------------------------------------------------------------ */
/* Encodage                                                           */
/* ------------------------------------------------------------------ */

export function toB64u(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64u(text) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('base64url invalide');
  const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...chunks) {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function sha256(text) {
  return new Uint8Array(await subtle.digest('SHA-256', encoder.encode(text)));
}

function hex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/* ------------------------------------------------------------------ */
/* Chiffrement                                                        */
/* ------------------------------------------------------------------ */
// Deux niveaux :
//  1. clé de salon (AES-GCM) dérivée du nom du salon : tout ce qui circule sur les relais publics
//     est illisible pour qui ne connaît pas le salon ;
//  2. clé de paire (ECDH P-256 -> HKDF -> AES-GCM) entre l'organisateur et CHAQUE participant :
//     seul le destinataire peut lire son tirage, même si les autres voient passer le message.

const ROOM_SALT = encoder.encode('santa-secret/v1/salon');
const PAIR_SALT = encoder.encode('santa-secret/v1/paire');
export const MAX_WIRE_LENGTH = 24000; // caractères ; au-delà on ignore le message

/** Dérive le préfixe de sujets et la clé de chiffrement d'un salon. */
export async function deriveRoom(namespace, room) {
  const base = `${namespace}|${room}`;
  const topicHash = hex(await sha256(`${base}|sujet`)).slice(0, 24);
  const ikm = await subtle.importKey('raw', encoder.encode(base), 'HKDF', false, ['deriveKey']);
  const key = await subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: ROOM_SALT, info: encoder.encode('cle-de-salon') },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { room, topicBase: `ss1/${topicHash}`, key };
}

/**
 * Chiffre un objet JSON avec la clé du salon -> chaîne base64url(iv || chiffré).
 * `topic` (le sujet sur lequel le message est publié) est lié au message : une enveloppe recopiée
 * sur un autre sujet ne se déchiffre plus.
 */
export async function seal(roomKey, object, topic = '') {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const data = encoder.encode(JSON.stringify(object));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(topic) }, roomKey, data));
  return toB64u(concat(iv, ct));
}

/** Déchiffre une enveloppe de salon reçue sur `topic`. Renvoie null si elle est invalide (jamais d'exception). */
export async function unseal(roomKey, text, topic = '') {
  try {
    if (typeof text !== 'string' || text.length < 40 || text.length > MAX_WIRE_LENGTH) return null;
    const raw = fromB64u(text);
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: encoder.encode(topic) },
      roomKey,
      raw.subarray(12),
    );
    const value = JSON.parse(decoder.decode(plain));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** Nouvelle identité : clé publique (point brut P-256 en base64url) + clé privée (JWK à ranger). */
export async function newIdentity() {
  const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = toB64u(await subtle.exportKey('raw', pair.publicKey));
  const jwk = await subtle.exportKey('jwk', pair.privateKey);
  return { pub, priv: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, d: jwk.d } };
}

export function isPublicKey(value) {
  // point non compressé P-256 : 65 octets -> 87 caractères base64url
  return typeof value === 'string' && /^[A-Za-z0-9_-]{87}$/.test(value);
}

/**
 * Clé partagée entre une clé privée (JWK) et la clé publique de l'autre.
 * Les deux clés publiques sont liées à la clé dérivée (hostPub puis guestPub, toujours dans cet ordre).
 */
export async function pairKey(privJwk, peerPub, hostPub, guestPub) {
  const priv = await subtle.importKey('jwk', privJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const pub = await subtle.importKey('raw', fromB64u(peerPub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await subtle.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
  const ikm = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: PAIR_SALT, info: encoder.encode(`tirage|${hostPub}|${guestPub}`) },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

const RESULT_PAD = 192; // octets : tous les tirages chiffrés ont la même taille, quel que soit le prénom

function resultAad(sid, round, pid) {
  return encoder.encode(`tirage|${sid}|${round}|${pid}`);
}

/** Chiffre le tirage d'un participant ({ to, toId }) pour lui seul. */
export async function sealResult(key, { sid, round, pid }, result) {
  const json = encoder.encode(JSON.stringify(result));
  if (json.length > RESULT_PAD) throw new Error('Résultat trop long');
  const padded = new Uint8Array(RESULT_PAD).fill(0x20); // complété par des espaces (JSON les ignore)
  padded.set(json);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: resultAad(sid, round, pid) }, key, padded);
  return toB64u(concat(iv, new Uint8Array(ct)));
}

/** Déchiffre un tirage. Renvoie null si ce n'est pas pour nous ou pas pour ce tour. */
export async function openResult(key, { sid, round, pid }, box) {
  try {
    if (typeof box !== 'string' || box.length > 600) return null;
    const raw = fromB64u(box);
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: resultAad(sid, round, pid) },
      key,
      raw.subarray(12),
    );
    const value = JSON.parse(decoder.decode(plain));
    if (!value || typeof value !== 'object') return null;
    const to = cleanName(value.to);
    if (!to || !isId(value.toId)) return null;
    return { to, toId: value.toId };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Validation des messages reçus                                      */
/* ------------------------------------------------------------------ */
// Tout ce qui vient du réseau est suspect : on reconstruit des objets propres, champ par champ.

export function isId(value) {
  return typeof value === 'string' && /^[a-z0-9]{6,24}$/.test(value);
}

function isCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

/**
 * Une « ère » est la date de création d'une session d'organisateur (millisecondes).
 * On refuse celles qui prétendent venir du futur : sinon un seul message farfelu suffirait à
 * passer devant tous les organisateurs, pour toujours.
 */
function isEra(value) {
  return isCount(value) && value <= Date.now() + 86400000;
}

/** État publié par l'organisateur. */
export function parseState(msg) {
  if (!msg || msg.v !== PROTOCOL || msg.t !== 'state') return null;
  if (!isId(msg.host) || !isId(msg.sid) || !isPublicKey(msg.hpub)) return null;
  if (!isEra(msg.era) || !isCount(msg.seq) || !isCount(msg.round)) return null;
  if (msg.phase !== 'lobby' && msg.phase !== 'drawn') return null;
  if (!Array.isArray(msg.players) || msg.players.length > MAX_PLAYERS) return null;
  const players = [];
  const seen = new Set();
  for (const p of msg.players) {
    if (!p || !isId(p.id) || seen.has(p.id)) return null;
    const name = cleanName(p.name);
    if (!name) return null;
    seen.add(p.id);
    players.push({ id: p.id, name });
  }
  return {
    host: msg.host,
    era: msg.era,
    seq: msg.seq,
    sid: msg.sid,
    phase: msg.phase,
    round: msg.round,
    hpub: msg.hpub,
    // change à chaque chargement de la page de l'organisateur : les participants se re-signalent
    inst: isId(msg.inst) ? msg.inst : null,
    // version du chat : un participant en retard sait qu'il doit redemander l'historique
    crev: isCount(msg.crev) ? msg.crev : null,
    // personnes sur la page d'inscription qui n'ont pas encore entré leur prénom
    look: isCount(msg.look) ? Math.min(msg.look, MAX_LOOKERS) : 0,
    players,
  };
}

/** Fiche de présence d'un participant. */
export function parseJoin(msg) {
  if (!msg || msg.v !== PROTOCOL || msg.t !== 'join') return null;
  if (!isId(msg.pid) || !isPublicKey(msg.pub)) return null;
  const name = cleanName(msg.name);
  if (!isValidName(name)) return null;
  const bound = msg.sid !== null && msg.sid !== undefined;
  if (bound && (!isId(msg.sid) || !isId(msg.host) || !isEra(msg.era))) return null;
  return {
    pid: msg.pid,
    pub: msg.pub,
    name,
    host: bound ? msg.host : null,
    era: bound ? msg.era : null,
    sid: bound ? msg.sid : null,
    got: isCount(msg.got) ? msg.got : null,
    claim: msg.claim === true,
    // date d'émission (horloge du participant) : sert à écarter les très vieilles fiches conservées
    at: isCount(msg.at) ? msg.at : null,
  };
}

/** Résultat chiffré adressé à un participant. */
export function parseResult(msg) {
  if (!msg || msg.v !== PROTOCOL || msg.t !== 'result') return null;
  if (!isId(msg.host) || !isId(msg.sid) || !isId(msg.pid) || !isCount(msg.round)) return null;
  if (typeof msg.box !== 'string' || msg.box.length > 600) return null;
  return { host: msg.host, sid: msg.sid, pid: msg.pid, round: msg.round, box: msg.box };
}

export const NACK_REASONS = ['name-taken', 'closed', 'removed', 'full', 'refused', 'replaced'];

/** Refus envoyé par l'organisateur à un participant. */
export function parseNack(msg) {
  if (!msg || msg.v !== PROTOCOL || msg.t !== 'nack') return null;
  if (!isId(msg.host) || !isId(msg.sid) || !isId(msg.pid) || !NACK_REASONS.includes(msg.reason)) return null;
  return { host: msg.host, sid: msg.sid, pid: msg.pid, reason: msg.reason };
}

/**
 * Ordre entre deux sessions d'organisateur : l'ère la plus récente gagne ;
 * à ère égale entre deux organisateurs différents, le plus petit identifiant gagne ;
 * pour un même organisateur, le numéro de séquence départage.
 * Renvoie > 0 si a est plus récent que b.
 */
export function compareAuthority(a, b) {
  if (a.era !== b.era) return a.era - b.era;
  if (a.host !== b.host) return a.host < b.host ? 1 : -1;
  return (a.seq || 0) - (b.seq || 0);
}

/* ------------------------------------------------------------------ */
/* Chat                                                               */
/* ------------------------------------------------------------------ */
// Les participants envoient leurs messages à l'organisateur, qui les range (c'est lui qui garde
// l'historique, comme le reste) et republie les derniers pour tout le monde.

/** Visiteurs sans prénom suivis au plus par l'organisateur. */
export const MAX_LOOKERS = 500;

/** Phrase « N personnes connectées n'ont pas encore entré leur prénom » (vide si personne). */
export function lookersText(n) {
  if (!Number.isSafeInteger(n) || n <= 0) return '';
  return n === 1
    ? '👀 1 personne connectée n\'a pas encore entré son prénom'
    : `👀 ${n} personnes connectées n'ont pas encore entré leur prénom`;
}

export const MAX_CHAT_TEXT = 280; // caractères par message
export const CHAT_KEEP = 200; // messages gardés par l'organisateur
export const CHAT_WINDOW = 60; // messages republiés (les plus récents)
const CHAT_WINDOW_BYTES = 15000; // le paquet republié doit rester sous MAX_WIRE_LENGTH une fois chiffré

// Comme pour les prénoms, sans le « liant » U+200D, qui assemble les émojis composés (👨‍👩‍👧).
const CHAT_CONTROLS = /\p{Cc}/gu;
const CHAT_INVISIBLE = /(?:(?!‍)\p{Cf})|[\p{Cs}\p{Co}]/gu;

/** Nettoie le texte d'un message : une seule ligne, sans caractères invisibles, MAX_CHAT_TEXT au plus. */
export function cleanText(raw, max = MAX_CHAT_TEXT) {
  if (typeof raw !== 'string') return '';
  let s = raw.slice(0, max * 4 + 64);
  try {
    s = s.normalize('NFC');
  } catch { /* chaîne mal formée : on continue avec ce qu'on a */ }
  s = s.replace(CHAT_CONTROLS, ' ').replace(CHAT_INVISIBLE, '').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(s);
  if (chars.length > max) s = chars.slice(0, max).join('').trim();
  return s;
}

/* GIF : soit un GIF de la petite collection du site (« p:sapin »), soit l'adresse d'un GIF
   hébergé par Giphy ou Tenor. Rien d'autre : une image venue de n'importe où permettrait à
   son hébergeur de pister ceux qui lisent le chat. */

const GIF_HOSTS = /^(?:media[0-9]?\.giphy\.com|i\.giphy\.com|media\.tenor\.com|c\.tenor\.com)$/;
const GIF_PATH = /^\/[A-Za-z0-9._~%/-]{1,200}\.(?:gif|webp)$/i;
const PACK_GIF = /^p:[a-z0-9-]{1,32}$/;

/** Référence de GIF reçue ou saisie -> forme canonique, ou null si elle n'est pas acceptée. */
export function cleanGif(value) {
  if (typeof value !== 'string' || value.length > 300) return null;
  if (PACK_GIF.test(value)) return value;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (!GIF_HOSTS.test(url.hostname) || !GIF_PATH.test(url.pathname) || url.pathname.includes('//')) return null;
  return `https://${url.hostname}${url.pathname}`; // sans paramètres (souvent des traceurs)
}

/**
 * Ce que colle un participant (lien de page Giphy, adresse d'image…) -> référence de GIF, ou null.
 * Une page Giphy (giphy.com/gifs/joyeux-noel-AbC123) est convertie en adresse de l'image.
 */
export function gifFromInput(raw) {
  if (typeof raw !== 'string') return null;
  let text = raw.trim();
  if (!text || text.length > 300) return null;
  if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'giphy.com') {
    const m = url.pathname.match(/^\/(?:gifs|stickers|embed)\/(?:[^/]*-)?([A-Za-z0-9]{5,40})\/?$/);
    return m ? `https://media.giphy.com/media/${m[1]}/giphy.gif` : null;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  return cleanGif(url.href);
}

/** Message envoyé par un participant à l'organisateur. */
export function parseSay(msg) {
  if (!msg || msg.v !== PROTOCOL || msg.t !== 'say') return null;
  if (!isId(msg.pid) || !isId(msg.host) || !isId(msg.sid) || !isId(msg.id)) return null;
  const text = cleanText(msg.text);
  const gif = msg.gif === undefined || msg.gif === null ? null : cleanGif(msg.gif);
  if (msg.gif !== undefined && msg.gif !== null && !gif) return null;
  if (!text && !gif) return null;
  return { pid: msg.pid, host: msg.host, sid: msg.sid, id: msg.id, text, gif };
}

/** Une entrée de l'historique (telle que l'organisateur la garde et la republie), ou null. */
export function cleanChatEntry(m) {
  if (!m || typeof m !== 'object' || !isId(m.id) || !isCount(m.at)) return null;
  const org = m.org === true;
  const pid = org ? null : m.pid;
  const name = org ? '' : cleanName(m.name);
  if (!org && (!isId(pid) || !name)) return null;
  const text = cleanText(m.text);
  const gif = m.gif === undefined || m.gif === null ? null : cleanGif(m.gif);
  if (!text && !gif) return null;
  const entry = { id: m.id, at: m.at, text };
  if (org) entry.org = true;
  else Object.assign(entry, { pid, name });
  if (gif) entry.gif = gif;
  if (!org && m.blocked === true) entry.blocked = true;
  return entry;
}

/** Ce qui remplace les messages d'un participant mis sur liste noire par l'organisateur (pour rire). */
export function blockedText(name) {
  return `${name} est bloqué parce qu'il dit des trucs limite.`;
}

/**
 * Les derniers messages, autant qu'il en tient dans un paquet (du plus ancien au plus récent).
 * `blocked` : identifiants des participants sur liste noire ; leurs messages sont remplacés ici,
 * avant de partir sur le réseau (les originaux restent chez l'organisateur).
 */
export function chatWindow(entries, blocked = null) {
  const out = [];
  let bytes = 0;
  for (let i = entries.length - 1; i >= 0 && out.length < CHAT_WINDOW; i--) {
    let entry = entries[i];
    if (blocked && entry.pid && blocked.has(entry.pid)) {
      entry = { id: entry.id, at: entry.at, pid: entry.pid, name: entry.name, text: blockedText(entry.name), blocked: true };
    }
    const size = encoder.encode(JSON.stringify(entry)).length + 1;
    if (bytes + size > CHAT_WINDOW_BYTES) break;
    bytes += size;
    out.push(entry);
  }
  return out.reverse();
}

/** Historique du chat publié par l'organisateur. */
export function parseChat(msg) {
  if (!msg || msg.v !== PROTOCOL || msg.t !== 'chat') return null;
  if (!isId(msg.host) || !isId(msg.sid) || !isCount(msg.rev)) return null;
  if (!Array.isArray(msg.msgs) || msg.msgs.length > CHAT_WINDOW) return null;
  const msgs = [];
  const ids = new Set();
  for (const raw of msg.msgs) {
    const entry = cleanChatEntry(raw);
    if (!entry || ids.has(entry.id)) continue; // une entrée abîmée n'empêche pas de lire les autres
    ids.add(entry.id);
    msgs.push(entry);
  }
  return { host: msg.host, sid: msg.sid, rev: msg.rev, msgs };
}

/* ------------------------------------------------------------------ */
/* Export texte                                                       */
/* ------------------------------------------------------------------ */

/**
 * Contenu du fichier .txt pour l'organisateur.
 * Texte brut (ni emoji ni mise en forme) lisible partout ; la liste est repoussée loin sous un
 * avertissement, pour qu'un aperçu du fichier ne dévoile rien ; les lignes sont triées par
 * prénom (jamais dans l'ordre du tirage, qui laisserait deviner les chaînes).
 */
export function formatExport({ room, drawnAt, pairs }) {
  const date = new Date(drawnAt || Date.now());
  const when = Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' });
  const sorted = pairs.slice().sort((a, b) => a.from.localeCompare(b.from, 'fr', { sensitivity: 'base' }));
  const width = sorted.reduce((max, p) => Math.max(max, Array.from(p.from).length), 0);
  const lines = [
    'SANTA SECRET - RESULTATS DU TIRAGE AU SORT',
    '==========================================',
    '',
    `Salon : ${room}`,
    when ? `Tirage effectué le ${when}` : null,
    `Participants : ${sorted.length}`,
    '',
    'ATTENTION, SPOILER !',
    'La liste complète est plus bas : ne descends pas si tu veux garder la surprise.',
    'Ce fichier sert de secours si quelqu\'un oublie son tirage.',
    ...Array.from({ length: 30 }, () => '.'),
    ...sorted.map((p) => `${p.from}${' '.repeat(Math.max(0, width - Array.from(p.from).length))}  →  ${p.to}`),
    '',
    'Joyeux Noël !',
    '',
  ];
  return lines.filter((line) => line !== null).join('\r\n');
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Page web autonome (.html) pour l'organisateur : rien à installer, s'ouvre hors ligne.
 * Chaque tirage est replié derrière le prénom de celui qui offre (« Léa offre à… ») : on ne
 * dévoile que celui qu'on cherche. Aucun script, aucune ressource externe ; tout est échappé.
 */
export function formatExportHtml({ room, drawnAt, pairs }) {
  const date = new Date(drawnAt || Date.now());
  const when = Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' });
  const sorted = pairs.slice().sort((a, b) => a.from.localeCompare(b.from, 'fr', { sensitivity: 'base' }));
  const items = sorted.map((p) => `    <li><details><summary><span class="from">${escapeHtml(p.from)}</span> offre à…</summary><p class="to">🎁 ${escapeHtml(p.to)}</p></details></li>`).join('\n');
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Santa Secret – résultats du tirage (${escapeHtml(room)})</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; padding: 28px 16px 48px; font: 17px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #2b1a17; background: linear-gradient(180deg, #060f24, #0e2246 45%, #1b4070); }
  main { max-width: 520px; margin: 0 auto; padding: 26px 20px 22px; border-radius: 22px; background: #fffaf0; box-shadow: 0 18px 40px rgba(0, 0, 0, .4); border-top: 9px solid #d62839; }
  h1 { margin: 0 0 4px; text-align: center; font-size: 30px; color: #a3122a; }
  .meta { margin: 0 0 14px; text-align: center; color: #6d564e; font-size: 15px; }
  .warn { margin: 0 0 18px; padding: 12px 14px; border-radius: 14px; background: #fff1cf; color: #6b4700; font-weight: 600; text-align: center; }
  ul { list-style: none; margin: 0; padding: 0; }
  li + li { margin-top: 8px; }
  details { border-radius: 14px; background: #fff; box-shadow: inset 0 0 0 2px #ecdcbd; }
  summary { cursor: pointer; padding: 12px 16px; font-weight: 700; list-style: none; }
  summary::-webkit-details-marker { display: none; }
  summary::before { content: "🎅 "; }
  details[open] summary { color: #14613b; }
  .to { margin: 0; padding: 0 16px 14px; font-size: 22px; font-weight: 800; color: #a3122a; }
  footer { margin-top: 18px; text-align: center; color: #6d564e; font-size: 14px; }
  @media print { body { background: #fff; } main { box-shadow: none; } details > .to { display: block; } }
</style>
</head>
<body>
<main>
  <h1>🎄 Santa Secret 🎄</h1>
  <p class="meta">Salon « ${escapeHtml(room)} »${when ? ` · tirage du ${escapeHtml(when)}` : ''} · ${sorted.length} participants</p>
  <p class="warn">🤫 Attention, spoiler ! Touche seulement le prénom de la personne dont tu cherches le tirage.</p>
  <ul>
${items}
  </ul>
  <footer>Joyeux Noël ! 🎁</footer>
</main>
</body>
</html>
`;
}

/* ------------------------------------------------------------------ */
/* Stockage local (tolérant aux navigations privées)                  */
/* ------------------------------------------------------------------ */

export function createStore(storage) {
  const memory = new Map();
  let backend = storage;
  let persistent = false;
  try {
    if (backend) {
      const probe = '__santa_secret_test__';
      backend.setItem(probe, '1');
      backend.removeItem(probe);
      persistent = true;
    }
  } catch {
    backend = null;
  }
  return {
    /** false si rien ne survivra à la fermeture de l'onglet. */
    get persistent() {
      return persistent;
    },
    get(key) {
      try {
        // une valeur gardée en mémoire (écriture refusée) est plus récente que celle du navigateur
        const raw = memory.has(key) ? memory.get(key) : backend ? backend.getItem(key) : null;
        if (raw === null || raw === undefined) return null;
        const value = JSON.parse(raw);
        return value && typeof value === 'object' ? value : null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      const raw = JSON.stringify(value);
      try {
        if (backend) {
          backend.setItem(key, raw);
          memory.delete(key);
          return true;
        }
      } catch {
        persistent = false;
      }
      memory.set(key, raw);
      return false;
    },
    remove(key) {
      memory.delete(key);
      try {
        if (backend) backend.removeItem(key);
      } catch { /* rien à faire */ }
    },
  };
}
