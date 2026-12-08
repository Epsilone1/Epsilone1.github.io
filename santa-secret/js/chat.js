// Santa Secret — le chat : les participants inscrits discutent tous ensemble.
//
// Comme le reste, c'est l'organisateur qui tient l'historique : un participant lui envoie son
// message (sujet m/<pid>), l'organisateur le range et republie les derniers messages pour tout le
// monde (sujet c, conservé par les relais pour ceux qui arrivent). « Tout réinitialiser » l'efface.
// Sur la page de l'organisateur, il écrit avec son prénom s'il est inscrit, sinon en tant
// qu'« organisateur », et il peut supprimer un message.
import { PROTOCOL, MAX_CHAT_TEXT, cleanText, gifFromInput, parseChat, parseState, randomId } from './core.js?v=20261208-1701';
import { GIF_PACK, gifInfo } from './gifs.js?v=20261208-1701';
import { el, toast, confirmDialog } from './ui.js?v=20261208-1701';

const TEMPLATE = `
  <section class="card chat" id="chat" hidden aria-labelledby="chat-title">
    <h3 class="chat-title" id="chat-title"><span aria-hidden="true">💬</span> Le chat des lutins</h3>
    <div class="chat-box">
      <div class="chat-log" id="chat-log" role="log" aria-live="polite" aria-relevant="additions" aria-label="Messages" tabindex="0"></div>
      <button type="button" class="chat-jump" id="chat-jump" hidden>Nouveaux messages ↓</button>
    </div>
    <div class="chat-gifs" id="chat-gifs" hidden>
      <p class="chat-gifs-title">Choisis un GIF</p>
      <div class="chat-gif-grid" id="chat-gif-grid"></div>
      <form class="chat-gif-link" id="chat-gif-form" novalidate>
        <input type="text" id="chat-gif-input" inputmode="url" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="…ou un lien Giphy" aria-label="Lien d'un GIF Giphy ou Tenor" aria-describedby="chat-gif-error">
        <button type="submit" class="btn green sm">Envoyer</button>
      </form>
      <p class="field-error" id="chat-gif-error" role="alert" hidden></p>
    </div>
    <form class="chat-form" id="chat-form" novalidate>
      <button type="button" class="chat-gif-btn" id="chat-gif-btn" aria-expanded="false" aria-controls="chat-gifs" aria-label="Envoyer un GIF">GIF</button>
      <input type="text" id="chat-input" maxlength="${MAX_CHAT_TEXT}" autocomplete="off" enterkeyhint="send" placeholder="Écris un message…" aria-label="Ton message">
      <button type="submit" class="chat-send" id="chat-send" aria-label="Envoyer le message">➤</button>
    </form>
    <p class="chat-note muted small" id="chat-note" hidden></p>
  </section>
`;

const NAME_COLORS = ['#a3122a', '#14613b', '#8a5a00', '#1d5fa8', '#a0306f', '#5b3fa8'];
const RESEND_MS = 3000; // un message pas encore confirmé par l'organisateur est renvoyé
const GIVE_UP_MS = 45000; // au-delà, on le marque « non envoyé » (on peut réessayer)
const MAX_PENDING = 5;
const SYNC_AFTER_MS = 2000; // historique en retard sur l'organisateur : on le redemande
const GROUP_MS = 5 * 60 * 1000; // deux messages du même auteur à moins de 5 min : un seul nom

const sessionKey = (s) => `${s.host}|${s.sid}`;
const sameSession = (a, b) => !!a && !!b && a.host === b.host && a.sid === b.sid;

function colorFor(id) {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return NAME_COLORS[hash % NAME_COLORS.length];
}

function timeOf(at) {
  try {
    return new Date(at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function mountChat(app, root) {
  const { send, net, topic } = app;
  root.innerHTML = TEMPLATE; // gabarit statique : aucun message ne passe par ici
  const $ = (selector) => root.querySelector(selector);
  const logNode = $('#chat-log');

  /** Participant inscrit sur cette page : { host, sid, pid, name } */
  let participant = null;
  /** Organisateur actif sur cette page : { host, sid, post(text, gif), remove(id) } */
  let organiser = null;
  let hidden = false;
  /** Historique affiché : { host, sid, rev, msgs } */
  let log = null;
  const windows = new Map(); // derniers historiques reçus, par tirage (même ceux qui ne sont pas le mien)
  /** Mes messages pas encore confirmés : { host, sid, pid, id, text, gif, at, sentAt, failed } */
  let outbox = [];
  let subscribed = false;
  let behindSince = 0;
  let lastSyncAt = 0;
  let stick = true; // la liste suit les nouveaux messages (on était tout en bas)
  let unread = 0;
  const baseTitle = document.title;

  /* ---------------- qui parle, dans quel tirage ---------------- */

  function session() {
    if (participant) return { host: participant.host, sid: participant.sid };
    if (organiser) return { host: organiser.host, sid: organiser.sid };
    return null;
  }

  const canModerate = () => !!organiser && sameSession(organiser, session());

  function refresh() {
    const s = session();
    if (s && !subscribed) {
      subscribed = true;
      net.subscribe([topic('c')]);
    }
    if (log && !sameSession(log, s)) {
      log = null;
      views.clear();
      logNode.replaceChildren();
      painted = false;
    }
    if (s && !log) log = windows.get(sessionKey(s)) || null;
    outbox = outbox.filter((o) => sameSession(o, s) && !!participant && o.pid === participant.pid);
    if (!s) {
      behindSince = 0;
      closeGifs();
    }
    paint();
  }

  /* ---------------- réception ---------------- */

  function ingest(raw) {
    const w = parseChat(raw);
    if (!w) return;
    const key = sessionKey(w);
    const known = windows.get(key);
    if (known && known.rev >= w.rev) return; // déjà vu, ou vieux paquet servi en retard par un relais
    windows.delete(key);
    windows.set(key, w);
    while (windows.size > 4) windows.delete(windows.keys().next().value);
    if (!sameSession(w, session())) return;
    const before = new Set(log ? log.msgs.map((m) => m.id) : []);
    const fresh = w.msgs.filter((m) => !before.has(m.id));
    log = w;
    behindSince = 0;
    const confirmed = new Set(w.msgs.map((m) => m.id));
    outbox = outbox.filter((o) => !confirmed.has(o.id));
    const fromOthers = fresh.filter((m) => !participant || m.pid !== participant.pid).length;
    if (fromOthers && before.size && document.hidden) {
      unread += fromOthers;
      paintTitle();
    }
    paint({ arrived: fromOthers > 0 });
  }

  function onMessage(path, msg) {
    if (path[0] === 'c' && path.length === 1) {
      if (msg) ingest(msg);
    } else if (path[0] === 'h' && path.length === 1) {
      // l'organisateur annonce la version de son historique : en retard, on la redemandera
      const state = parseState(msg);
      if (!state || state.crev === null || !sameSession(state, session())) return;
      const mine = log ? log.rev : -1;
      if (state.crev > mine) {
        if (!behindSince) behindSince = Date.now();
      } else {
        behindSince = 0;
      }
    }
  }

  /* ---------------- envoi ---------------- */

  function transmit(o) {
    o.sentAt = Date.now();
    send(`m/${o.pid}`, { t: 'say', pid: o.pid, host: o.host, sid: o.sid, id: o.id, text: o.text || undefined, gif: o.gif || undefined }, {});
  }

  /** Envoie un message (texte et/ou GIF). Renvoie true s'il est parti. */
  function submit(rawText, gif = null) {
    const s = session();
    if (!s) return false;
    const text = cleanText(rawText);
    if (!text && !gif) return false;
    if (participant) {
      if (outbox.filter((o) => !o.failed).length >= MAX_PENDING) {
        toast('Doucement, petit lutin : tes messages précédents partent encore 🦌');
        return false;
      }
      const o = { host: s.host, sid: s.sid, pid: participant.pid, id: randomId(12), text, gif, at: Date.now(), sentAt: 0, failed: false };
      outbox.push(o);
      transmit(o);
    } else if (organiser) {
      organiser.post(text, gif);
    }
    stick = true;
    paint();
    return true;
  }

  function retry(id) {
    const o = outbox.find((x) => x.id === id);
    if (!o) return;
    o.failed = false;
    o.at = Date.now();
    transmit(o);
    paint();
  }

  /* ---------------- affichage ---------------- */

  function paintTitle() {
    document.title = unread > 0 ? `(${unread}) ${baseTitle}` : baseTitle;
  }

  function gifNode(ref) {
    const info = gifInfo(ref);
    if (!info) return el('span', { class: 'msg-gif-missing', text: '🎞️ GIF' });
    const img = el('img', {
      class: info.pack ? 'msg-gif pack' : 'msg-gif',
      alt: info.alt,
      loading: 'lazy',
      decoding: 'async',
      referrerPolicy: 'no-referrer',
      attrs: info.w ? { width: String(info.w), height: String(info.h) } : {},
    });
    img.addEventListener('load', () => {
      img.classList.add('loaded');
      if (stick) scrollToEnd(true);
    });
    img.addEventListener('error', () => {
      img.replaceWith(el('span', { class: 'msg-gif-missing', text: '🎞️ GIF indisponible' }));
    });
    img.src = info.src; // adresse validée (collection du site, Giphy ou Tenor en https)
    return img;
  }

  /** Ligne sous la bulle : heure, état d'envoi, suppression (organisateur). */
  function fillMeta(meta, m, { pending, failed, moderate }) {
    const parts = [el('span', { text: timeOf(m.at) })];
    if (failed) {
      parts.push(el('span', { class: 'msg-state', text: ' · ⚠️ non envoyé · ' }));
      parts.push(el('button', { type: 'button', class: 'linklike msg-retry', text: 'Réessayer', onclick: () => retry(m.id) }));
    } else if (pending) {
      // n'apparaît que si l'envoi traîne : un message parti normalement ne clignote pas
      parts.push(el('span', { class: 'msg-state sending', text: ' · envoi…' }));
    }
    if (!pending && !failed && moderate) {
      parts.push(el('button', {
        type: 'button',
        class: 'msg-del',
        text: '✕',
        title: 'Supprimer ce message',
        attrs: { 'aria-label': 'Supprimer ce message' },
        onclick: () => {
          if (organiser) organiser.remove(m.id);
        },
      }));
    }
    meta.replaceChildren(...parts);
  }

  function whoNode(m) {
    return m.org
      ? el('div', { class: 'msg-who', text: '🎅 L\'organisateur' })
      : el('div', { class: 'msg-who', text: m.name, style: { color: colorFor(m.pid) } });
  }

  /**
   * Un nœud par message, gardé tant que le message est affiché : quand il passe de « en cours
   * d'envoi » à « envoyé », seuls sa classe et sa ligne d'état changent (pas de clignotement,
   * le GIF ne se recharge pas, l'animation d'arrivée ne se rejoue pas).
   */
  const views = new Map(); // id -> { node, who, meta, state }
  let painted = false; // l'historique déjà présent à l'ouverture apparaît sans animation

  function viewFor(item, showName, moderate) {
    const { m } = item;
    let view = views.get(m.id);
    if (!view) {
      const meta = el('div', { class: 'msg-meta' });
      const node = el('div', { dataset: m.org ? { id: m.id } : { id: m.id, pid: m.pid } }, meta);
      view = { node, who: null, bubble: null, content: null, meta, state: null };
      views.set(m.id, view);
      if (painted) {
        node.classList.add('enter');
        node.addEventListener('animationend', () => node.classList.remove('enter'), { once: true });
      }
    }
    // contenu de la bulle : ne change que si l'organisateur (dé)bloque l'auteur
    const content = `${m.blocked ? 1 : 0}|${m.text}|${m.gif || ''}`;
    if (content !== view.content) {
      view.content = content;
      const bubble = m.blocked
        ? el('div', { class: 'msg-bubble' }, el('p', { class: 'msg-text', text: m.text }), el('span', { class: 'msg-scream', attrs: { 'aria-hidden': 'true' }, text: '😱' }))
        : el('div', { class: 'msg-bubble' }, m.text ? el('p', { class: 'msg-text', text: m.text }) : null, m.gif ? gifNode(m.gif) : null);
      if (view.bubble) view.bubble.replaceWith(bubble);
      else view.node.insertBefore(bubble, view.meta);
      view.bubble = bubble;
      view.state = null;
    }
    const state = `${item.mine ? 'm' : ''}${item.pending ? 'p' : ''}${item.failed ? 'f' : ''}${showName ? 'n' : ''}${moderate ? 'x' : ''}`;
    if (state !== view.state) {
      view.state = state;
      const enter = view.node.classList.contains('enter');
      view.node.className = ['msg', item.mine && 'mine', m.org && 'org', m.blocked && 'blocked', item.pending && 'pending', item.failed && 'failed', enter && 'enter'].filter(Boolean).join(' ');
      if (showName && !view.who) {
        view.who = whoNode(m);
        view.node.prepend(view.who);
      } else if (!showName && view.who) {
        view.who.remove();
        view.who = null;
      }
      fillMeta(view.meta, m, { pending: item.pending, failed: item.failed, moderate });
    }
    return view.node;
  }

  /** Met la liste à jour en ne touchant qu'aux messages ajoutés, retirés ou modifiés. Renvoie le nombre d'ajouts. */
  function paintLog() {
    const items = [];
    const msgs = log ? log.msgs : [];
    for (const m of msgs) items.push({ m, mine: !!participant && m.pid === participant.pid && !m.org, pending: false, failed: false });
    for (const o of outbox) {
      items.push({ m: { id: o.id, pid: o.pid, name: participant ? participant.name : '', text: o.text, gif: o.gif, at: o.at }, mine: true, pending: !o.failed, failed: o.failed });
    }
    const moderate = canModerate();
    const before = views.size;
    const next = [];
    let prev = null;
    for (const item of items) {
      const author = item.m.org ? 'org' : item.m.pid;
      const showName = !item.mine && (!prev || prev.author !== author || item.m.at - prev.at > GROUP_MS);
      prev = { author, at: item.m.at };
      next.push(viewFor(item, showName, moderate));
    }
    const wanted = new Set(items.map((item) => item.m.id));
    let removed = 0;
    for (const [id, view] of views) {
      if (!wanted.has(id)) {
        views.delete(id);
        view.node.remove();
        removed++;
      }
    }
    const added = views.size - (before - removed);
    if (!next.length) {
      if (!logNode.querySelector('.chat-empty')) logNode.replaceChildren(el('p', { class: 'chat-empty', text: 'Aucun message pour l\'instant. Dis bonjour à tout le monde ! 👋' }));
      painted = true;
      return 0;
    }
    const empty = logNode.querySelector('.chat-empty');
    if (empty) empty.remove();
    // insertions à leur place, sans détacher les nœuds déjà en place
    let cursor = logNode.firstChild;
    for (const node of next) {
      if (cursor === node) {
        cursor = cursor.nextSibling;
      } else {
        logNode.insertBefore(node, cursor);
      }
    }
    painted = true;
    return added;
  }

  const reduceMotion = () => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  };
  let autoScrollUntil = 0;

  function scrollToEnd(smooth = false) {
    $('#chat-jump').hidden = true;
    const top = logNode.scrollHeight;
    if (smooth && !reduceMotion() && typeof logNode.scrollTo === 'function') {
      autoScrollUntil = Date.now() + 600; // pendant le défilement animé, on reste « collé » en bas
      logNode.scrollTo({ top, behavior: 'smooth' });
    } else {
      logNode.scrollTop = top;
    }
  }

  function paint({ arrived = false } = {}) {
    const s = session();
    const show = !!s && !hidden;
    $('#chat').hidden = !show;
    if (!show) return;
    $('#chat').classList.toggle('moderating', canModerate());
    const wasStuck = stick;
    const wasPainted = painted && logNode.clientHeight > 0;
    const added = paintLog();
    if (wasStuck) scrollToEnd(wasPainted && added > 0);
    else if (arrived) $('#chat-jump').hidden = false;
    const note = $('#chat-note');
    if (!participant && organiser) {
      note.hidden = false;
      note.textContent = 'Tu n\'es pas inscrit au tirage : tes messages s\'affichent au nom de « l\'organisateur ». Supprime un message avec ✕ ; appuie longtemps sur un prénom pour le mettre sur la liste noire du chat.';
    } else if (canModerate()) {
      note.hidden = false;
      note.textContent = 'Organisateur : supprime un message avec ✕ ; appuie longtemps sur un prénom pour le mettre sur la liste noire du chat (ou l\'en sortir).';
    } else {
      note.hidden = true;
    }
  }

  /* ---------------- GIF ---------------- */

  let gridFilled = false;

  function openGifs() {
    if (!gridFilled) {
      gridFilled = true;
      const grid = $('#chat-gif-grid');
      for (const item of GIF_PACK) {
        const info = gifInfo(`p:${item.id}`);
        grid.appendChild(el(
          'button',
          {
            type: 'button',
            class: 'chat-gif-pick',
            attrs: { 'aria-label': `Envoyer le GIF : ${item.alt}` },
            onclick: () => {
              if (submit('', `p:${item.id}`)) closeGifs();
            },
          },
          el('img', { src: info.src, alt: '', loading: 'lazy', decoding: 'async', attrs: { width: '240', height: '180' } }),
        ));
      }
    }
    $('#chat-gifs').hidden = false;
    $('#chat-gif-btn').setAttribute('aria-expanded', 'true');
    $('#chat-gif-btn').classList.add('on');
  }

  function closeGifs() {
    $('#chat-gifs').hidden = true;
    $('#chat-gif-btn').setAttribute('aria-expanded', 'false');
    $('#chat-gif-btn').classList.remove('on');
    $('#chat-gif-error').hidden = true;
  }

  /* ---------------- événements ---------------- */

  $('#chat-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = $('#chat-input');
    if (submit(input.value)) input.value = '';
    input.focus();
  });
  $('#chat-gif-btn').addEventListener('click', () => {
    if ($('#chat-gifs').hidden) openGifs();
    else closeGifs();
  });
  $('#chat-gif-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = $('#chat-gif-input');
    const error = $('#chat-gif-error');
    const gif = gifFromInput(input.value);
    if (!gif) {
      error.textContent = input.value.trim()
        ? 'Lien non reconnu : colle l\'adresse d\'une page Giphy (giphy.com/gifs/…) ou d\'une image GIF de Giphy ou Tenor.'
        : 'Colle d\'abord le lien d\'un GIF 🙂';
      error.hidden = false;
      return;
    }
    if (submit('', gif)) {
      input.value = '';
      closeGifs();
    }
  });
  $('#chat-gif-input').addEventListener('input', () => {
    $('#chat-gif-error').hidden = true;
  });
  $('#chat-jump').addEventListener('click', () => {
    stick = true;
    scrollToEnd();
  });
  logNode.addEventListener('scroll', () => {
    if (Date.now() < autoScrollUntil) return; // notre propre défilement animé, pas l'utilisateur
    stick = logNode.scrollHeight - logNode.scrollTop - logNode.clientHeight < 40;
    if (stick) $('#chat-jump').hidden = true;
  }, { passive: true });
  /* Liste noire (organisateur) : appui long sur un prénom ou une bulle, ou clic droit. */

  const LONG_PRESS_MS = 550;
  let press = null;

  function cancelPress() {
    if (!press) return;
    clearTimeout(press.timer);
    press.node.classList.remove('pressing');
    press = null;
  }

  async function askBlock(pid) {
    if (!canModerate() || !organiser.block || !log) return;
    const msgs = log.msgs.filter((m) => m.pid === pid);
    if (!msgs.length) return;
    const name = msgs[msgs.length - 1].name;
    const blocked = msgs.some((m) => m.blocked);
    try {
      if (navigator.vibrate) navigator.vibrate(30);
    } catch { /* pas de vibreur */ }
    const ok = await confirmDialog(blocked
      ? { title: 'Sortir de la liste noire ?', text: `${name} retrouve la parole : ses vrais messages réapparaissent pour tout le monde.`, ok: 'Débloquer' }
      : { title: 'Liste noire 😱', text: `Tous les messages de ${name}, même ceux déjà écrits, seront remplacés pour tout le monde par « ${name} est bloqué(e) parce que ses propos sont limités. »`, ok: 'Bloquer 😱', danger: true });
    if (ok && canModerate() && organiser.block) organiser.block(pid);
  }

  function pressTarget(event) {
    if (!canModerate()) return null;
    const hit = event.target.closest && event.target.closest('.msg-who, .msg-bubble');
    const node = hit && hit.closest('.msg');
    return node && node.dataset.pid && !node.classList.contains('pending') && !node.classList.contains('failed') ? node : null;
  }

  logNode.addEventListener('pointerdown', (event) => {
    cancelPress();
    if (event.button > 0) return;
    const node = pressTarget(event);
    if (!node) return;
    node.classList.add('pressing');
    press = {
      node,
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        const pid = node.dataset.pid;
        cancelPress();
        askBlock(pid);
      }, LONG_PRESS_MS),
    };
  });
  logNode.addEventListener('pointermove', (event) => {
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancelPress();
  });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'scroll']) logNode.addEventListener(type, cancelPress, { passive: true });
  logNode.addEventListener('contextmenu', (event) => {
    const node = pressTarget(event);
    if (!node) return;
    event.preventDefault(); // clic droit (ordinateur) ou menu de l'appui long (téléphone)
    if (press) return; // l'appui long s'en charge
    askBlock(node.dataset.pid);
  });

  for (const type of ['wheel', 'touchstart', 'keydown']) {
    logNode.addEventListener(type, () => {
      autoScrollUntil = 0;
    }, { passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && unread) {
      unread = 0;
      paintTitle();
    }
  });

  setInterval(() => {
    const now = Date.now();
    let dirty = false;
    for (const o of outbox) {
      if (o.failed) continue;
      if (now - o.at > GIVE_UP_MS) {
        o.failed = true;
        dirty = true;
      } else if (now - o.sentAt > RESEND_MS) {
        transmit(o); // l'organisateur ne l'a pas (encore) rangé : on insiste (il ignore les doublons)
      }
    }
    if (behindSince && now - behindSince > SYNC_AFTER_MS && now - lastSyncAt > 2 * SYNC_AFTER_MS) {
      lastSyncAt = now;
      send('q', { t: 'sync' }, {});
    }
    if (dirty) paint();
  }, 1000);

  app.addRole({ onMessage });

  return {
    /** Le participant de cette page est inscrit (ou plus : null). */
    setParticipant(next) {
      const same = participant && next && participant.pid === next.pid && participant.name === next.name && sameSession(participant, next);
      if (same || (!participant && !next)) return;
      participant = next ? { host: next.host, sid: next.sid, pid: next.pid, name: next.name } : null;
      refresh();
    },
    /** L'organisateur de cette page est actif (ou plus : null). */
    setOrganiser(next) {
      const same = organiser && next && sameSession(organiser, next);
      if (same || (!organiser && !next)) return;
      organiser = next ? { host: next.host, sid: next.sid, post: next.post, remove: next.remove, block: next.block } : null;
      refresh();
    },
    /** Masque le chat (pendant l'animation du tirage). */
    setHidden(value) {
      if (hidden === !!value) return;
      hidden = !!value;
      paint();
    },
    /** L'organisateur de cette page remet directement son historique (sans attendre les relais). */
    ingest(msg) {
      ingest({ v: PROTOCOL, ...msg });
    },
  };
}
