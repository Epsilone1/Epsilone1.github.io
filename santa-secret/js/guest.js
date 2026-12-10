// Santa Secret — le rôle « participant » : prénom, salle d'attente, tirage, résultat.
// Utilisé seul sur la page d'accueil, et en haut de la page de l'organisateur.
import {
  cleanName, isValidName, nameKey, randomId, randomInt, newIdentity, pairKey, openResult,
  parseState, parseNack, parseResult, compareAuthority, isId, isPublicKey, MAX_NAME_LENGTH, lookersText,
} from './core.js?v=20261210-1133';
import { confettiBurst, sound, prefersReducedMotion } from './fx.js?v=20261210-1133';
import { el, showView, toast, keepAwake } from './ui.js?v=20261210-1133';

const VIEWS = `
  <section class="card view" id="v-join" hidden>
    <h2 id="join-title">Ho ho ho ! Qui es-tu ?</h2>
    <p class="center muted" id="join-intro">Entre ton prénom pour participer au tirage au sort.</p>
    <div class="banner" id="join-notice" role="status" hidden></div>
    <form id="join-form" class="stack" novalidate>
      <label class="field-label center" for="name-input">Ton prénom</label>
      <input type="text" id="name-input" name="prenom" maxlength="${MAX_NAME_LENGTH}" autocomplete="given-name" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="go" placeholder="Ex. : Camille" aria-describedby="name-error">
      <p class="field-error" id="name-error" role="alert" hidden></p>
      <div class="stack" id="claim-box" hidden>
        <button type="button" class="btn green" id="claim-yes">Oui, c'est moi !</button>
        <button type="button" class="btn ghost" id="claim-no">Non, je change de prénom</button>
      </div>
      <button type="submit" class="btn" id="join-btn">Je participe ! 🎁</button>
    </form>
    <div id="join-others" hidden>
      <hr class="divider">
      <p class="center muted small" id="join-count"></p>
      <ul class="chips" id="join-chips" aria-label="Déjà inscrits"></ul>
    </div>
  </section>

  <section class="card view" id="v-wait" hidden>
    <div class="waiting-art" aria-hidden="true"><span>🔔</span></div>
    <h2 id="wait-title">Ho ho ho !</h2>
    <div class="status-line"><span class="status wait" id="wait-status" role="status"><span class="dot"></span><span class="label">Connexion…</span></span></div>
    <p class="center" id="wait-text"></p>
    <div class="banner" id="wait-redo" role="status" hidden>🙈 On rebat les cartes ! Oublie le prénom que tu as vu : l'organisateur refait le tirage.</div>
    <p class="center muted small" id="wait-warning" hidden>⚠️ Navigation privée : ne ferme pas et ne recharge pas cette page, sinon ton inscription sera perdue.</p>
    <p class="quip" id="wait-quip" aria-hidden="true"></p>
    <hr class="divider">
    <h3 class="center" id="wait-count">Les lutins inscrits</h3>
    <ul class="chips" id="wait-chips" aria-label="Participants inscrits"></ul>
    <p class="center muted small lookers" id="wait-lookers" hidden></p>
    <p class="center"><button type="button" class="linklike" id="leave-btn">Ce n'est pas toi ? Changer de prénom</button></p>
  </section>

  <section class="card view" id="v-draw" hidden>
    <h2 id="draw-title">Le tirage commence !</h2>
    <div class="draw-stage">
      <div class="countdown" id="draw-countdown" aria-hidden="true"></div>
      <div class="reel" id="draw-reel" hidden aria-hidden="true"><div class="reel-strip" id="draw-strip"></div></div>
      <p class="muted" id="draw-text" role="status">Accroche-toi à ton bonnet…</p>
    </div>
  </section>

  <section class="card view" id="v-result" hidden>
    <h2 id="result-title">Chut… c'est un secret !</h2>
    <div class="banner" id="result-moved" role="status" hidden>
      <p style="margin:0 0 10px">🎄 L'organisateur a ouvert un nouveau tirage. Celui que tu vois ici est l'ancien.</p>
      <button type="button" class="btn green sm" id="rejoin-btn">Rejoindre le nouveau tirage</button>
    </div>
    <div id="result-hidden">
      <p class="center" id="gift-text">Ton tirage est bien au chaud dans ce cadeau.</p>
      <button type="button" class="gift-btn" id="reveal-btn" aria-label="Ouvrir le cadeau pour voir mon tirage">
        <svg viewBox="0 0 120 120" aria-hidden="true">
          <ellipse cx="60" cy="112" rx="46" ry="6" fill="#000" opacity=".12"/>
          <rect x="18" y="52" width="84" height="58" rx="6" fill="#d62839"/>
          <rect x="52" y="52" width="16" height="58" fill="#f6c453"/>
          <g class="lid">
            <rect x="12" y="36" width="96" height="20" rx="6" fill="#e63a4a"/>
            <rect x="52" y="36" width="16" height="20" fill="#f6c453"/>
            <path d="M60 36C44 8 20 22 40 36Z" fill="#f6c453"/>
            <path d="M60 36C76 8 100 22 80 36Z" fill="#f6c453"/>
          </g>
        </svg>
      </button>
      <p class="center muted small" id="gift-hint">Touche le cadeau pour voir à qui tu offres.<br>Vérifie que personne ne regarde par-dessus ton épaule 👀</p>
    </div>
    <div id="result-shown" hidden>
      <p class="result-label"><strong id="result-me"></strong>, tu es le Père Noël secret de</p>
      <p class="result-name" id="result-name"></p>
      <p class="shh">🤫 Garde-le pour toi jusqu'au jour J !</p>
      <p class="center muted small">Astuce : note ce prénom quelque part. D'ici Noël, ton navigateur pourrait l'oublier.</p>
      <p class="center muted small" id="result-date"></p>
      <div class="stack" style="margin-top:16px">
        <button type="button" class="btn ghost" id="hide-btn">🎁 Cacher mon tirage</button>
      </div>
    </div>
  </section>

  <section class="card view" id="v-closed" hidden>
    <div class="waiting-art" aria-hidden="true"><span>⛄</span></div>
    <h2>Le tirage a déjà eu lieu</h2>
    <div class="banner" id="closed-notice" role="status" hidden></div>
    <p class="center" id="closed-text">Oh oh, le traîneau est déjà parti ! 🛷 Les petits papiers sont distribués. Si tu arrives après la bataille, demande à l'organisateur de refaire le tirage.</p>
    <hr class="divider">
    <form id="claim-form" class="stack" novalidate>
      <p class="center muted small">Tu participais déjà, mais sur un autre téléphone ou navigateur ? Entre ton prénom : l'organisateur pourra te renvoyer ton tirage.</p>
      <input type="text" id="claim-input" name="prenom" maxlength="${MAX_NAME_LENGTH}" autocomplete="given-name" autocapitalize="words" autocorrect="off" spellcheck="false" enterkeyhint="send" placeholder="Ton prénom" aria-label="Ton prénom" aria-describedby="claim-error">
      <p class="field-error" id="claim-error" role="alert" hidden></p>
      <button type="submit" class="btn ghost" id="claim-btn">Récupérer mon tirage</button>
    </form>
  </section>
`;

const QUIPS = [
  'Les lutins mélangent les petits papiers…',
  'Le Père Noël vérifie sa liste (deux fois).',
  'Rudolph s\'échauffe le nez.',
  'On secoue le bonnet bien fort…',
  'Les rennes font le plein de carottes.',
  'Chut… ça se prépare en coulisses.',
];

const ORNAMENT_COLORS = ['#d62839', '#1f8a55', '#f6c453', '#58b6ff', '#ff8ad1'];

const NOTICES = {
  reset: 'L\'organisateur a remis le tirage à zéro. Réinscris-toi pour participer ! 🎄',
  removed: 'L\'organisateur a enlevé ton prénom de la liste. Une erreur ? Réinscris-toi.',
  refused: 'L\'organisateur n\'a pas validé ta demande. Va le voir directement 🙂',
  replaced: 'Ton prénom a été repris depuis un autre appareil. Si ce n\'est pas toi, réinscris-toi.',
  full: 'Oh oh, le traîneau est plein : le nombre maximum de participants est atteint.',
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Désinscriptions (« corriger mon prénom ») pas encore prises en compte par l'organisateur.
const LEAVE_KEEP_MS = 6 * 3600 * 1000; // on insiste au plus 6 heures
const LEAVE_SETTLED_MS = 2 * 60 * 1000; // l'organisateur, en ligne, ne la liste plus depuis 2 min : c'est bon
const LEAVE_EVERY_MS = 30000; // renvoi tant que ce n'est pas réglé (plus souvent s'il apparaît encore)

export function mountGuest(app, root, { embedded = false, chat = null } = {}) {
  const { cfg, store, net, send, topic } = app;
  const T = cfg.timing;
  const KEY = `santa-secret:v1:${cfg.room}:moi`;
  const NAME_KEY = 'santa-secret:v1:prenom';
  const LEAVE_KEY = `santa-secret:v1:${cfg.room}:partis`;

  root.innerHTML = VIEWS; // gabarit statique : aucune donnée saisie ne passe par ici
  const $ = (selector) => root.querySelector(selector);

  /** @type {null | {v:1,pid:string,name:string,pub:string,priv:object,bound:null|object,result:null|object,opened:boolean,claim:boolean}} */
  let me = loadMe();
  let best = null; // dernier état de l'organisateur accepté
  let hostLiveAt = 0;
  let netUp = 0;
  let notice = null; // message à afficher au-dessus du formulaire
  let claimOffer = null; // prénom déjà pris : « c'est toi ? »
  let busy = false;
  let animating = false;
  let animToken = 0;
  let revealed = false;
  let lastPresenceAt = 0;
  let quipIndex = randomInt(QUIPS.length);
  let keyCache = null;
  let gestured = false; // l'utilisateur a-t-il touché la page depuis son chargement ?
  let autoPlay = false; // le tirage vient d'arriver sous ses yeux : on lance l'animation
  let voidTimer = 0;
  let announceTimer = 0;
  let downSince = Date.now(); // depuis quand aucun relais ne répond
  let lastLeaveAt = 0;
  // Visiteur de cette page tant qu'aucun prénom n'est entré : l'organisateur compte ces visiteurs.
  const VID = randomId(12);
  let lookAt = 0;
  let looking = false;

  /* ---------------- stockage ---------------- */

  function loadMe() {
    const raw = store.get(KEY);
    if (!raw || raw.v !== 1 || !isId(raw.pid) || !isValidName(raw.name) || !isPublicKey(raw.pub)) return null;
    if (!raw.priv || typeof raw.priv !== 'object' || typeof raw.priv.d !== 'string') return null;
    let bound = null;
    const b = raw.bound;
    if (b && isId(b.host) && isId(b.sid) && isPublicKey(b.hpub) && Number.isSafeInteger(b.era) && Number.isSafeInteger(b.seq)) {
      bound = { host: b.host, era: b.era, sid: b.sid, hpub: b.hpub, seq: b.seq, phase: b.phase === 'drawn' ? 'drawn' : 'lobby', round: Number.isSafeInteger(b.round) ? b.round : 0 };
    }
    let result = null;
    const r = raw.result;
    if (bound && r && r.sid === bound.sid && Number.isSafeInteger(r.round) && isValidName(cleanName(r.to))) {
      const names = Array.isArray(r.names) ? r.names.slice(0, 60).map(cleanName).filter(Boolean) : [];
      result = { sid: r.sid, round: r.round, to: cleanName(r.to), names, at: Number.isSafeInteger(r.at) ? r.at : 0 };
    }
    return {
      v: 1, pid: raw.pid, name: raw.name, pub: raw.pub, priv: raw.priv, bound, result,
      opened: !!raw.opened && !!result, claim: !!raw.claim, redo: !!raw.redo && !result,
    };
  }

  function saveMe() {
    if (me) store.set(KEY, me);
    else store.remove(KEY);
  }

  function myTopics(pid) {
    return [topic(`d/${pid}`), topic(`r/${pid}`)];
  }

  /* Une désinscription envoyée une seule fois se perd si l'organisateur (ou moi) est hors ligne à
     ce moment-là : l'ancien prénom resterait alors dans la liste, et serait tiré au sort. On la garde
     donc de côté et on la renvoie (avec l'effacement de ma fiche conservée par les relais) jusqu'à
     ce que l'organisateur, en ligne, ne liste plus ce participant. */

  function loadLeaves() {
    const raw = store.get(LEAVE_KEY);
    const list = raw && Array.isArray(raw.list) ? raw.list : [];
    return list.filter((x) => x && isId(x.pid) && Number.isSafeInteger(x.at) && Number.isSafeInteger(x.clearAt)).slice(-10);
  }

  function saveLeaves(list) {
    if (list.length) store.set(LEAVE_KEY, { list });
    else store.remove(LEAVE_KEY);
  }

  function rememberLeave(pid) {
    const list = loadLeaves().filter((x) => x.pid !== pid);
    list.push({ pid, at: Date.now(), clearAt: 0 });
    saveLeaves(list);
  }

  function sendLeave(pid, only = null) {
    send(`p/${pid}`, { t: 'leave', pid }, { only });
    send(`p/${pid}`, null, { retain: true, only }); // efface aussi ma fiche conservée par les relais
  }

  /** Renvoie les désinscriptions en attente ; `only` : à un seul relais (il vient de se connecter). */
  function flushLeaves({ only = null, force = false } = {}) {
    const list = loadLeaves();
    if (!list.length || netUp === 0) return;
    const now = Date.now();
    const live = hostIsLive() && best;
    const keep = [];
    let resend = false;
    for (const x of list) {
      const listed = !!best && best.players.some((p) => p.id === x.pid);
      if (now - x.at > LEAVE_KEEP_MS) continue;
      if (listed && best.phase === 'drawn') continue; // trop tard : le tirage est fait
      if (live && !listed) {
        if (!x.clearAt) x.clearAt = now;
        if (now - x.clearAt > LEAVE_SETTLED_MS) continue; // réglé
      } else {
        x.clearAt = 0;
      }
      keep.push(x);
      if (listed) resend = true;
    }
    saveLeaves(keep);
    if (!keep.length) return;
    if (only === null && !force && now - lastLeaveAt < (resend ? T.pendingRetry : LEAVE_EVERY_MS)) return;
    if (only === null) lastLeaveAt = now;
    for (const x of keep) sendLeave(x.pid, only);
  }

  /* ---------------- état dérivé ---------------- */

  const hostIsLive = () => hostLiveAt > 0 && Date.now() - hostLiveAt < T.hostSilence;
  const sameSession = (state, bound) => state.host === bound.host && state.sid === bound.sid;

  /** J'ai demandé à reprendre un prénom déjà dans la liste : l'organisateur doit confirmer. */
  function isClaiming() {
    return !!(me && !me.bound && me.claim && best && best.players.some((p) => nameKey(p.name) === nameKey(me.name)));
  }

  /** Inscrit à un tirage qui n'est plus celui que l'organisateur annonce (un autre appareil a pris la main). */
  function isDetached() {
    return !!(me && me.bound && best && !sameSession(best, me.bound));
  }

  /** Le résultat que je détiens est-il celui du tirage en cours ? */
  function hasCurrentResult() {
    if (!me || !me.bound || !me.result || me.result.sid !== me.bound.sid) return false;
    if (best && best.host === me.bound.host && best.sid === me.bound.sid && best.round > me.result.round) return false;
    return true;
  }

  /* ---------------- réseau : émission ---------------- */

  function publishPresence({ only = null } = {}) {
    if (!me || isDetached()) return;
    if (only === null) lastPresenceAt = Date.now();
    const ref = me.bound || best;
    send(
      `p/${me.pid}`,
      {
        t: 'join',
        pid: me.pid,
        name: me.name,
        pub: me.pub,
        sid: ref ? ref.sid : null,
        host: ref ? ref.host : undefined,
        era: ref ? ref.era : undefined,
        got: hasCurrentResult() ? me.result.round : null,
        claim: me.claim || undefined,
        at: Date.now(),
      },
      { retain: true, only },
    );
  }

  /**
   * Signale à l'organisateur qu'une personne est sur la page sans avoir encore entré son prénom,
   * puis qu'elle ne l'est plus (prénom entré, page fermée). La page organisateur ne se compte pas.
   */
  function syncLook({ only = null, force = false } = {}) {
    const wants = !embedded && !me && !busy;
    if (wants) {
      if (!force && only === null && looking && Date.now() - lookAt < T.presence) return;
      if (only === null) lookAt = Date.now();
      looking = true;
      send('q', { t: 'look', vid: VID }, { only });
    } else if (looking) {
      looking = false;
      send('q', { t: 'look', vid: VID, off: true }, {});
    }
  }

  /* ---------------- réseau : réception ---------------- */

  async function onMessage(path, msg, meta) {
    const [kind, id] = path;
    if (kind === 'h' && path.length === 1) {
      const state = parseState(msg);
      if (state) onState(state, meta);
    } else if (kind === 'd' && path.length === 2 && me && id === me.pid) {
      const nack = parseNack(msg);
      if (nack) onNack(nack);
    } else if (kind === 'r' && path.length === 2 && me && id === me.pid) {
      const result = parseResult(msg);
      if (result) await onResult(result);
    }
  }

  function onState(state, meta) {
    const floor = me && me.bound;
    if (floor && compareAuthority(state, floor) < 0) return; // plus vieux que ce que je sais déjà
    if (best && compareAuthority(state, best) < 0) return;
    const changed = !best || best.host !== state.host || best.sid !== state.sid || best.seq !== state.seq;
    const rebooted = !!best && best.host === state.host && state.inst !== null && state.inst !== best.inst;
    best = state;
    if (!meta.retain) hostLiveAt = Date.now();
    if (changed) reconcile();
    else paintStatus();
    // L'organisateur vient de recharger sa page : on se re-signale pour qu'il nous voie en ligne.
    if (rebooted && !meta.retain && looking) syncLook({ force: true });
    if (rebooted && !meta.retain && me && me.bound && !announceTimer) {
      announceTimer = setTimeout(() => {
        announceTimer = 0;
        publishPresence();
      }, 150 + randomInt(600));
    }
  }

  /**
   * Un autre organisateur annonce un tirage différent du mien. Rien d'irréversible tout de suite :
   * un relais en retard peut encore servir un vieil état. On tranche après un court délai.
   */
  function scheduleVoid() {
    if (voidTimer) return;
    voidTimer = setTimeout(() => {
      voidTimer = 0;
      if (isDetached() && !hasCurrentResult()) forget({ notice: 'reset' });
    }, T.settle);
  }

  function cancelVoid() {
    clearTimeout(voidTimer);
    voidTimer = 0;
  }

  function reconcile() {
    const state = best;
    if (!me || !state) {
      paint();
      return;
    }
    const listed = state.players.some((p) => p.id === me.pid);
    if (me.bound) {
      if (!sameSession(state, me.bound)) {
        // Un autre tirage est annoncé. Si j'ai déjà mon résultat, je le garde affiché (avec un
        // bandeau) : seul un geste de ma part peut l'effacer.
        if (hasCurrentResult()) {
          paint();
          return;
        }
        if (state.host === me.bound.host) {
          forget({ notice: 'reset' }); // mon organisateur a tout remis à zéro
          return;
        }
        // Un autre appareil organise maintenant : mon inscription sera abandonnée après un court délai.
        scheduleVoid();
        paint();
        return;
      }
      cancelVoid();
      if (!listed) {
        forget({ notice: 'removed' });
        return;
      }
      let dirty = false;
      if (state.era !== me.bound.era) {
        me.bound.era = state.era; // l'organisateur a repris la main : nouveau plancher
        dirty = true;
      }
      me.bound.seq = state.seq;
      if (state.phase !== me.bound.phase || state.round !== me.bound.round) {
        Object.assign(me.bound, { phase: state.phase, round: state.round });
        dirty = true;
      }
      if (me.result && state.round > me.result.round) {
        // l'organisateur refait le tirage : l'ancien résultat ne vaut plus
        me.result = null;
        me.opened = false;
        me.redo = true;
        revealed = false;
        stopAnimation();
        dirty = true;
        if (state.phase === 'lobby') toast('L\'organisateur refait le tirage 🎲');
      }
      if (dirty) saveMe();
    } else if (listed) {
      me.bound = { host: state.host, era: state.era, sid: state.sid, hpub: state.hpub, seq: state.seq, phase: state.phase, round: state.round };
      me.claim = false;
      keyCache = null;
      saveMe();
      publishPresence();
    } else if (Date.now() - lastPresenceAt > 800) {
      publishPresence(); // pas encore inscrit : on se (re)présente à l'organisateur
    }
    paint();
    maybePlay();
  }

  function onNack(nack) {
    if (!me || nack.pid !== me.pid || !best) return;
    if (nack.host !== best.host || nack.sid !== best.sid) return;
    if (me.bound && (nack.host !== me.bound.host || nack.sid !== me.bound.sid)) return;
    const name = me.name;
    switch (nack.reason) {
      case 'name-taken':
        forget({ offerClaim: name });
        break;
      case 'closed':
        forget({ text: `« ${name} » ne fait pas partie de ce tirage. Vérifie l'orthographe de ton prénom.` });
        break;
      case 'refused':
      case 'removed':
      case 'replaced':
      case 'full':
        forget({ notice: nack.reason });
        break;
      default:
        break;
    }
  }

  async function onResult(result) {
    if (!me || !me.bound) return;
    if (result.pid !== me.pid || result.host !== me.bound.host || result.sid !== me.bound.sid) return;
    if (me.result && me.result.sid === result.sid && me.result.round >= result.round) return;
    const pid = me.pid;
    const hpub = me.bound.hpub;
    let opened = null;
    try {
      if (!keyCache || keyCache.hpub !== hpub || keyCache.pid !== pid) {
        keyCache = { hpub, pid, key: await pairKey(me.priv, hpub, hpub, me.pub) };
      }
      opened = await openResult(keyCache.key, { sid: result.sid, round: result.round, pid }, result.box);
    } catch {
      opened = null;
    }
    if (!opened) return;
    // l'état a pu changer pendant le déchiffrement
    if (!me || me.pid !== pid || !me.bound || me.bound.sid !== result.sid || me.bound.host !== result.host) return;
    if (best && best.host === result.host && best.sid === result.sid && best.round > result.round) return;
    if (me.result && me.result.round >= result.round) return;
    // on garde aussi les prénoms des autres, pour l'animation si la page est rouverte hors ligne
    const names = best ? best.players.filter((p) => p.id !== pid).map((p) => p.name) : [];
    me.result = { sid: result.sid, round: result.round, to: opened.to, names, at: Date.now() };
    me.opened = false;
    me.redo = false;
    revealed = false;
    // L'animation ne part toute seule que si la personne est là, devant sa page. Sinon le cadeau
    // l'attend : c'est elle qui le lancera en le touchant (et personne ne le verra à sa place).
    autoPlay = gestured && !document.hidden;
    saveMe();
    publishPresence();
    paint();
    maybePlay();
  }

  /* ---------------- actions ---------------- */

  /** Abandonne mon identité (changement de prénom, remise à zéro, refus…). */
  function forget({ notice: noticeKey = null, text = null, offerClaim = null, leaving = false } = {}) {
    if (!me) return;
    const old = me;
    stopAnimation();
    cancelVoid();
    me = null;
    keyCache = null;
    revealed = false;
    autoPlay = false;
    saveMe();
    store.set(NAME_KEY, { name: old.name });
    net.unsubscribe(myTopics(old.pid));
    if (leaving) {
      rememberLeave(old.pid);
      flushLeaves({ force: true });
    } else {
      send(`p/${old.pid}`, null, { retain: true }); // efface ma fiche conservée par les relais
    }
    notice = text || (noticeKey ? NOTICES[noticeKey] || null : null);
    claimOffer = offerClaim;
    paint();
    const input = $('#name-input');
    if (input && !input.value) input.value = old.name;
  }

  async function register(rawName, { claim = false, errorNode, inputNode }) {
    if (busy || me) return;
    const name = cleanName(rawName);
    const fail = (text) => {
      errorNode.textContent = text;
      errorNode.hidden = false;
      inputNode.focus();
    };
    if (!name) return fail('Écris ton prénom pour participer 🙂');
    if (!isValidName(name)) return fail('Il faut au moins une lettre dans ton prénom 😉');
    errorNode.hidden = true;

    const inLobby = best && best.phase === 'lobby';
    const twin = best ? best.players.find((p) => nameKey(p.name) === nameKey(name)) : null;
    if (inLobby && twin && !claim) {
      claimOffer = name;
      paint();
      return undefined;
    }

    busy = true;
    paint();
    try {
      const identity = await newIdentity();
      me = {
        v: 1, pid: randomId(12), name, pub: identity.pub, priv: identity.priv, bound: null, result: null,
        opened: false, claim: claim || !!(twin && !inLobby), redo: false,
      };
      saveMe();
      store.set(NAME_KEY, { name });
      notice = null;
      claimOffer = null;
      net.subscribe(myTopics(me.pid));
      publishPresence();
      sound.unlock();
    } catch (error) {
      console.error(error);
      me = null;
      fail('Oups, impossible de créer ton inscription sur ce navigateur.');
    } finally {
      busy = false;
      paint();
    }
    return undefined;
  }

  /* ---------------- animation du tirage ---------------- */

  function stopAnimation() {
    animToken++;
    animating = false;
  }

  // Le tirage se vit en deux temps :
  //  1. tous ensemble : dès que le résultat arrive, un compte à rebours démarre tout seul ;
  //  2. chacun pour soi : un cadeau apparaît, et c'est en le touchant qu'on lance la roue et
  //     qu'on découvre son prénom (personne ne le lit sur un téléphone posé sur la table).
  function maybePlay() {
    if (animating || !autoPlay || !hasCurrentResult() || me.opened) return;
    playCountdown();
  }

  function showStage() {
    syncChat();
    showView('v-draw', root);
    try {
      root.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
    } catch { /* vieux navigateur */ }
  }

  async function playCountdown() {
    autoPlay = false;
    if (prefersReducedMotion()) {
      paint();
      return;
    }
    const token = ++animToken;
    const alive = () => token === animToken;
    animating = true;
    showStage();
    const countdown = $('#draw-countdown');
    countdown.hidden = false;
    $('#draw-reel').hidden = true;
    $('#draw-title').textContent = 'Le tirage commence !';
    $('#draw-text').textContent = 'Accroche-toi à ton bonnet…';
    for (const n of [3, 2, 1]) {
      countdown.textContent = '';
      countdown.appendChild(el('span', { text: String(n) }));
      sound.beep(n === 1 ? 0 : 1);
      await sleep(T.countdownStep);
      if (!alive()) return;
    }
    animating = false;
    paint(); // le cadeau apparaît
  }

  async function playReveal() {
    if (animating || !hasCurrentResult()) return;
    autoPlay = false;
    const token = ++animToken;
    const alive = () => token === animToken;
    const target = me.result.to;
    if (!prefersReducedMotion()) {
      animating = true;
      const fromState = (best && !isDetached() ? best.players : []).filter((p) => p.id !== me.pid).map((p) => p.name);
      const others = fromState.length ? fromState : me.result.names || [];
      showStage();
      $('#draw-countdown').hidden = true;
      $('#draw-reel').hidden = false;
      $('#draw-title').textContent = 'Roulement de tambour…';
      $('#draw-text').textContent = 'Les lutins font tourner la roue !';
      await spin($('#draw-strip'), $('#draw-reel'), others.length ? others : [target], target, alive);
      if (!alive()) return;
      await sleep(T.reveal);
      if (!alive()) return;
      animating = false;
    }
    if (!hasCurrentResult()) {
      paint();
      return;
    }
    me.opened = true;
    saveMe();
    revealed = true;
    paint();
    confettiBurst();
    sound.jingle();
    try {
      if (navigator.vibrate) navigator.vibrate([40, 60, 120]);
    } catch { /* pas de vibreur */ }
  }

  function spin(strip, reel, pool, target, alive) {
    const count = 26;
    const names = [];
    for (let i = 0; i < count - 1; i++) {
      let pick = pool[randomInt(pool.length)];
      if (pool.length > 1 && pick === names[names.length - 1]) pick = pool[(pool.indexOf(pick) + 1) % pool.length];
      names.push(pick);
    }
    if (pool.length > 1 && names[names.length - 1] === target) names[names.length - 1] = pool.find((n) => n !== target);
    names.push(target);
    strip.textContent = '';
    for (const name of names) strip.appendChild(el('div', { class: 'reel-item', text: name }));
    strip.style.transform = 'translateY(0)';

    return new Promise((resolve) => {
      const itemHeight = reel.clientHeight || 96;
      const total = (count - 1) * itemHeight;
      const duration = T.reel;
      let start = 0;
      let lastIndex = 0;
      function frame(now) {
        if (!alive()) return resolve();
        if (!start) start = now;
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 4);
        const y = total * eased;
        strip.style.transform = `translateY(${-y}px)`;
        const index = Math.round(y / itemHeight);
        if (index !== lastIndex) {
          lastIndex = index;
          sound.tick();
        }
        if (t < 1) requestAnimationFrame(frame);
        else resolve();
        return undefined;
      }
      requestAnimationFrame(frame);
    });
  }

  /* ---------------- affichage ---------------- */

  function chip(player, isMe) {
    let hash = 0;
    for (const ch of player.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    return el(
      'li',
      { class: isMe ? 'chip me' : 'chip', dataset: { pid: player.id } },
      el('span', { class: 'orn', style: { '--c': ORNAMENT_COLORS[hash % ORNAMENT_COLORS.length] } }),
      el('span', { class: 'nm', text: isMe ? `${player.name} (toi)` : player.name }),
    );
  }

  /** Met à jour une liste de pastilles sans rejouer l'animation des prénoms déjà affichés. */
  function paintChips(list, players) {
    const wanted = new Map(players.map((p) => [p.id, p]));
    for (const node of Array.from(list.children)) {
      if (!wanted.has(node.dataset.pid)) node.remove();
    }
    const shown = new Set(Array.from(list.children, (node) => node.dataset.pid));
    for (const player of players) {
      const isMe = !!me && player.id === me.pid;
      if (!shown.has(player.id)) list.appendChild(chip(player, isMe));
    }
  }

  function setStatus(kind, text) {
    const node = $('#wait-status');
    node.className = `status ${kind}`;
    node.querySelector('.label').textContent = text;
  }

  function paintStatus() {
    if (!me || animating || hasCurrentResult()) return;
    const live = hostIsLive();
    const drawn = best && best.phase === 'drawn';
    const stuck = netUp === 0 && downSince > 0 && Date.now() - downSince > T.netTrouble;
    let text;
    if (!me.bound) {
      const claiming = isClaiming();
      if (netUp === 0) setStatus('wait', 'Connexion en cours…');
      else if (claiming) setStatus('wait', 'Demande envoyée à l\'organisateur…');
      else if (live) setStatus('wait', 'Inscription en cours…');
      else setStatus('wait', 'En attente de l\'organisateur…');
      if (claiming) text = drawn
        ? 'L\'organisateur doit confirmer que c\'est bien toi pour te renvoyer ton tirage.'
        : 'L\'organisateur doit confirmer que c\'est bien toi. Va le voir s\'il tarde 🙂';
      else if (live || netUp === 0) text = 'Encore une petite seconde…';
      else text = 'C\'est noté ! L\'organisateur n\'a pas encore ouvert sa page : ton prénom lui arrivera tout seul.';
    } else if (drawn) {
      setStatus('wait', 'Le tirage est lancé !');
      text = 'Ton cadeau est en route…';
    } else {
      if (netUp === 0) setStatus('wait', 'Reconnexion en cours…');
      else setStatus('ok', 'Tu es sur la liste !');
      text = live || netUp === 0
        ? 'Garde cette page ouverte : dès que le tirage est lancé, ton cadeau arrive ici tout seul'
        : 'L\'organisateur s\'est absenté un instant… Garde cette page ouverte, on l\'attend';
    }
    if (stuck) text = 'Connexion impossible pour l\'instant. Ton réseau bloque peut-être le tirage : essaie de passer du Wi-Fi à la 4G/5G (ou l\'inverse).';
    const node = $('#wait-text');
    node.textContent = text;
    if (me.bound && !drawn && !stuck) node.appendChild(el('span', { class: 'dots', attrs: { 'aria-hidden': 'true' } }));
  }

  function paintJoin() {
    const drawn = best && best.phase === 'drawn';
    if (drawn) {
      showView('v-closed', root);
      const box = $('#closed-notice');
      box.hidden = !notice;
      box.textContent = notice || '';
      const input = $('#claim-input');
      if (!input.value) {
        const last = store.get(NAME_KEY);
        if (last && typeof last.name === 'string') input.value = cleanName(last.name);
      }
      $('#claim-btn').disabled = busy;
      return;
    }
    showView('v-join', root);
    $('#join-intro').textContent = embedded
      ? 'Tu joues aussi ? Entre ton prénom, comme tout le monde. Les commandes de l\'organisateur sont juste en dessous.'
      : 'Entre ton prénom pour participer au tirage au sort.';
    const box = $('#join-notice');
    box.hidden = !notice;
    box.textContent = notice || '';
    const input = $('#name-input');
    if (!input.value && document.activeElement !== input) {
      const last = store.get(NAME_KEY);
      if (last && typeof last.name === 'string') input.value = cleanName(last.name);
    }
    const error = $('#name-error');
    const claimBox = $('#claim-box');
    if (claimOffer) {
      error.textContent = `Il y a déjà « ${claimOffer} » dans la liste. C'est toi, sur un autre appareil ?`;
      error.hidden = false;
      claimBox.hidden = false;
      $('#join-btn').hidden = true;
    } else {
      claimBox.hidden = true;
      $('#join-btn').hidden = false;
    }
    $('#join-btn').disabled = busy;
    const players = best ? best.players : [];
    $('#join-others').hidden = players.length === 0;
    $('#join-count').textContent = players.length === 1 ? 'Déjà 1 inscrit :' : `Déjà ${players.length} inscrits :`;
    paintChips($('#join-chips'), players);
  }

  function paintWait() {
    showView('v-wait', root);
    $('#wait-title').textContent = `Ho ho ho, ${me.name} !`;
    const players = best ? best.players : [];
    const n = players.length;
    $('#wait-count').textContent = n === 0 ? 'Les lutins arrivent…' : n === 1 ? '1 lutin inscrit' : `${n} lutins inscrits`;
    paintChips($('#wait-chips'), players);
    paintLookers();
    const drawn = best && best.phase === 'drawn';
    $('#leave-btn').hidden = !!drawn && !!me.bound;
    $('#leave-btn').textContent = !me.bound && (drawn || isClaiming()) ? 'Annuler ma demande' : '✏️ Corriger mon prénom';
    $('#wait-quip').textContent = QUIPS[quipIndex % QUIPS.length];
    $('#wait-redo').hidden = !me.redo;
    $('#wait-warning').hidden = store.persistent;
    paintStatus();
  }

  function paintLookers() {
    const node = $('#wait-lookers');
    const text = lookersText(best ? best.look : 0);
    node.hidden = !text;
    node.textContent = text;
  }

  function paintResult() {
    showView('v-result', root);
    const fresh = !me.opened; // le tirage est arrivé mais n'a encore jamais été ouvert
    $('#result-moved').hidden = !isDetached();
    $('#result-hidden').hidden = revealed;
    $('#result-shown').hidden = !revealed;
    $('#result-title').textContent = revealed ? 'Et le tirage dit…' : fresh ? 'Ton tirage est arrivé ! 🎁' : 'Chut… c\'est un secret !';
    $('#gift-text').textContent = fresh
      ? `${me.name}, ton cadeau est là ! Touche-le pour l'ouvrir, à l'abri des regards 👀`
      : 'Ton tirage est bien au chaud dans ce cadeau.';
    $('#gift-hint').hidden = fresh;
    $('#reveal-btn').classList.toggle('fresh', fresh);
    let when = '';
    if (me.result.at) {
      try {
        when = `Tirage du ${new Date(me.result.at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
      } catch { /* date illisible */ }
    }
    $('#result-date').textContent = when;
    $('#result-me').textContent = me.name;
    const nameNode = $('#result-name');
    if (revealed) {
      if (nameNode.textContent !== me.result.to) nameNode.textContent = me.result.to;
    } else {
      nameNode.textContent = '';
    }
  }

  /** En salle d'attente, avec l'organisateur en ligne : on garde l'écran allumé pour vivre le tirage en direct. */
  function syncAwake() {
    keepAwake('participant', !!me && !hasCurrentResult() && hostIsLive());
  }

  /** Le chat s'ouvre quand l'organisateur a validé mon prénom (et se ferme si je ne suis plus inscrit). */
  function syncChat() {
    if (!chat) return;
    chat.setParticipant(me && me.bound && !isDetached()
      ? { host: me.bound.host, sid: me.bound.sid, pid: me.pid, name: me.name }
      : null);
    chat.setHidden(animating);
  }

  function paint() {
    syncAwake();
    syncChat();
    syncLook();
    if (animating) return;
    if (!me) paintJoin();
    else if (hasCurrentResult()) paintResult();
    else paintWait();
  }

  /* ---------------- événements d'interface ---------------- */

  $('#join-form').addEventListener('submit', (event) => {
    event.preventDefault();
    sound.unlock();
    register($('#name-input').value, { errorNode: $('#name-error'), inputNode: $('#name-input') });
  });
  $('#name-input').addEventListener('input', () => {
    $('#name-error').hidden = true;
    if (claimOffer) {
      claimOffer = null;
      paint();
    }
  });
  $('#claim-yes').addEventListener('click', () => {
    const name = claimOffer || $('#name-input').value;
    claimOffer = null;
    register(name, { claim: true, errorNode: $('#name-error'), inputNode: $('#name-input') });
  });
  $('#claim-no').addEventListener('click', () => {
    claimOffer = null;
    $('#name-error').hidden = true;
    paint();
    const input = $('#name-input');
    input.focus();
    input.select();
  });
  $('#claim-form').addEventListener('submit', (event) => {
    event.preventDefault();
    sound.unlock();
    register($('#claim-input').value, { claim: true, errorNode: $('#claim-error'), inputNode: $('#claim-input') });
  });
  $('#claim-input').addEventListener('input', () => {
    $('#claim-error').hidden = true;
  });
  $('#leave-btn').addEventListener('click', () => {
    forget({ leaving: true });
    const input = $('#name-input');
    if (input) {
      input.focus();
      input.select();
    }
  });
  $('#rejoin-btn').addEventListener('click', () => {
    forget({});
  });
  $('#reveal-btn').addEventListener('click', () => {
    if (!hasCurrentResult() || animating) return;
    sound.unlock();
    if (!me.opened) {
      playReveal(); // première ouverture : la roue tourne maintenant, sous ses yeux
      return;
    }
    revealed = true;
    paint();
    const nameNode = $('#result-name');
    nameNode.classList.remove('pop');
    void nameNode.offsetWidth;
    nameNode.classList.add('pop');
    sound.beep(0);
  });
  $('#hide-btn').addEventListener('click', () => {
    revealed = false;
    paint();
    $('#reveal-btn').focus();
  });

  const markGesture = () => {
    gestured = true;
  };
  document.addEventListener('pointerdown', markGesture, { capture: true, passive: true });
  document.addEventListener('keydown', markGesture, { capture: true });

  // Un autre onglet du même navigateur a pu changer mon inscription : on se resynchronise.
  function syncFromStorage() {
    const next = loadMe();
    const before = me ? me.pid : null;
    const after = next ? next.pid : null;
    if (before !== after) {
      stopAnimation();
      if (before) net.unsubscribe(myTopics(before));
      if (after) net.subscribe(myTopics(after));
      keyCache = null;
      revealed = false;
    }
    const wasOpened = me && me.opened;
    if (next && me && next.pid === me.pid && next.bound && me.bound) next.bound.seq = Math.max(next.bound.seq, me.bound.seq);
    me = next;
    if (me && !wasOpened && me.opened && animating) stopAnimation();
    paint();
    maybePlay();
  }
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === KEY) syncFromStorage();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      // téléphone posé ou verrouillé : on referme le cadeau, à l'abri des regards
      if (revealed && !animating) {
        revealed = false;
        paint();
      }
    } else if (store.persistent) {
      syncFromStorage(); // une page mise en veille ne reçoit pas toujours les événements de stockage
    }
  });

  setInterval(() => {
    if (me) {
      const waitingResult = !!me.bound && !!best && best.phase === 'drawn' && !hasCurrentResult();
      const every = !me.bound ? T.pendingRetry : waitingResult ? T.resultRetry : T.presence;
      if (Date.now() - lastPresenceAt >= every) publishPresence();
    }
    syncLook();
    flushLeaves();
    syncAwake();
    paintStatus();
  }, 1000);

  setInterval(() => {
    quipIndex++;
    const node = $('#wait-quip');
    if (node && !$('#v-wait').hidden) node.textContent = QUIPS[quipIndex % QUIPS.length];
  }, 4500);

  window.addEventListener('pagehide', () => {
    if (looking) {
      looking = false;
      send('q', { t: 'look', vid: VID, off: true }, {});
    }
  });

  net.subscribe([topic('h')]);
  if (me) net.subscribe(myTopics(me.pid));
  paint();
  maybePlay();

  return app.addRole({
    onMessage,
    onStatus(status) {
      netUp = status.up;
      if (netUp > 0) downSince = 0;
      else if (!downSince) downSince = Date.now();
      paintStatus();
    },
    onUp(index) {
      send('q', { t: 'hello' }, { only: index });
      if (me) publishPresence({ only: index });
      syncLook({ only: index });
      flushLeaves({ only: index });
    },
  });
}
