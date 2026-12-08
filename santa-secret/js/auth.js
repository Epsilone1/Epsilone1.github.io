// Santa Secret — mot de passe de la page de l'organisateur.
//
// Le mot de passe n'est écrit nulle part dans le dépôt. On n'y garde qu'un sel et l'empreinte
// (SHA-256) d'une clé dérivée du mot de passe par PBKDF2 : 600 000 tours, exprès lent, pour que
// deviner le mot de passe à partir de l'empreinte coûte cher. La page dérive la clé à partir de ce
// qui est tapé et compare les empreintes. Ensuite, l'appareil de l'organisateur garde la clé dérivée
// (jamais le mot de passe) pour ne pas le redemander à chaque visite.
//
// Limite : GitHub Pages ne fait tourner aucun programme côté serveur, la vérification a donc lieu
// dans le navigateur. C'est un verrou contre les curieux, pas contre quelqu'un qui réécrirait la page.
//
// Changer de mot de passe : node santa-secret/tools/admin-password.mjs, puis remplacer ADMIN_LOCK.
import { toB64u, fromB64u } from './core.js?v=20261208-1509';

export const ADMIN_LOCK = {
  salt: '_FnZ_5rCfO7rUB_8raJ5dg',
  iterations: 600000,
  check: '3yQCuVJclX1eLp6wyfA-1LDHPc9x9U1gsvICWiPNqXg',
};

const REMEMBER_KEY = 'santa-secret:v1:atelier';
const CHECK_PREFIX = new TextEncoder().encode('santa-secret/v1/atelier|');

/** Un verrou bien formé ? (sert aussi à valider celui injecté par les tests, en local). */
export function isLock(lock) {
  return !!lock
    && typeof lock.salt === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(lock.salt)
    && Number.isSafeInteger(lock.iterations) && lock.iterations >= 1000 && lock.iterations <= 5000000
    && typeof lock.check === 'string' && /^[A-Za-z0-9_-]{43}$/.test(lock.check);
}

/** Espaces autour retirés (claviers de téléphone), forme Unicode unique (accents). */
export function normalizePassword(raw) {
  return typeof raw === 'string' ? raw.normalize('NFC').trim() : '';
}

/** Clé dérivée du mot de passe (base64url, 32 octets). */
export async function deriveAdminKey(password, lock) {
  const subtle = globalThis.crypto.subtle;
  const base = await subtle.importKey('raw', new TextEncoder().encode(normalizePassword(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromB64u(lock.salt), iterations: lock.iterations },
    base,
    256,
  );
  return toB64u(bits);
}

/** Empreinte publiée d'une clé dérivée. */
export async function checkOf(key) {
  const raw = fromB64u(key);
  const data = new Uint8Array(CHECK_PREFIX.length + raw.length);
  data.set(CHECK_PREFIX);
  data.set(raw, CHECK_PREFIX.length);
  return toB64u(await globalThis.crypto.subtle.digest('SHA-256', data));
}

/** La clé ouvre-t-elle ce verrou ? (rapide : pas de PBKDF2 ici) */
export async function isAdminKey(key, lock) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key)) return false;
  try {
    return (await checkOf(key)) === lock.check;
  } catch {
    return false;
  }
}

/** Vérifie un mot de passe tapé : renvoie la clé dérivée s'il est bon, sinon null. */
export async function unlockAdmin(password, lock) {
  if (!normalizePassword(password)) return null;
  const key = await deriveAdminKey(password, lock);
  return (await isAdminKey(key, lock)) ? key : null;
}

/** Fabrique un verrou pour un mot de passe (outil de changement de mot de passe, tests). */
export async function makeLock(password, iterations = 600000) {
  const salt = toB64u(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  const lock = { salt, iterations, check: '' };
  lock.check = await checkOf(await deriveAdminKey(password, lock));
  return lock;
}

export function rememberedAdminKey(store) {
  const raw = store.get(REMEMBER_KEY);
  return raw && typeof raw.key === 'string' ? raw.key : null;
}

export function rememberAdminKey(store, key) {
  store.set(REMEMBER_KEY, { key });
}

export function forgetAdminKey(store) {
  store.remove(REMEMBER_KEY);
}
