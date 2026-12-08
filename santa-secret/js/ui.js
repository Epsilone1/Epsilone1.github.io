// Santa Secret — petits utilitaires d'interface partagés par les deux pages.
// Règle d'or : aucun texte saisi par un participant ne passe par innerHTML.

export const $ = (selector, root = document) => root.querySelector(selector);

/**
 * Crée un élément. Les enfants sont des nœuds ou des chaînes (insérées en texte brut).
 * props : { class, text, title, hidden, dataset: {…}, style: {…}, onclick…, attrs: {…} }
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'style') {
      for (const [k, v] of Object.entries(value)) node.style.setProperty(k, v);
    } else if (key === 'attrs') {
      for (const [k, v] of Object.entries(value)) node.setAttribute(k, v);
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2), value);
    } else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

/** Affiche une seule « vue » parmi les éléments .view d'un conteneur. */
export function showView(id, root = document) {
  let changed = false;
  for (const view of root.querySelectorAll('.view')) {
    const on = view.id === id;
    if (view.hidden === on) changed = true;
    view.hidden = !on;
  }
  return changed;
}

let toastTimer = 0;
export function toast(message, ms = 2800) {
  let node = document.getElementById('toast');
  if (!node) {
    node = el('div', { id: 'toast', class: 'toast', attrs: { role: 'status', 'aria-live': 'polite' } });
    document.body.appendChild(node);
  }
  node.textContent = message;
  // force un reflow pour rejouer la transition
  void node.offsetWidth;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), ms);
}

/**
 * Boîte de confirmation maison (window.confirm est bloqué dans certains navigateurs intégrés).
 * Résout true si l'utilisateur confirme.
 */
export function confirmDialog({ title, text, ok = 'OK', cancel = 'Annuler', danger = false, extra = null }) {
  return new Promise((resolve) => {
    const previous = document.activeElement;
    const titleId = `dlg-${Math.random().toString(36).slice(2, 8)}`;
    const okBtn = el('button', { type: 'button', class: danger ? 'btn' : 'btn green', text: ok });
    const cancelBtn = cancel ? el('button', { type: 'button', class: 'btn ghost', text: cancel }) : null;
    const body = el(
      'div',
      { class: 'modal', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId } },
      el('h2', { id: titleId, text: title }),
      text ? el('p', { text }) : null,
      extra,
      el('div', { class: 'btn-row' }, cancelBtn, okBtn),
    );
    const backdrop = el('div', { class: 'modal-backdrop' }, body);

    function close(result) {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
      try {
        if (previous && typeof previous.focus === 'function') previous.focus();
      } catch { /* l'élément a pu disparaître */ }
      resolve(result);
    }
    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(false);
      } else if (event.key === 'Tab') {
        // piège de focus minimal entre les deux boutons
        const items = [cancelBtn, okBtn].filter(Boolean);
        const index = items.indexOf(document.activeElement);
        event.preventDefault();
        const next = (index + (event.shiftKey ? -1 : 1) + items.length) % items.length;
        items[next].focus();
      }
    }
    okBtn.addEventListener('click', () => close(true));
    if (cancelBtn) cancelBtn.addEventListener('click', () => close(false));
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close(false);
    });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(backdrop);
    (danger && cancelBtn ? cancelBtn : okBtn).focus();
  });
}

/** Copie du texte dans le presse-papiers, avec repli pour les vieux navigateurs. */
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* on tente le repli */ }
  try {
    const area = el('textarea', { value: text, attrs: { readonly: '' } });
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    area.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  // Sur iPhone, libérer l'adresse trop tôt fait échouer le téléchargement : on attend largement.
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 60000);
}

/**
 * Enregistre un fichier texte généré dans la page, sans jamais l'afficher.
 * Sur téléphone, on passe par la feuille de partage (« Enregistrer dans Fichiers », s'envoyer le
 * fichier…), plus fiable que les téléchargements ; ailleurs, c'est un téléchargement classique.
 * Renvoie 'shared', 'downloaded' ou 'cancelled'.
 */
export async function saveTextFile(filename, content, type = 'text/plain') {
  // BOM UTF-8 : le Bloc-notes de Windows affiche correctement les accents
  const parts = [String.fromCharCode(0xfeff), content];
  let touch = false;
  try {
    touch = window.matchMedia('(pointer: coarse)').matches;
  } catch { /* vieux navigateur */ }
  if (touch && typeof File === 'function' && typeof navigator.canShare === 'function') {
    try {
      const file = new File(parts, filename, { type });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: filename });
        return 'shared';
      }
    } catch (error) {
      if (error && error.name === 'AbortError') return 'cancelled';
      // partage impossible ici : on retombe sur le téléchargement
    }
  }
  downloadBlob(filename, new Blob(parts, { type: `${type};charset=utf-8` }));
  return 'downloaded';
}

/* ------------------------------------------------------------------ */
/* Garder l'écran allumé                                              */
/* ------------------------------------------------------------------ */

// Un téléphone qui se verrouille coupe ses connexions : pas de tirage en direct pour lui.
// Chaque rôle de la page dit s'il a besoin que l'écran reste allumé ; un seul verrou pour tous.
const awakeWanted = new Set();
let awakeLock = null;
let awakeBusy = false;
let awakeAgain = false;

async function syncAwake() {
  if (awakeBusy) {
    awakeAgain = true; // la demande a changé pendant qu'on parlait au système : on refera un tour
    return;
  }
  awakeBusy = true;
  do {
    awakeAgain = false;
    try {
      const want = awakeWanted.size > 0 && !document.hidden;
      if (want && !awakeLock && navigator.wakeLock && typeof navigator.wakeLock.request === 'function') {
        const lock = await navigator.wakeLock.request('screen');
        awakeLock = lock;
        lock.addEventListener('release', () => {
          if (awakeLock === lock) awakeLock = null;
        });
      }
      if (awakeLock && awakeWanted.size === 0) {
        const lock = awakeLock;
        awakeLock = null;
        await lock.release();
      }
    } catch { /* refusé (économie d'énergie…) : on réessaiera au prochain toucher */ }
  } while (awakeAgain);
  awakeBusy = false;
}

/** `on` vrai : ce rôle (`key`) demande à garder l'écran allumé tant que la page est visible. */
export function keepAwake(key, on) {
  const had = awakeWanted.has(key);
  if (on === had) return;
  if (on) awakeWanted.add(key);
  else awakeWanted.delete(key);
  syncAwake();
}

if (typeof document !== 'undefined') {
  // le système relâche le verrou quand la page est masquée : on le redemande au retour
  document.addEventListener('visibilitychange', () => syncAwake());
  document.addEventListener('pointerdown', () => syncAwake(), { passive: true });
}
