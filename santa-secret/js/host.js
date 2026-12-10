// Santa Secret — le rôle « organisateur » : il détient la liste, lance le tirage, exporte, réinitialise.
// GitHub Pages ne stocke rien : toutes les données vivent dans le navigateur de l'organisateur.
import {
  randomId, newIdentity, pairKey, sealResult, drawPairs, isValidDraw, nameKey, cleanName,
  parseState, parseJoin, parseSay, compareAuthority, formatExport, isId, isPublicKey, isValidName, MAX_PLAYERS,
  cleanChatEntry, chatWindow, CHAT_KEEP, formatExportHtml, lookersText, MAX_LOOKERS,
} from './core.js?v=20261210-1133';
import { inviteUrl, VERSION } from './config.js?v=20261210-1133';
import { sound } from './fx.js?v=20261210-1133';
import { el, showView, toast, confirmDialog, copyText, saveTextFile, keepAwake } from './ui.js?v=20261210-1133';
import qrcode from '../lib/qrcode.mjs?v=20261210-1133';

const VIEWS = `
  <section class="card view" id="a-boot">
    <h3 class="center">On installe l'atelier<span class="dots" aria-hidden="true"></span></h3>
    <p class="center muted" id="boot-text">Connexion en cours, une petite seconde.</p>
  </section>

  <section class="card view" id="a-locked" hidden>
    <h3 class="center" id="locked-title">Déjà ouvert dans un autre onglet</h3>
    <p class="center" id="locked-text"></p>
    <div class="stack">
      <button type="button" class="btn ghost" id="locked-steal">Utiliser cet onglet à la place</button>
    </div>
  </section>

  <section class="card view" id="a-conflict" hidden>
    <h3 class="center" id="conflict-title">Un tirage existe déjà</h3>
    <p class="center" id="conflict-text"></p>
    <p class="center muted small" id="conflict-mine" hidden></p>
    <div class="stack">
      <button type="button" class="btn green" id="conflict-guest">🎁 Je veux juste participer</button>
      <button type="button" class="btn ghost" id="conflict-retry">🔄 Vérifier à nouveau</button>
      <button type="button" class="btn ghost" id="conflict-resume" hidden>↩️ Reprendre mon tirage ici</button>
      <button type="button" class="btn ghost" id="conflict-export" hidden>📄 Exporter mon tirage (.txt)</button>
      <button type="button" class="btn ghost" id="conflict-export-html" hidden>🌐 Exporter mon tirage (.html)</button>
    </div>
    <p class="center muted small" style="margin-top:14px">Un seul organisateur à la fois : pour gérer ce tirage, retourne sur l'appareil qui l'a lancé.</p>
    <p class="center"><button type="button" class="linklike" id="conflict-takeover">Organiser un nouveau tirage ici…</button></p>
  </section>

  <div class="view" id="a-main" hidden>
    <section class="card">
      <div class="status-line"><span class="status wait" id="host-status" role="status"><span class="dot"></span><span class="label">Connexion…</span></span></div>
      <div id="host-notes"></div>

      <h3><span class="step-num">1</span>Invite tout le monde</h3>
      <p class="muted small">Envoie ce lien (ou montre le QR code). Chacun entre son prénom sur son téléphone.</p>
      <div class="invite-row">
        <div class="invite-link" id="invite-link" tabindex="0"></div>
        <button type="button" class="btn green sm" id="copy-btn">Copier</button>
        <button type="button" class="btn ghost sm" id="share-btn" hidden>Partager</button>
      </div>
      <div class="qr-wrap"><div class="qr" id="qr" role="img" aria-label="QR code du lien d'invitation"></div></div>
    </section>

    <section class="card">
      <h3><span class="step-num">2</span><span id="roster-title">Les participants</span></h3>
      <p class="muted small" id="roster-hint"></p>
      <p class="muted small lookers" id="roster-lookers" role="status" hidden></p>
      <div id="claims"></div>
      <div class="empty" id="roster-empty">Personne pour l'instant… partage le lien ! 🦌</div>
      <ul class="roster" id="roster" aria-label="Participants inscrits"></ul>
    </section>

    <section class="card">
      <h3><span class="step-num">3</span>Le tirage au sort</h3>

      <div id="lobby-actions" class="stack">
        <p class="muted small" id="draw-hint"></p>
        <button type="button" class="btn" id="draw-btn" disabled>🎲 Lancer le tirage au sort</button>
      </div>

      <div id="drawn-actions" class="stack" hidden>
        <div class="banner ok" id="drawn-banner" role="status"></div>
        <div class="banner" id="export-nudge" role="status" hidden>💾 Exporte le fichier maintenant et garde-le de côté : le tirage n'est conservé que dans ce navigateur, qui peut l'oublier d'ici Noël.</div>
        <button type="button" class="btn green" id="export-btn">📄 Exporter les résultats (.txt)</button>
        <button type="button" class="btn green" id="export-html-btn">🌐 Exporter en page web (.html)</button>
        <button type="button" class="btn ghost" id="redraw-btn">🔁 Refaire le tirage</button>
      </div>

      <hr class="divider">
      <button type="button" class="btn ghost" id="chat-clear-btn">🧹 Vider le chat</button>
      <button type="button" class="btn danger-ghost" id="reset-btn" style="margin-top:12px">🗑️ Tout réinitialiser</button>
      <p class="center muted small" id="net-detail" style="margin:12px 0 0"></p>
    </section>
  </div>
`;

const STALE_PRESENCE_MS = 7 * 24 * 3600 * 1000; // une fiche conservée plus vieille que ça est ignorée
const OLD_SESSION_MS = 36 * 3600 * 1000; // au-delà, on rappelle à l'organisateur de quand date son tirage
const AWAKE_LOBBY_MS = 30 * 60 * 1000;
const AWAKE_DRAWN_MS = 10 * 60 * 1000;
const CHAT_BURST = 5; // messages au plus par participant…
const CHAT_BURST_MS = 10000; // …sur cette durée (au-delà, ils attendent un peu : le participant insiste)

export function mountHost(app, root, { chat = null } = {}) {
  const { cfg, store, net, send, topic } = app;
  const T = cfg.timing;
  const KEY = `santa-secret:v1:${cfg.room}:hote`;
  const TAB_KEY = `${KEY}:onglet`;
  const GUEST_KEY = `santa-secret:v1:${cfg.room}:moi`; // inscription du bloc participant de cette page
  const LOCK = `santa-secret:hote:${cfg.room}`;
  const INST = randomId(8); // change à chaque chargement de cette page

  root.innerHTML = VIEWS; // gabarit statique : aucune donnée saisie ne passe par ici
  const $ = (selector) => root.querySelector(selector);

  /** 'locked' | 'probing' | 'conflict' | 'active' */
  let status = 'probing';
  /** État de l'organisateur (persisté). */
  let H = null;
  let netUp = 0;
  let downSince = Date.now();
  let started = false;
  let lockLost = false;
  let lockQueued = false;
  let probeTimer = 0;
  let probeFirstUp = 0;
  let probeLastUp = 0;
  let stateTimer = 0;
  let lastStateAt = 0;
  let superseded = false;
  let oldSessionAt = 0;
  let activityAt = Date.now();
  // Ce qu'on a entendu d'autres organisateurs
  const heard = { maxEra: 0, live: false, worth: false };
  const claims = new Map(); // demandes de reprise d'un prénom, en attente de la réponse de l'organisateur
  // Inscriptions entendues pendant l'écoute initiale (notamment les fiches conservées par les
  // relais, qui ne sont servies qu'une fois, à la connexion) : on les traitera une fois actif.
  const waitingJoins = new Map();
  const pairKeys = new Map(); // pid -> clé AES partagée
  const lastResend = new Map(); // pid -> horodatage du dernier renvoi de résultat
  const chatRate = new Map(); // pid -> horodatages de ses derniers messages
  let chatTimer = 0;
  let lastChatAt = 0;
  let working = false;
  const lookers = new Map(); // visiteur sans prénom -> dernier signe de vie
  let lookShown = 0;

  /* ---------------- stockage ---------------- */

  function load() {
    oldSessionAt = 0;
    const raw = store.get(KEY);
    if (!raw || raw.v !== 1 || !isId(raw.hostId) || !isId(raw.sid) || !isPublicKey(raw.pub)) return null;
    if (!raw.priv || typeof raw.priv !== 'object' || typeof raw.priv.d !== 'string') return null;
    if (!Number.isSafeInteger(raw.era) || !Number.isSafeInteger(raw.seq) || !Number.isSafeInteger(raw.round)) return null;
    const players = [];
    const ids = new Set();
    for (const p of Array.isArray(raw.players) ? raw.players.slice(0, MAX_PLAYERS) : []) {
      if (!p || !isId(p.id) || ids.has(p.id) || !isPublicKey(p.pub) || !isValidName(cleanName(p.name))) continue;
      ids.add(p.id);
      players.push({ id: p.id, name: cleanName(p.name), pub: p.pub, got: Number.isSafeInteger(p.got) ? p.got : null, seen: 0 });
    }
    let phase = raw.phase === 'drawn' ? 'drawn' : 'lobby';
    let pairs = Array.isArray(raw.pairs) ? raw.pairs.filter((x) => x && isId(x.from) && isId(x.to)).map((x) => ({ from: x.from, to: x.to })) : [];
    if (phase === 'drawn' && !isValidDraw(players.map((p) => p.id), pairs)) {
      // données incohérentes : on revient prudemment à la salle d'attente
      phase = 'lobby';
      pairs = [];
    }
    if (phase === 'lobby') pairs = [];
    const touchedAt = Number.isSafeInteger(raw.touchedAt) ? raw.touchedAt : 0;
    if (touchedAt > 0 && Date.now() - touchedAt > OLD_SESSION_MS && (players.length > 0 || phase === 'drawn')) oldSessionAt = touchedAt;
    return {
      v: 1,
      hostId: raw.hostId,
      pub: raw.pub,
      priv: raw.priv,
      era: raw.era,
      seq: raw.seq,
      sid: raw.sid,
      phase,
      round: raw.round,
      players,
      removed: Array.isArray(raw.removed) ? raw.removed.filter(isId).slice(-200) : [],
      pairs,
      drawnAt: Number.isSafeInteger(raw.drawnAt) ? raw.drawnAt : 0,
      exported: raw.exported === true && phase === 'drawn',
      touchedAt,
      chat: Array.isArray(raw.chat) ? raw.chat.slice(-CHAT_KEEP).map(cleanChatEntry).filter(Boolean) : [],
      chatRev: Number.isSafeInteger(raw.chatRev) && raw.chatRev >= 0 ? raw.chatRev : 0,
      blocked: Array.isArray(raw.blocked) ? raw.blocked.filter((pid) => isId(pid) && ids.has(pid)) : [],
    };
  }

  function save() {
    if (!H) return;
    H.touchedAt = Date.now();
    store.set(KEY, H);
  }

  const player = (pid) => (H ? H.players.find((p) => p.id === pid) : undefined);

  /** Identifiant, dans la liste, du participant inscrit depuis CE navigateur (l'organisateur qui joue). */
  function myPlayerId() {
    const mine = store.get(GUEST_KEY);
    return mine && isId(mine.pid) && player(mine.pid) ? mine.pid : null;
  }
  const isOnline = (p) => p.seen > 0 && Date.now() - p.seen < T.playerSilence;

  /* ---------------- session ---------------- */

  async function createSession() {
    const identity = await newIdentity();
    H = {
      v: 1,
      hostId: randomId(10),
      pub: identity.pub,
      priv: identity.priv,
      era: Math.max(Date.now(), heard.maxEra + 1),
      seq: 0,
      sid: randomId(10),
      phase: 'lobby',
      round: 0,
      players: [],
      removed: [],
      pairs: [],
      drawnAt: 0,
      exported: false,
      touchedAt: 0,
      chat: [],
      chatRev: 0,
      blocked: [],
    };
    oldSessionAt = 0;
    pairKeys.clear();
    claims.clear();
    lastResend.clear();
    chatRate.clear();
    save();
  }

  function activate() {
    status = 'active';
    superseded = false;
    clearTimeout(probeTimer);
    probeTimer = 0;
    const waiting = Array.from(waitingJoins.values());
    waitingJoins.clear();
    // une inscription entendue il y a un moment ne prouve plus que son auteur est en ligne
    for (const [join, retained, heardAt] of waiting) onJoin(join, retained || Date.now() - heardAt > 10000);
    publishState();
    publishChat();
    if (H.phase === 'drawn') publishAllResults();
    paint();
  }

  /** Un autre organisateur, plus récent, existe : on se met en retrait (sans rien effacer). */
  function yieldTo() {
    if (status === 'conflict' || status === 'locked') return;
    status = 'conflict';
    superseded = !!H;
    clearTimeout(probeTimer);
    probeTimer = 0;
    paint();
  }

  function noteForeign(host, era, { live, worth }) {
    if (era > heard.maxEra) heard.maxEra = era;
    if (live) heard.live = true;
    if (worth) heard.worth = true;
    if (H && compareAuthority({ host, era, seq: 0 }, { host: H.hostId, era: H.era, seq: 0 }) > 0) {
      if (status === 'active') yieldTo();
      else superseded = true;
    }
  }

  /** Fin de l'écoute initiale. */
  function decide() {
    if (status !== 'probing') return;
    if (H) {
      if (superseded) yieldTo();
      else activate();
      return;
    }
    if (heard.live || heard.worth) {
      yieldTo();
      return;
    }
    createSession().then(activate, (error) => {
      console.error(error);
      status = 'conflict';
      paint();
    });
  }

  function startProbe() {
    status = 'probing';
    heard.live = false;
    heard.worth = false;
    superseded = false;
    clearTimeout(probeTimer);
    probeTimer = 0;
    probeFirstUp = 0;
    paint();
    if (netUp > 0) {
      send('q', { t: 'who' }, {});
      probeFirstUp = Date.now();
      probeLastUp = probeFirstUp;
      armProbe();
    }
  }

  /**
   * (Ré)arme la fin de l'écoute : chaque relais a droit à son délai d'écoute après sa connexion.
   * Et la toute première fois sur cet appareil (rien en mémoire), démarrer un tirage écraserait
   * celui d'un autre organisateur : on laisse donc aussi leur chance aux relais les plus lents.
   */
  function armProbe() {
    if (status !== 'probing' || !probeFirstUp) return;
    clearTimeout(probeTimer);
    let at = probeLastUp + T.probe;
    if (!H && netUp < net.total) at = Math.max(at, probeFirstUp + T.probeSlow);
    probeTimer = setTimeout(() => {
      probeTimer = 0;
      if (status !== 'probing') return;
      if (netUp === 0) {
        probeFirstUp = 0; // plus aucun relais : on recommencera l'écoute à la reconnexion
        paint();
        return;
      }
      decide();
    }, Math.max(0, at - Date.now()));
  }

  async function takeOver() {
    if (working) return;
    working = true;
    try {
      await createSession();
      activate();
    } finally {
      working = false;
    }
  }

  /** Mon tirage (mis en retrait) redevient le tirage officiel : il passe devant celui de l'autre appareil. */
  function resumeMine() {
    if (!H || status !== 'conflict') return;
    H.era = Math.max(Date.now(), heard.maxEra + 1);
    save();
    activate();
  }

  /* ---------------- réseau : émission ---------------- */

  function stateMessage() {
    return {
      t: 'state',
      host: H.hostId,
      era: H.era,
      seq: H.seq,
      sid: H.sid,
      phase: H.phase,
      round: H.round,
      hpub: H.pub,
      inst: INST,
      crev: H.chatRev,
      look: lookCount(),
      players: H.players.map((p) => ({ id: p.id, name: p.name })),
    };
  }

  function publishState({ only = null } = {}) {
    if (status !== 'active' || !H) return;
    H.seq += 1;
    save();
    if (only === null) lastStateAt = Date.now();
    send('h', stateMessage(), { retain: true, only });
  }

  /** Répond aux « bonjour » des participants : tout de suite, sauf si on vient déjà de publier. */
  function requestState() {
    if (stateTimer || status !== 'active') return;
    const wait = 300 - (Date.now() - lastStateAt);
    if (wait <= 0) {
      publishState();
      return;
    }
    stateTimer = setTimeout(() => {
      stateTimer = 0;
      publishState();
    }, wait);
  }

  function nack(pid, reason) {
    if (status !== 'active') return;
    send(`d/${pid}`, { t: 'nack', host: H.hostId, sid: H.sid, pid, reason }, {});
  }

  /** Refuse une inscription. Si elle venait d'une fiche conservée (page peut-être fermée), on efface la fiche. */
  function reject(pid, reason, retained) {
    nack(pid, reason);
    if (retained) clearRetained([pid], { results: false, presence: true });
  }

  async function keyFor(p) {
    let key = pairKeys.get(p.id);
    if (!key) {
      key = await pairKey(H.priv, p.pub, H.pub, p.pub);
      pairKeys.set(p.id, key);
    }
    return key;
  }

  async function resultMessage(p) {
    const pair = H.pairs.find((x) => x.from === p.id);
    const target = pair && player(pair.to);
    if (!target) return null;
    const ctx = { sid: H.sid, round: H.round, pid: p.id };
    const box = await sealResult(await keyFor(p), ctx, { to: target.name, toId: target.id });
    return { t: 'result', host: H.hostId, sid: H.sid, round: H.round, pid: p.id, box };
  }

  async function publishResult(p, { only = null } = {}) {
    if (status !== 'active' || H.phase !== 'drawn') return;
    const sid = H.sid;
    const round = H.round;
    try {
      const msg = await resultMessage(p);
      if (!msg || status !== 'active' || H.sid !== sid || H.round !== round || H.phase !== 'drawn') return;
      await send(`r/${p.id}`, msg, { retain: true, only });
    } catch (error) {
      console.error(error);
    }
  }

  async function publishAllResults({ only = null } = {}) {
    if (status !== 'active' || H.phase !== 'drawn') return;
    const sid = H.sid;
    const round = H.round;
    // on prépare tout d'abord, pour que tout le monde reçoive son tirage au même instant
    const prepared = [];
    for (const p of H.players.slice()) {
      try {
        const msg = await resultMessage(p);
        if (msg) prepared.push([p.id, msg]);
      } catch (error) {
        console.error(error);
      }
    }
    if (status !== 'active' || H.sid !== sid || H.round !== round || H.phase !== 'drawn') return;
    await Promise.all(prepared.map(([pid, msg]) => send(`r/${pid}`, msg, { retain: true, only })));
  }

  function clearRetained(pids, { results = true, presence = false } = {}) {
    for (const pid of pids) {
      if (results) send(`r/${pid}`, null, { retain: true });
      if (presence) send(`p/${pid}`, null, { retain: true });
    }
  }

  /* ---------------- chat ---------------- */

  function chatMessage() {
    return { t: 'chat', host: H.hostId, sid: H.sid, rev: H.chatRev, msgs: chatWindow(H.chat, new Set(H.blocked)) };
  }

  /** Republie les derniers messages (conservés par les relais pour ceux qui arrivent). */
  function publishChat({ only = null } = {}) {
    if (status !== 'active' || !H) return;
    const msg = chatMessage();
    if (only === null) {
      lastChatAt = Date.now();
      if (chat) chat.ingest(msg); // le chat de cette page n'attend pas l'écho des relais
    }
    send('c', msg, { retain: true, only });
  }

  /** Republie bientôt (regroupe les messages arrivés presque en même temps). */
  function scheduleChat(delay = 30) {
    if (chatTimer) return;
    chatTimer = setTimeout(() => {
      chatTimer = 0;
      publishChat();
    }, Math.max(0, delay));
  }

  /** Un participant redemande l'historique : au plus une fois par seconde. */
  function requestChat() {
    if (status !== 'active') return;
    scheduleChat(1000 - (Date.now() - lastChatAt));
  }

  function addChat(entry) {
    const clean = cleanChatEntry(entry);
    if (!clean) return;
    H.chat.push(clean);
    if (H.chat.length > CHAT_KEEP) H.chat.splice(0, H.chat.length - CHAT_KEEP);
    H.chatRev += 1;
    save();
    scheduleChat();
    paintChatAdmin();
  }

  function onSay(say) {
    if (status !== 'active' || !say || say.host !== H.hostId || say.sid !== H.sid) return;
    const p = player(say.pid);
    if (!p) return; // seuls les participants inscrits à ce tirage écrivent
    const now = Date.now();
    p.seen = now;
    if (H.chat.some((m) => m.id === say.id)) {
      requestChat(); // déjà rangé : son auteur n'a pas vu passer l'historique, on le renvoie
      return;
    }
    const recent = (chatRate.get(p.id) || []).filter((t) => now - t < CHAT_BURST_MS);
    if (recent.length >= CHAT_BURST) {
      chatRate.set(p.id, recent);
      return;
    }
    recent.push(now);
    chatRate.set(p.id, recent);
    addChat({ id: say.id, pid: p.id, name: p.name, text: say.text, gif: say.gif, at: now });
  }

  /** L'organisateur écrit sans être inscrit : il signe « l'organisateur ». */
  function postAsOrganiser(text, gif) {
    if (status !== 'active') return;
    addChat({ id: randomId(12), org: true, text, gif, at: Date.now() });
  }

  function removeChat(id) {
    if (status !== 'active') return;
    const before = H.chat.length;
    H.chat = H.chat.filter((m) => m.id !== id);
    if (H.chat.length === before) return;
    H.chatRev += 1;
    save();
    publishChat();
    paintChatAdmin();
  }

  /** Liste noire du chat (pour rire) : tous les messages de ce participant sont remplacés. */
  function toggleBlocked(pid) {
    const p = player(pid);
    if (status !== 'active' || !p) return;
    const on = !H.blocked.includes(pid);
    H.blocked = on ? H.blocked.concat(pid) : H.blocked.filter((x) => x !== pid);
    H.chatRev += 1;
    save();
    publishChat();
    paint();
    toast(on ? `${p.name} est sur la liste noire du chat 😱` : `${p.name} peut de nouveau parler librement 🙂`);
  }

  async function clearChat() {
    if (status !== 'active' || !H.chat.length) return;
    const ok = await confirmDialog({
      title: 'Vider le chat ?',
      text: 'Tous les messages sont effacés, pour tout le monde. La liste et le tirage ne changent pas.',
      ok: 'Vider le chat',
      danger: true,
    });
    if (!ok || status !== 'active') return;
    H.chat = [];
    H.chatRev += 1;
    save();
    publishChat();
    paintChatAdmin();
    toast('Chat vidé 🧹');
  }

  /* ---------------- visiteurs sans prénom ---------------- */

  function lookCount() {
    const now = Date.now();
    for (const [vid, at] of lookers) {
      if (now - at > T.lookSilence) lookers.delete(vid);
    }
    return lookers.size;
  }

  function onLook(msg) {
    if (!isId(msg.vid)) return;
    if (msg.off) lookers.delete(msg.vid);
    else if (lookers.has(msg.vid) || lookers.size < MAX_LOOKERS) lookers.set(msg.vid, Date.now());
    refreshLookers();
  }

  /** Met à jour l'affichage, et prévient les participants si le nombre a changé. */
  function refreshLookers() {
    const n = lookCount();
    if (n === lookShown) return;
    lookShown = n;
    if (status === 'active') {
      paintLookers();
      requestState();
    }
  }

  function paintLookers() {
    const node = $('#roster-lookers');
    const text = lookersText(lookShown);
    node.hidden = !text;
    node.textContent = text;
  }

  /* ---------------- réseau : réception ---------------- */

  async function onMessage(path, msg, meta) {
    const [kind, id] = path;
    if (status === 'locked') return;
    if (kind === 'h' && path.length === 1) {
      const state = parseState(msg);
      if (!state || (H && state.host === H.hostId)) return;
      noteForeign(state.host, state.era, {
        live: !meta.retain,
        worth: state.players.length > 0 || state.phase === 'drawn',
      });
    } else if (kind === 'q' && path.length === 1) {
      if (msg && (msg.t === 'hello' || msg.t === 'who')) requestState();
      else if (msg && msg.t === 'look') onLook(msg);
      else if (msg && msg.t === 'sync') requestChat();
    } else if (kind === 'm' && path.length === 2 && isId(id)) {
      const say = parseSay(msg);
      if (say && say.pid === id) onSay(say);
    } else if (kind === 'p' && path.length === 2 && isId(id)) {
      if (!msg) return; // fiche effacée
      if (msg.t === 'leave') {
        if (msg.pid === id) onLeave(id);
      } else {
        const join = parseJoin(msg);
        if (join && join.pid === id) onJoin(join, !!meta.retain);
      }
    }
  }

  function onLeave(pid) {
    if (status !== 'active' || H.phase !== 'lobby') {
      claims.delete(pid);
      if (status === 'active') paint();
      return;
    }
    const index = H.players.findIndex((p) => p.id === pid);
    if (index < 0) return;
    H.players.splice(index, 1);
    pairKeys.delete(pid);
    save();
    publishState();
    paint();
  }

  /**
   * @param {object} join  fiche de présence d'un participant
   * @param {boolean} retained  vrai si c'est une fiche conservée par un relais (elle date d'avant
   *   notre connexion : son auteur n'est peut-être plus là)
   */
  function onJoin(join, retained) {
    const foreign = join.sid !== null && H && (join.host !== H.hostId || join.sid !== H.sid);
    if (join.sid !== null && (!H || join.host !== H.hostId)) {
      // ce participant est inscrit (ou a vu) chez un autre organisateur
      noteForeign(join.host, join.era, { live: false, worth: true });
    }
    if (status !== 'active') {
      if (status !== 'locked' && (waitingJoins.has(join.pid) || waitingJoins.size < 200)) waitingJoins.set(join.pid, [join, retained, Date.now()]);
      return;
    }
    if (foreign) {
      // Il suit un autre tirage (ou un ancien). En direct : on lui renvoie l'état courant.
      // Fiche conservée : c'est un vestige, on l'efface ; s'il est encore là, il se re-signalera.
      if (retained) clearRetained([join.pid], { results: false, presence: true });
      else requestState();
      return;
    }

    const known = player(join.pid);
    if (known) {
      if (H.phase === 'drawn' && join.got === H.round && known.got !== H.round) {
        known.got = H.round;
        save();
        if (retained) paint();
      }
      if (retained) return; // une vieille fiche ne prouve pas qu'il est en ligne
      const wasOnline = isOnline(known);
      known.seen = Date.now();
      if (H.phase === 'drawn' && known.got !== H.round) {
        const last = lastResend.get(known.id) || 0;
        if (Date.now() - last > 2500) {
          lastResend.set(known.id, Date.now());
          publishResult(known); // il n'a pas (encore) reçu son tirage : on le renvoie
        }
      }
      if (!wasOnline || known.got === H.round) paint();
      return;
    }

    if (retained && join.at !== null && Date.now() - join.at > STALE_PRESENCE_MS) {
      // inscription oubliée sur un relais depuis longtemps (un tirage précédent, l'an dernier…)
      clearRetained([join.pid], { results: false, presence: true });
      return;
    }

    if (H.removed.includes(join.pid)) {
      reject(join.pid, claims.has(join.pid) ? 'refused' : 'removed', retained);
      return;
    }

    const twin = H.players.find((p) => nameKey(p.name) === nameKey(join.name));

    if (twin && join.claim) {
      // « C'est moi, sur un autre appareil » : avant comme après le tirage, c'est l'organisateur
      // qui confirme. Sinon n'importe qui pourrait prendre la place (et le tirage) d'un autre.
      const pending = claims.get(join.pid);
      if (!pending || pending.target !== twin.id) {
        claims.set(join.pid, { pid: join.pid, name: join.name, pub: join.pub, target: twin.id });
        sound.beep(1);
        paint();
      }
      return;
    }
    if (H.phase === 'drawn') {
      reject(join.pid, 'closed', retained);
      return;
    }
    if (twin) {
      reject(join.pid, 'name-taken', retained);
      return;
    }
    if (H.players.length >= MAX_PLAYERS) {
      reject(join.pid, 'full', retained);
      return;
    }
    claims.delete(join.pid);
    H.players.push({ id: join.pid, name: join.name, pub: join.pub, got: null, seen: retained ? 0 : Date.now() });
    sound.tick();
    activityAt = Date.now();
    save();
    publishState();
    paint();
  }

  /* ---------------- actions de l'organisateur ---------------- */

  async function removePlayer(pid) {
    const p = player(pid);
    if (!p || status !== 'active' || H.phase !== 'lobby') return;
    const ok = await confirmDialog({
      title: 'Retirer ce prénom ?',
      text: `« ${p.name} » sera retiré de la liste et pourra se réinscrire.`,
      ok: 'Retirer',
      danger: true,
    });
    if (!ok || status !== 'active' || H.phase !== 'lobby' || !player(pid)) return;
    H.players = H.players.filter((x) => x.id !== pid);
    H.blocked = H.blocked.filter((x) => x !== pid);
    H.removed.push(pid);
    H.removed = H.removed.slice(-200);
    pairKeys.delete(pid);
    save();
    nack(pid, 'removed');
    clearRetained([pid], { results: false, presence: true });
    publishState();
    paint();
  }

  async function startDraw() {
    if (working || status !== 'active' || H.phase !== 'lobby' || H.players.length < 2) return;
    const n = H.players.length;
    const away = H.players.filter((p) => !isOnline(p)).map((p) => p.name);
    let text = `${n} participants vont découvrir leur tirage en direct. Après ça, plus personne ne peut s'inscrire.`;
    if (away.length === 1) text += ` ${away[0]} semble hors ligne : son tirage l'attendra à son retour.`;
    else if (away.length > 1) text += ` ${away.length} personnes semblent hors ligne (${away.join(', ')}) : leur tirage les attendra à leur retour.`;
    if (!myPlayerId()) text += ' ⚠️ Toi, tu n\'es pas dans la liste : si tu joues aussi, inscris-toi d\'abord tout en haut de la page.';
    if (claims.size > 0) text += ' Une demande de reprise de prénom attend encore ta réponse.';
    const ok = await confirmDialog({ title: 'On lance le tirage ?', text, ok: '🎲 C\'est parti !', cancel: 'Pas encore' });
    if (!ok || status !== 'active' || H.phase !== 'lobby' || H.players.length < 2) return;
    working = true;
    try {
      H.pairs = drawPairs(H.players.map((p) => p.id));
      H.phase = 'drawn';
      H.round += 1;
      H.drawnAt = Date.now();
      H.exported = false;
      for (const p of H.players) p.got = null;
      lastResend.clear();
      oldSessionAt = 0;
      save();
      // on demande au navigateur de ne pas effacer ces données de lui-même (sans garantie)
      try {
        if (navigator.storage && typeof navigator.storage.persist === 'function') navigator.storage.persist().catch(() => {});
      } catch { /* non disponible */ }
      await publishAllResults();
      publishState();
      paint();
      toast('Tirage envoyé à tout le monde ! 🎁');
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        window.scrollTo(0, 0);
      }
    } catch (error) {
      console.error(error);
      toast('Oups, le tirage a échoué. Réessaie.');
    } finally {
      working = false;
    }
  }

  async function redraw() {
    if (working || status !== 'active' || H.phase !== 'drawn') return;
    const ok = await confirmDialog({
      title: 'Refaire le tirage ?',
      text: 'Le tirage actuel est annulé pour tout le monde et les inscriptions rouvrent. Tu pourras relancer quand tu veux.',
      ok: 'Refaire le tirage',
      danger: true,
    });
    if (!ok || status !== 'active' || H.phase !== 'drawn') return;
    H.phase = 'lobby';
    H.round += 1;
    H.pairs = [];
    H.drawnAt = 0;
    H.exported = false;
    for (const p of H.players) p.got = null;
    oldSessionAt = 0;
    activityAt = Date.now();
    save();
    clearRetained(H.players.map((p) => p.id));
    publishState();
    paint();
  }

  async function resetAll() {
    if (working || status !== 'active') return;
    const ok = await confirmDialog({
      title: 'Tout réinitialiser ?',
      text: H.phase === 'drawn'
        ? 'Le tirage est effacé pour de bon : il ne pourra plus être récupéré ni exporté, et tout le monde devra se réinscrire. Le chat est vidé aussi. Pense à exporter le fichier avant si des cadeaux sont déjà achetés !'
        : 'La liste des participants et le chat sont vidés. Tout le monde devra se réinscrire.',
      ok: 'Tout effacer',
      danger: true,
    });
    if (!ok || status !== 'active' || working) return;
    working = true;
    let identity = null;
    try {
      identity = await newIdentity(); // nouvelle clé : les anciens tirages chiffrés deviennent illisibles
    } catch (error) {
      console.error(error);
    }
    working = false;
    if (status !== 'active') return;
    const old = H.players.map((p) => p.id).concat(Array.from(claims.keys()));
    clearRetained(old, { results: true, presence: true });
    for (const claim of claims.values()) nack(claim.pid, 'refused');
    Object.assign(H, {
      sid: randomId(10), phase: 'lobby', round: 0, players: [], removed: [], pairs: [], drawnAt: 0, exported: false,
      chat: [], chatRev: H.chatRev + 1, blocked: [],
    });
    if (identity) Object.assign(H, { pub: identity.pub, priv: identity.priv });
    pairKeys.clear();
    claims.clear();
    lastResend.clear();
    chatRate.clear();
    oldSessionAt = 0;
    activityAt = Date.now();
    save();
    publishState();
    publishChat();
    paint();
    toast('Tout est remis à zéro ✨');
  }

  /** Disponible aussi quand cette page est en retrait : le tirage qu'elle détient reste exportable. */
  async function exportResults(format = 'txt') {
    if (!H || H.phase !== 'drawn' || (status !== 'active' && status !== 'conflict')) return;
    const { sid, round } = H;
    const html = format === 'html';
    const ok = await confirmDialog({
      title: 'Attention, spoiler !',
      text: html
        ? 'Cette page contient TOUS les tirages, y compris le tien. Chaque tirage y est caché derrière le prénom de celui qui offre : touche seulement celui que tu cherches.'
        : 'Ce fichier contient TOUS les tirages, y compris le tien. Enregistre-le sans l\'ouvrir si tu veux garder la surprise.',
      ok: html ? '🌐 Exporter' : '📄 Exporter',
    });
    if (!ok || !H || H.sid !== sid || H.round !== round || H.phase !== 'drawn') return;
    const name = (pid) => (player(pid) ? player(pid).name : '?');
    const data = {
      room: cfg.room,
      drawnAt: H.drawnAt,
      pairs: H.pairs.map((pair) => ({ from: name(pair.from), to: name(pair.to) })),
    };
    const outcome = html
      ? await saveTextFile(`santa-secret-${cfg.room}.html`, formatExportHtml(data), 'text/html')
      : await saveTextFile(`santa-secret-${cfg.room}.txt`, formatExport(data));
    if (outcome === 'cancelled' || !H || H.sid !== sid || H.round !== round) return;
    if (!H.exported) {
      H.exported = true;
      save();
      paint();
    }
  }

  function resolveClaim(pid, accept) {
    const claim = claims.get(pid);
    if (!claim || status !== 'active') return;
    claims.delete(pid);
    const target = player(claim.target);
    if (!accept || !target) {
      H.removed.push(pid);
      H.removed = H.removed.slice(-200);
      save();
      nack(pid, 'refused');
      paint();
      return;
    }
    // le même participant, sur un nouvel appareil : on remplace son identifiant et sa clé
    const oldId = target.id;
    nack(oldId, 'replaced');
    clearRetained([oldId], { results: true, presence: true });
    pairKeys.delete(oldId);
    for (const pair of H.pairs) {
      if (pair.from === oldId) pair.from = claim.pid;
      if (pair.to === oldId) pair.to = claim.pid;
    }
    Object.assign(target, { id: claim.pid, pub: claim.pub, got: null, seen: Date.now() });
    let moved = H.blocked.includes(oldId);
    H.blocked = H.blocked.map((x) => (x === oldId ? claim.pid : x));
    for (const m of H.chat) {
      if (m.pid === oldId) {
        m.pid = claim.pid; // ses messages restent les siens sur son nouvel appareil
        moved = true;
      }
    }
    if (moved) {
      H.chatRev += 1;
      scheduleChat();
    }
    // d'autres demandes visaient peut-être la même place : elles ne valent plus
    for (const other of Array.from(claims.values())) {
      if (other.target === oldId) {
        claims.delete(other.pid);
        nack(other.pid, 'refused');
      }
    }
    save();
    publishState();
    if (H.phase === 'drawn') publishResult(target);
    paint();
  }

  /* ---------------- garder l'écran allumé ---------------- */

  // Un téléphone verrouillé n'organise plus rien : on garde l'écran allumé pendant les inscriptions,
  // puis après le tirage tant que tout le monde n'a pas reçu son résultat (dans la limite du raisonnable).
  function syncAwake() {
    let on = false;
    if (status === 'active' && H) {
      if (H.phase === 'lobby') on = Date.now() - activityAt < AWAKE_LOBBY_MS;
      else on = Date.now() - H.drawnAt < AWAKE_DRAWN_MS && H.players.some((p) => p.got !== H.round);
    }
    keepAwake('organisateur', on);
  }

  /* ---------------- affichage ---------------- */

  function paintInvite() {
    const url = inviteUrl(window.location, { fromAdmin: true });
    const node = $('#invite-link');
    if (node.dataset.url === url) return;
    node.dataset.url = url;
    node.textContent = url.replace(/^https?:\/\//, '');
    try {
      const qr = qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      // SVG produit par la bibliothèque à partir de l'URL de la page (aucune saisie de participant)
      $('#qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch (error) {
      console.error(error);
      $('#qr').parentElement.hidden = true;
    }
    $('#share-btn').hidden = typeof navigator.share !== 'function';
  }

  function paintRoster() {
    const list = $('#roster');
    const players = H.players;
    const n = players.length;
    $('#roster-title').textContent = n === 0 ? 'Les participants' : n === 1 ? '1 participant' : `${n} participants`;
    $('#roster-empty').hidden = n > 0;
    $('#roster-hint').textContent = H.phase === 'lobby'
      ? 'Les prénoms apparaissent ici dès que quelqu\'un s\'inscrit. Garde cette page ouverte, au premier plan, jusqu\'au tirage.'
      : 'Le tirage est fait : ✓ indique qui a bien reçu son résultat. Garde cette page ouverte tant qu\'il en manque.';
    list.textContent = '';
    const mine = myPlayerId();
    for (const p of players) {
      const online = isOnline(p);
      let tag = '';
      let tagClass = 'tag';
      if (H.phase === 'drawn') {
        if (p.got === H.round) {
          tag = '✓ reçu';
          tagClass = 'tag ok';
        } else {
          tag = online ? 'envoi…' : 'en attente';
        }
      } else if (!online) {
        tag = 'hors ligne';
      }
      list.appendChild(
        el(
          'li',
          { dataset: { pid: p.id } },
          el('span', { class: online ? 'presence on' : 'presence', title: online ? 'En ligne' : 'Hors ligne' }),
          el('span', { class: 'nm', text: p.id === mine ? `${p.name} (toi)` : p.name }),
          tag ? el('span', { class: tagClass, text: tag }) : null,
          el('button', {
            type: 'button',
            class: H.blocked.includes(p.id) ? 'icon-btn mute on' : 'icon-btn mute',
            text: '🤐',
            title: H.blocked.includes(p.id) ? 'Débloquer dans le chat' : 'Bloquer dans le chat (liste noire)',
            attrs: {
              'aria-label': H.blocked.includes(p.id) ? `Débloquer ${p.name} dans le chat` : `Bloquer ${p.name} dans le chat`,
              'aria-pressed': H.blocked.includes(p.id) ? 'true' : 'false',
            },
            onclick: () => toggleBlocked(p.id),
          }),
          H.phase === 'lobby'
            ? el('button', {
                type: 'button',
                class: 'icon-btn',
                text: '✕',
                attrs: { 'aria-label': `Retirer ${p.name}` },
                onclick: () => removePlayer(p.id),
              })
            : null,
        ),
      );
    }

    const box = $('#claims');
    box.textContent = '';
    for (const claim of claims.values()) {
      box.appendChild(
        el(
          'div',
          { class: 'banner', dataset: { claim: claim.pid } },
          el('p', {
            text: H.phase === 'drawn'
              ? `📱 ${claim.name} demande à récupérer son tirage sur un nouvel appareil. C'est bien ${claim.name} ?`
              : `📱 ${claim.name} dit être déjà dans la liste et veut continuer depuis un autre appareil. C'est bien ${claim.name} ?`,
            style: { margin: '0 0 10px' },
          }),
          el(
            'div',
            { class: 'btn-row' },
            el('button', { type: 'button', class: 'btn ghost sm', text: 'Non, refuser', onclick: () => resolveClaim(claim.pid, false) }),
            el('button', { type: 'button', class: 'btn green sm', text: H.phase === 'drawn' ? 'Oui, lui renvoyer' : 'Oui, c\'est bien ça', onclick: () => resolveClaim(claim.pid, true) }),
          ),
        ),
      );
    }
  }

  function paintActions() {
    const n = H.players.length;
    const drawn = H.phase === 'drawn';
    $('#lobby-actions').hidden = drawn;
    $('#drawn-actions').hidden = !drawn;
    const button = $('#draw-btn');
    button.disabled = n < 2 || netUp === 0;
    button.textContent = n >= 2 ? `🎲 Lancer le tirage (${n} participants)` : '🎲 Lancer le tirage au sort';
    let hint;
    if (netUp === 0) hint = 'Connexion en cours… le tirage sera possible dans un instant.';
    else if (n === 0) hint = 'Quand tout le monde est inscrit, lance le tirage : chacun découvre son résultat en direct sur son téléphone.';
    else if (n === 1) hint = 'Il faut au moins 2 participants pour lancer le tirage.';
    else if (n === 2) hint = 'À deux, le secret sera vite éventé 😄 Mais ça marche !';
    else if (n === 3) hint = 'À trois, chacun peut deviner tout le tirage 😉 À partir de quatre, le secret tient vraiment.';
    else hint = 'Tout le monde est là ? Chacun découvrira son résultat en direct sur son téléphone.';
    $('#draw-hint').textContent = hint;
    if (drawn) {
      const got = H.players.filter((p) => p.got === H.round).length;
      $('#drawn-banner').textContent = got === n
        ? `🎉 Tirage effectué ! Les ${n} participants ont reçu leur résultat. Tu peux fermer cette page.`
        : `🎁 Tirage effectué ! ${got} sur ${n} ont déjà reçu leur résultat. Garde cette page ouverte : les autres le recevront en rallumant leur téléphone.`;
      $('#export-nudge').hidden = !!H.exported;
    }
  }

  function paintStatus() {
    if (status !== 'active') return;
    const node = $('#host-status');
    const label = node.querySelector('.label');
    if (netUp > 0) {
      node.className = 'status ok';
      label.textContent = 'Atelier en ligne';
    } else {
      node.className = 'status wait';
      label.textContent = 'Reconnexion en cours…';
    }
    $('#net-detail').textContent = `${net.total > 1 ? `Liaisons avec l'atelier du Père Noël : ${netUp} sur ${net.total} · ` : ''}version ${VERSION}`;
    const notes = [];
    if (!store.persistent) notes.push('⚠️ Navigation privée : garde cet onglet ouvert jusqu\'au bout, sinon la liste et le tirage seront perdus.');
    if (netUp === 0 && downSince > 0 && Date.now() - downSince > T.netTrouble) {
      notes.push('📡 Connexion impossible pour l\'instant. Ton réseau bloque peut-être le tirage : essaie de passer du Wi-Fi à la 4G/5G (ou l\'inverse).');
    }
    if (oldSessionAt) {
      let when = '';
      try {
        when = new Date(oldSessionAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
      } catch { /* date illisible */ }
      notes.push(`📌 Tu retrouves le tirage préparé ici${when ? ` le ${when}` : ''}. Pour en commencer un autre, utilise « Tout réinitialiser » en bas de page.`);
    }
    const box = $('#host-notes');
    const key = notes.join('\n');
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.textContent = '';
      for (const text of notes) box.appendChild(el('div', { class: 'banner', text, attrs: { role: 'status' } }));
    }
  }

  function paintLocked() {
    showView('a-locked', root);
    $('#locked-title').textContent = lockLost ? 'Atelier repris dans un autre onglet' : 'Déjà ouvert dans un autre onglet';
    $('#locked-text').textContent = lockLost
      ? 'L\'atelier de l\'organisateur tourne maintenant dans un autre onglet de ce navigateur. Cette page est en pause.'
      : 'L\'atelier de l\'organisateur est déjà ouvert dans un autre onglet de ce navigateur. Utilise l\'autre onglet, ou ferme-le : celui-ci prendra le relais tout seul.';
  }

  function paintConflict() {
    showView('a-conflict', root);
    const mine = superseded && !!H;
    $('#conflict-title').textContent = mine ? 'Un autre appareil a pris la main' : 'Un tirage existe déjà';
    $('#conflict-text').textContent = mine
      ? 'Le tirage est maintenant organisé depuis un autre appareil ou un autre navigateur. Cette page est en pause.'
      : heard.live
        ? 'Ce tirage est déjà organisé depuis un autre appareil ou un autre navigateur, en ce moment même.'
        : 'Un tirage a déjà été préparé pour ce salon depuis un autre appareil ou un autre navigateur (peut-être un ancien).';
    const note = $('#conflict-mine');
    note.hidden = !mine;
    if (mine) {
      const n = H.players.length;
      const who = n === 0 ? 'aucun participant' : n === 1 ? '1 participant' : `${n} participants`;
      note.textContent = `Le tirage préparé sur cet appareil est conservé (${who}, ${H.phase === 'drawn' ? 'tirage déjà fait' : 'tirage pas encore lancé'}).`;
    }
    $('#conflict-resume').hidden = !mine;
    $('#conflict-export').hidden = !(mine && H.phase === 'drawn');
    $('#conflict-export-html').hidden = !(mine && H.phase === 'drawn');
  }

  function paintChatAdmin() {
    if (status !== 'active' || !H) return;
    const n = H.chat.length;
    const button = $('#chat-clear-btn');
    button.disabled = n === 0;
    button.textContent = n === 0 ? '🧹 Vider le chat (vide)' : n === 1 ? '🧹 Vider le chat (1 message)' : `🧹 Vider le chat (${n} messages)`;
  }

  function syncChat() {
    if (!chat) return;
    chat.setOrganiser(status === 'active' && H ? { host: H.hostId, sid: H.sid, post: postAsOrganiser, remove: removeChat, block: toggleBlocked } : null);
  }

  function paint() {
    syncAwake();
    syncChat();
    if (status === 'locked') {
      paintLocked();
    } else if (status === 'probing') {
      showView('a-boot', root);
      $('#boot-text').textContent = netUp > 0 ? 'On vérifie qu\'aucun autre organisateur n\'est déjà là…' : 'Connexion en cours, une petite seconde.';
    } else if (status === 'conflict') {
      paintConflict();
    } else {
      showView('a-main', root);
      paintInvite();
      paintStatus();
      paintRoster();
      paintLookers();
      paintActions();
      paintChatAdmin();
    }
  }

  /* ---------------- événements d'interface ---------------- */

  $('#copy-btn').addEventListener('click', async () => {
    const ok = await copyText(inviteUrl(window.location, { fromAdmin: true }));
    toast(ok ? 'Lien copié ! 📋' : 'Impossible de copier : sélectionne le lien à la main.');
  });
  $('#share-btn').addEventListener('click', async () => {
    try {
      await navigator.share({
        title: 'Santa Secret 🎅',
        text: 'Viens t\'inscrire au tirage au sort du Père Noël secret !',
        url: inviteUrl(window.location, { fromAdmin: true }),
      });
    } catch { /* partage annulé */ }
  });
  $('#draw-btn').addEventListener('click', startDraw);
  $('#redraw-btn').addEventListener('click', redraw);
  $('#reset-btn').addEventListener('click', resetAll);
  $('#chat-clear-btn').addEventListener('click', clearChat);
  $('#export-btn').addEventListener('click', () => exportResults('txt'));
  $('#export-html-btn').addEventListener('click', () => exportResults('html'));
  $('#conflict-export').addEventListener('click', () => exportResults('txt'));
  $('#conflict-export-html').addEventListener('click', () => exportResults('html'));
  $('#conflict-retry').addEventListener('click', () => {
    if (status === 'conflict') startProbe();
  });
  $('#conflict-guest').addEventListener('click', () => {
    window.location.href = inviteUrl(window.location, { fromAdmin: true });
  });
  $('#conflict-resume').addEventListener('click', async () => {
    if (!H || status !== 'conflict') return;
    const ok = await confirmDialog({
      title: 'Reprendre ton tirage ici ?',
      text: 'Le tirage préparé sur cet appareil redevient le tirage officiel, avec ses participants et ses résultats. Celui ouvert sur l\'autre appareil est remplacé.',
      ok: 'Reprendre mon tirage',
    });
    if (ok) resumeMine();
  });
  $('#conflict-takeover').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: 'Démarrer un nouveau tirage ici ?',
      text: 'Le tirage organisé ailleurs sera remplacé : la liste repart de zéro, chacun devra se réinscrire, et les résultats déjà distribués seront perdus.',
      ok: 'Oui, repartir de zéro',
      danger: true,
    });
    if (ok && status === 'conflict') takeOver();
  });

  document.addEventListener('pointerdown', () => {
    activityAt = Date.now();
  }, { passive: true });

  // Battement de cœur : l'état est republié régulièrement, et les présences rafraîchies.
  setInterval(() => {
    if (status === 'active') publishState();
  }, T.heartbeat);
  setInterval(() => {
    syncAwake();
    refreshLookers();
    if (status === 'active') {
      paintStatus();
      paintRoster();
      paintActions();
    }
  }, Math.min(5000, T.playerSilence / 2));

  /* ---------------- démarrage : un seul onglet organisateur par navigateur ---------------- */

  const hold = () => new Promise(() => {}); // garde le verrou tant que l'onglet vit

  function start() {
    started = true;
    lockLost = false;
    H = load();
    net.subscribe([topic('h'), topic('q'), topic('p/+'), topic('m/+')]);
    startProbe();
  }

  /** Un autre onglet de ce navigateur a repris l'atelier : celui-ci se met en pause. */
  function onLockLost() {
    status = 'locked';
    lockLost = true;
    clearTimeout(probeTimer);
    probeTimer = 0;
    clearTimeout(stateTimer);
    stateTimer = 0;
    clearTimeout(chatTimer);
    chatTimer = 0;
    paint();
    waitForLock();
  }

  function onLockError(error) {
    if (error && error.name === 'AbortError') {
      if (started) onLockLost(); // verrou repris par un autre onglet
      return;
    }
    if (!started) start(); // verrous indisponibles ici : on fait sans
  }

  /** File d'attente : dès que l'autre onglet se ferme, celui-ci devient l'atelier. */
  function waitForLock() {
    const locks = navigator.locks;
    if (lockQueued || !locks || typeof locks.request !== 'function') return;
    lockQueued = true;
    locks
      .request(LOCK, () => {
        lockQueued = false;
        start();
        return hold();
      })
      .catch((error) => {
        lockQueued = false;
        onLockError(error);
      });
  }

  /** Sans l'API de verrous (vieux navigateurs) : le dernier onglet ouvert l'emporte. */
  function claimTab() {
    store.set(TAB_KEY, { inst: INST, at: Date.now() });
  }

  function boot() {
    const locks = navigator.locks;
    if (!locks || typeof locks.request !== 'function') {
      claimTab();
      start();
      return;
    }
    locks
      .request(LOCK, { ifAvailable: true }, (lock) => {
        if (lock) {
          start();
          return hold();
        }
        status = 'locked';
        paint();
        waitForLock();
        return undefined;
      })
      .catch(onLockError);
  }

  $('#locked-steal').addEventListener('click', () => {
    if (status !== 'locked') return;
    const locks = navigator.locks;
    if (locks && typeof locks.request === 'function') {
      locks
        .request(LOCK, { steal: true }, () => {
          start();
          return hold();
        })
        .catch(onLockError);
    } else {
      claimTab();
      start();
    }
  });

  window.addEventListener('storage', (event) => {
    if (event.key !== TAB_KEY || !started || status === 'locked') return;
    const tab = store.get(TAB_KEY);
    if (tab && tab.inst !== INST) onLockLost();
  });

  paint();
  boot();

  return app.addRole({
    onMessage,
    onStatus(next) {
      netUp = next.up;
      if (netUp > 0) downSince = 0;
      else if (!downSince) downSince = Date.now();
      if (status === 'probing') armProbe();
      if (status === 'active') {
        paintStatus();
        paintActions();
      } else {
        paint();
      }
    },
    onUp(index) {
      if (status === 'probing') {
        send('q', { t: 'who' }, { only: index });
        probeLastUp = Date.now();
        if (!probeFirstUp) probeFirstUp = probeLastUp;
        armProbe();
      }
      if (status === 'active') {
        publishState({ only: index });
        publishChat({ only: index });
        if (H.phase === 'drawn') publishAllResults({ only: index });
      }
    },
  });
}
