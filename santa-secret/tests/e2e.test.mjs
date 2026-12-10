// Tests de bout en bout : de vrais navigateurs (Chromium via Playwright), de vrais relais MQTT locaux.
//   node --test e2e.test.mjs
// Chaque test ouvre la page de l'organisateur et plusieurs participants, comme le soir du tirage.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import mqtt from 'mqtt';
import { startStatic } from './static-server.mjs';
import { startBroker } from './dev-broker.mjs';
import { deriveRoom, seal, unseal, newIdentity } from '../js/core.js';
import { NAMESPACE } from '../js/config.js';
import { makeLock } from '../js/auth.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

let browser;
let web;
let brokers = [];
const openContexts = new Set();
let salonCounter = 0;
// Le vrai mot de passe n'est écrit nulle part : en local, les tests fournissent leur propre verrou.
const TEST_PASSWORD = 'lutin-de-test';
let testLock;

before(async () => {
  testLock = await makeLock(TEST_PASSWORD, 2000);
  browser = await chromium.launch();
  web = await startStatic(repoRoot);
  brokers = [await startBroker(), await startBroker()];
});

after(async () => {
  for (const ctx of openContexts) await ctx.close().catch(() => {});
  await browser.close();
  await web.close();
  for (const b of brokers) await b.close().catch(() => {});
});

/** Un « monde » isolé : un salon rien qu'à lui, sur les relais de test. */
function world({ relais = brokers, salon = `t${++salonCounter}-${Date.now().toString(36)}` } = {}) {
  const query = `?salon=${salon}&relais=${relais.map((b) => b.url).join(',')}&rapide=1`;
  const base = `http://localhost:${web.port}/santa-secret/`;
  const errors = [];

  async function newPage(url, label, { storageState, reducedMotion } = {}) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 800 },
      storageState,
      reducedMotion: reducedMotion ? 'reduce' : 'no-preference',
      acceptDownloads: true,
    });
    openContexts.add(ctx);
    await ctx.addInitScript((lock) => {
      window.__ssTestLock = lock;
    }, testLock);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`[${label}] ${e.message}`));
    page.on('console', (m) => {
      // les échecs de connexion à un relais coupé volontairement ne sont pas des erreurs du site
      if (m.type() === 'error' && !/WebSocket connection|ERR_CONNECTION_REFUSED/.test(m.text())) errors.push(`[${label}] ${m.text()}`);
    });
    page.on('dialog', (d) => {
      errors.push(`[${label}] boîte de dialogue inattendue : ${d.message()}`);
      d.dismiss().catch(() => {});
    });
    await page.goto(url);
    return page;
  }

  return {
    salon,
    query,
    errors,
    adminUrl: `${base}admin/${query}`,
    guestUrl: `${base}${query}`,
    newPage,
    async admin(options) {
      const page = await newPage(`${base}admin/${query}`, 'admin', options);
      await unlock(page);
      return page;
    },
    async activeAdmin(options) {
      const page = await newPage(`${base}admin/${query}`, 'admin', options);
      await unlock(page);
      await page.waitForSelector('#a-main:not([hidden])', { timeout: 15000 });
      return page;
    },
    async guest(name, options) {
      const page = await newPage(`${base}${query}`, name || 'invité', options);
      if (name) await join(page, name);
      return page;
    },
    assertNoErrors() {
      assert.deepEqual(errors, [], 'erreurs dans la console des pages');
    },
  };
}

/** Page organisateur : entre le mot de passe si la page le demande (sinon, il est déjà retenu). */
async function unlock(page) {
  await page.waitForSelector('#gate:not([hidden]), #host-root .view:not([hidden])', { timeout: 15000 });
  if (await page.isVisible('#gate')) {
    await page.fill('#gate-input', TEST_PASSWORD);
    await page.click('#gate-btn');
    await page.waitForSelector('#host-root .view:not([hidden])', { timeout: 15000 });
  }
}

/** Écrit un message dans le chat. */
async function say(page, text) {
  await page.fill('#chat-input', text);
  await page.click('#chat-send');
}

/** Textes des messages du chat (sans l'heure). */
const chatTexts = (page) => page.$$eval('#chat-log .msg', (nodes) => nodes.map((n) => {
  const who = n.querySelector('.msg-who');
  const text = n.querySelector('.msg-text');
  return `${who ? `${who.textContent}: ` : ''}${text ? text.textContent : ''}${n.querySelector('.msg-gif, .msg-gif-missing') ? '[GIF]' : ''}`;
}));
const chatCount = (page, n) => page.waitForFunction((count) => document.querySelectorAll('#chat-log .msg:not(.pending)').length === count, n, { timeout: 12000 });

async function join(page, name) {
  await page.waitForSelector('#v-join:not([hidden])', { timeout: 10000 });
  await page.fill('#name-input', name);
  await page.click('#join-btn');
}

const visible = (page, selector, timeout = 12000) => page.waitForSelector(`${selector}:not([hidden])`, { timeout });
const registered = (page) => page.waitForFunction(() => document.querySelector('#wait-status')?.classList.contains('ok') && !document.querySelector('#v-wait').hidden, null, { timeout: 12000 });
const rosterNames = (admin) => admin.$$eval('#roster .nm', (nodes) => nodes.map((n) => n.textContent));
const rosterCount = (admin, n) => admin.waitForFunction((count) => document.querySelectorAll('#roster li').length === count, n, { timeout: 12000 });
const confirmModal = (page) => page.click('.modal .btn-row .btn:last-child');
const cancelModal = (page) => page.click('.modal .btn-row .btn:first-child');

async function draw(admin) {
  await admin.click('#draw-btn');
  await confirmModal(admin);
}

/** Attend que le cadeau soit arrivé (le compte à rebours est collectif, l'ouverture est personnelle). */
async function giftArrived(page) {
  await page.waitForFunction(() => {
    const view = document.querySelector('#v-result');
    return !!view && !view.hidden;
  }, null, { timeout: 15000 });
}

/** Ouvre le cadeau si besoin et renvoie le prénom tiré. */
async function revealedName(page) {
  await giftArrived(page);
  if (await page.isVisible('#result-hidden')) await page.click('#reveal-btn');
  await visible(page, '#result-shown', 15000);
  return page.textContent('#result-name');
}

/** Simule un téléphone qu'on verrouille ou une page qui passe en arrière-plan (puis son retour). */
async function setHidden(page, hidden) {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

function assertValidDraw(results) {
  const names = Object.keys(results);
  const targets = Object.values(results);
  for (const n of names) assert.notEqual(results[n], n, `${n} s'est tiré lui-même`);
  assert.deepEqual(targets.slice().sort(), names.slice().sort(), 'chaque participant doit recevoir exactement un cadeau');
}

/* ------------------------------------------------------------------ */

test('parcours complet : l’organisateur joue aussi, tirage en direct, export, réinitialisation', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  assert.equal(await admin.isVisible('#loading'), false, 'la carte de chargement disparaît');
  await join(admin, 'Vincent');
  await registered(admin);

  const people = { Vincent: admin };
  for (const name of ['Camille', 'Mamie Jo', 'Théo']) {
    people[name] = await w.guest(name);
    await registered(people[name]);
  }
  await rosterCount(admin, 4);
  assert.deepEqual(await rosterNames(admin), ['Vincent (toi)', 'Camille', 'Mamie Jo', 'Théo']);
  for (const page of Object.values(people)) {
    await page.waitForFunction(() => document.querySelectorAll('#wait-chips li').length === 4);
  }
  assert.match(await people.Camille.textContent('#wait-chips .me'), /Camille \(toi\)/);
  assert.match((await rosterNames(admin))[0], /^Vincent/);
  assert.match(await admin.textContent('#roster li:first-child .nm'), /\(toi\)/);

  // l'organisateur joue : pas d'avertissement « tu n'es pas dans la liste »
  await admin.click('#draw-btn');
  assert.doesNotMatch(await admin.textContent('.modal'), /pas dans la liste/);
  await confirmModal(admin);

  // le compte à rebours part tout seul chez tout le monde, puis chacun a SON cadeau à ouvrir :
  // tant qu'il n'est pas touché, aucun prénom n'est à l'écran
  for (const page of Object.values(people)) {
    await giftArrived(page);
    await visible(page, '#result-hidden');
    assert.equal(await page.textContent('#result-name'), '');
  }
  assert.match(await people.Camille.textContent('#gift-text'), /Camille, ton cadeau est là/);
  // l'organisateur ne voit JAMAIS les tirages des autres à l'écran
  const results = {};
  for (const [name, page] of Object.entries(people)) results[name] = await revealedName(page);
  assertValidDraw(results);
  await admin.waitForFunction(() => document.querySelectorAll('#roster .tag.ok').length === 4, null, { timeout: 12000 });
  const hostText = await admin.textContent('#host-root');
  assert.ok(!hostText.includes('→'), 'aucune paire ne doit apparaître dans l’atelier');
  assert.match(await admin.textContent('#drawn-banner'), /Les 4 participants ont reçu/);

  // un rechargement ne perd rien : le résultat attend dans le cadeau
  await people['Mamie Jo'].reload();
  await visible(people['Mamie Jo'], '#result-hidden');
  assert.equal(await people['Mamie Jo'].textContent('#result-name'), '');
  await people['Mamie Jo'].click('#reveal-btn');
  assert.equal(await revealedName(people['Mamie Jo']), results['Mamie Jo']);
  await people['Mamie Jo'].click('#hide-btn');
  await visible(people['Mamie Jo'], '#result-hidden');

  // un téléphone posé ou verrouillé referme le cadeau tout seul
  assert.equal(await revealedName(people['Théo']), results['Théo']);
  await setHidden(people['Théo'], true);
  await visible(people['Théo'], '#result-hidden');
  assert.equal(await people['Théo'].textContent('#result-name'), '');
  await setHidden(people['Théo'], false);

  // export .txt (un rappel reste affiché tant qu'il n'a pas été fait)
  await visible(admin, '#export-nudge');
  await admin.click('#export-btn');
  const [download] = await Promise.all([admin.waitForEvent('download'), confirmModal(admin)]);
  await admin.waitForSelector('#export-nudge', { state: 'hidden' });
  assert.equal(download.suggestedFilename(), `santa-secret-${w.salon}.txt`);
  const text = readFileSync(await download.path(), 'utf8');
  assert.equal(text.charCodeAt(0), 0xfeff, 'le fichier commence par un BOM UTF-8');
  for (const [from, to] of Object.entries(results)) {
    assert.match(text, new RegExp(`^${from}\\s+→ {2}${to}\\r$`, 'm'));
  }
  assert.match(text, /Participants : 4/);
  // même chose en page web (.html), chaque tirage replié derrière le prénom de celui qui offre
  await admin.click('#export-html-btn');
  const [page] = await Promise.all([admin.waitForEvent('download'), confirmModal(admin)]);
  assert.equal(page.suggestedFilename(), `santa-secret-${w.salon}.html`);
  const html = readFileSync(await page.path(), 'utf8');
  assert.match(html, /<!doctype html>/);
  assert.doesNotMatch(html, /<script/i, 'aucun script dans la page exportée');
  for (const [from, to] of Object.entries(results)) {
    assert.match(html, new RegExp(`<summary><span class="from">${from}</span> offre à…</summary><p class="to">🎁 ${to}</p>`));
  }

  // tout réinitialiser : annuler ne fait rien ; confirmer vide la liste, mais personne ne perd
  // le tirage qu'il a déjà reçu sans l'avoir décidé
  await admin.click('#reset-btn');
  assert.match(await admin.textContent('.modal'), /ne pourra plus être récupéré/);
  await cancelModal(admin);
  assert.equal((await rosterNames(admin)).length, 4);
  await admin.click('#reset-btn');
  await confirmModal(admin);
  await rosterCount(admin, 0);
  await visible(admin, '#lobby-actions');
  for (const page of Object.values(people)) await visible(page, '#result-moved');
  assert.equal(await revealedName(people.Camille), results.Camille, 'l’ancien tirage reste consultable');
  await people.Camille.click('#rejoin-btn');
  await visible(people.Camille, '#v-join');
  assert.equal(await people.Camille.inputValue('#name-input'), 'Camille', 'le prénom est pré-rempli');
  await people.Camille.click('#join-btn');
  await registered(people.Camille);
  await rosterCount(admin, 1);
  w.assertNoErrors();
});

test('tout réinitialiser avant le tirage : chacun revient au formulaire, prénom pré-rempli', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const a = await w.guest('Ana');
  const b = await w.guest('Ben');
  await rosterCount(admin, 2);
  await registered(a);
  await admin.click('#reset-btn');
  assert.match(await admin.textContent('.modal'), /liste des participants et le chat sont vidés/);
  await confirmModal(admin);
  for (const page of [a, b]) await visible(page, '#v-join');
  assert.match(await a.textContent('#join-notice'), /remis le tirage à zéro/);
  assert.equal(await a.inputValue('#name-input'), 'Ana');
  await rosterCount(admin, 0);
  w.assertNoErrors();
});

test('un participant inscrit avant l’ouverture de la page organisateur est pris en compte', async () => {
  const w = world();
  const early = await w.guest('Léa');
  await visible(early, '#v-wait');
  await early.waitForFunction(() => /organisateur/.test(document.querySelector('#wait-status .label').textContent));
  const admin = await w.activeAdmin();
  await rosterCount(admin, 1);
  await registered(early);
  assert.deepEqual(await rosterNames(admin), ['Léa']);
  w.assertNoErrors();
});

test('même prénom : « c’est toi ? » — non → autre prénom, oui → l’ancien appareil est remplacé', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const first = await w.guest('Marie');
  await registered(first);

  // une autre Marie : elle change de prénom
  const second = await w.guest();
  await second.waitForFunction(() => document.querySelectorAll('#join-chips li').length === 1);
  await join(second, 'marie');
  await visible(second, '#claim-box');
  assert.match(await second.textContent('#name-error'), /déjà « marie »/i);
  await second.click('#claim-no');
  await second.fill('#name-input', 'Marie D.');
  await second.click('#join-btn');
  await registered(second);
  await rosterCount(admin, 2);

  // la même Marie sur un autre appareil : elle demande sa place, l'organisateur confirme
  const third = await w.guest();
  await third.waitForFunction(() => document.querySelectorAll('#join-chips li').length === 2);
  await join(third, 'Marie');
  await visible(third, '#claim-box');
  await third.click('#claim-yes');
  await visible(third, '#v-wait');
  await third.waitForFunction(() => /Demande envoyée/.test(document.querySelector('#wait-status .label').textContent), null, { timeout: 12000 });
  await admin.waitForSelector('#claims .banner', { timeout: 12000 });
  assert.match(await admin.textContent('#claims'), /Marie dit être déjà dans la liste/);
  await registered(first); // rien ne change pour la première tant que l'organisateur n'a pas répondu
  await admin.click('#claims .btn.green');
  await registered(third);
  await visible(first, '#v-join');
  assert.match(await first.textContent('#join-notice'), /repris depuis un autre appareil/);
  assert.deepEqual(await rosterNames(admin), ['Marie', 'Marie D.']);

  // un petit malin tente de prendre la place de Marie D. : l'organisateur refuse
  const joker = await w.guest();
  await joker.waitForFunction(() => document.querySelectorAll('#join-chips li').length === 2);
  await join(joker, 'Marie D.');
  await visible(joker, '#claim-box');
  await joker.click('#claim-yes');
  await admin.waitForSelector('#claims .banner', { timeout: 12000 });
  await admin.click('#claims .btn.ghost');
  await visible(joker, '#v-join');
  assert.match(await joker.textContent('#join-notice'), /pas validé/);
  await registered(second);
  assert.deepEqual(await rosterNames(admin), ['Marie', 'Marie D.']);
  w.assertNoErrors();
});

test('même prénom envoyé en même temps : le second est refusé par l’organisateur et peut corriger', async () => {
  const w = world();
  // deux « Jo » s'inscrivent avant que l'organisateur n'arrive : personne ne peut voir le doublon
  const a = await w.guest('Jo');
  const b = await w.guest('Jo');
  await visible(a, '#v-wait');
  await visible(b, '#v-wait');
  const admin = await w.activeAdmin();
  await rosterCount(admin, 1);
  // l'un des deux est inscrit, l'autre revient au formulaire avec la question
  const loser = await Promise.race([
    visible(a, '#claim-box', 15000).then(() => a),
    visible(b, '#claim-box', 15000).then(() => b),
  ]);
  const winner = loser === a ? b : a;
  await registered(winner);
  await loser.click('#claim-no');
  await loser.fill('#name-input', 'Jo B.');
  await loser.click('#join-btn');
  await registered(loser);
  await rosterCount(admin, 2);
  w.assertNoErrors();
});

test('l’organisateur retire un prénom ; le participant peut changer de prénom', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const a = await w.guest('Zoé');
  const b = await w.guest('Farceur');
  await rosterCount(admin, 2);

  await admin.click('#roster li:nth-child(2) .icon-btn:not(.mute)');
  await confirmModal(admin);
  await rosterCount(admin, 1);
  await visible(b, '#v-join');
  assert.match(await b.textContent('#join-notice'), /enlevé ton prénom de la liste/);
  // il peut se réinscrire
  await b.fill('#name-input', 'Noé');
  await b.click('#join-btn');
  await registered(b);
  await rosterCount(admin, 2);

  // changer de prénom de soi-même
  await a.click('#leave-btn');
  await visible(a, '#v-join');
  await rosterCount(admin, 1);
  await a.fill('#name-input', 'Zoé L.');
  await a.click('#join-btn');
  await registered(a);
  await rosterCount(admin, 2);
  assert.deepEqual((await rosterNames(admin)).sort(), ['Noé', 'Zoé L.']);
  w.assertNoErrors();
});

test('refaire le tirage : tout le monde repasse en salle d’attente puis reçoit un nouveau résultat', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const people = {};
  for (const name of ['Ana', 'Ben', 'Cléo']) people[name] = await w.guest(name);
  await rosterCount(admin, 3);
  // l'organisateur ne s'est pas inscrit : on le lui signale avant de lancer
  await admin.click('#draw-btn');
  assert.match(await admin.textContent('.modal'), /tu n'es pas dans la liste/);
  await confirmModal(admin);
  const first = {};
  for (const [name, page] of Object.entries(people)) first[name] = await revealedName(page);
  assertValidDraw(first);

  await admin.click('#redraw-btn');
  await confirmModal(admin);
  for (const page of Object.values(people)) await registered(page);
  await visible(people.Ana, '#wait-redo'); // « on rebat les cartes » reste affiché, même pour qui regardait ailleurs
  await visible(admin, '#lobby-actions');

  // un retardataire en profite pour s'inscrire
  people.Dina = await w.guest('Dina');
  await rosterCount(admin, 4);
  await draw(admin);
  const second = {};
  for (const [name, page] of Object.entries(people)) second[name] = await revealedName(page);
  assertValidDraw(second);
  assert.equal(Object.keys(second).length, 4);
  w.assertNoErrors();
});

test('après le tirage : un inconnu est refusé, un participant récupère son tirage sur un nouvel appareil', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const people = {};
  for (const name of ['Ana', 'Ben', 'Cléo']) people[name] = await w.guest(name);
  await rosterCount(admin, 3);
  await draw(admin);
  const results = {};
  for (const [name, page] of Object.entries(people)) results[name] = await revealedName(page);

  // un inconnu
  const stranger = await w.guest();
  await visible(stranger, '#v-closed');
  await stranger.fill('#claim-input', 'Intrus');
  await stranger.click('#claim-btn');
  await stranger.waitForFunction(() => /ne fait pas partie/.test(document.querySelector('#closed-notice').textContent), null, { timeout: 12000 });

  // Ben a changé de téléphone
  const newBen = await w.guest();
  await visible(newBen, '#v-closed');
  await newBen.fill('#claim-input', 'ben');
  await newBen.click('#claim-btn');
  await visible(newBen, '#v-wait');
  await admin.waitForSelector('#claims .banner', { timeout: 12000 });
  assert.match(await admin.textContent('#claims'), /ben demande à récupérer/);
  await admin.click('#claims .btn.green');
  assert.equal(await revealedName(newBen), results.Ben);
  // l'ancien téléphone de Ben est déconnecté de son tirage
  await visible(people.Ben, '#v-closed');
  // les autres ne sont pas dérangés
  assert.equal(await people.Ana.textContent('#result-name'), results.Ana);

  // refus d'une demande
  const fake = await w.guest();
  await visible(fake, '#v-closed');
  await fake.fill('#claim-input', 'Ana');
  await fake.click('#claim-btn');
  await admin.waitForSelector('#claims .banner', { timeout: 12000 });
  await admin.click('#claims .btn.ghost');
  await fake.waitForFunction(() => /pas validé/.test(document.querySelector('#closed-notice').textContent), null, { timeout: 12000 });
  assert.equal(await people.Ana.textContent('#result-name'), results.Ana);
  w.assertNoErrors();
});

test('l’organisateur recharge sa page : rien n’est perdu, avant comme après le tirage', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  await join(admin, 'Chef');
  const a = await w.guest('Ana');
  const b = await w.guest('Ben');
  await rosterCount(admin, 3);

  await admin.reload();
  await visible(admin, '#a-main');
  await rosterCount(admin, 3);
  await registered(a);
  await registered(admin);

  await draw(admin);
  const results = { Chef: await revealedName(admin), Ana: await revealedName(a), Ben: await revealedName(b) };
  assertValidDraw(results);

  await admin.reload();
  await visible(admin, '#drawn-actions');
  await visible(admin, '#result-hidden');
  await admin.click('#reveal-btn');
  assert.equal(await revealedName(admin), results.Chef);
  // les participants gardent leur résultat et ne sont pas renvoyés au formulaire
  await a.waitForTimeout(1500);
  assert.equal(await a.textContent('#result-name'), results.Ana);
  await admin.click('#export-btn');
  const [download] = await Promise.all([admin.waitForEvent('download'), confirmModal(admin)]);
  const text = readFileSync(await download.path(), 'utf8');
  for (const [from, to] of Object.entries(results)) assert.match(text, new RegExp(`^${from}\\s+→ {2}${to}\\r$`, 'm'));
  w.assertNoErrors();
});

test('un participant absent pendant le tirage reçoit son résultat en revenant', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const a = await w.guest('Ana');
  const b = await w.guest('Ben');
  const c = await w.guest('Cléo');
  await rosterCount(admin, 3);
  await registered(c);
  // Cléo ferme son navigateur
  const saved = await c.context().storageState();
  await c.context().close();

  await draw(admin);
  const results = { Ana: await revealedName(a), Ben: await revealedName(b) };
  await admin.waitForFunction(() => document.querySelectorAll('#roster .tag.ok').length === 2, null, { timeout: 12000 });

  // elle revient plus tard : son tirage l'attend
  const back = await w.guest(null, { storageState: saved });
  results['Cléo'] = await revealedName(back);
  assertValidDraw(results);
  await admin.waitForFunction(() => document.querySelectorAll('#roster .tag.ok').length === 3, null, { timeout: 12000 });
  w.assertNoErrors();
});

test('un relais tombe en panne : le tirage passe par l’autre', async () => {
  const own = [await startBroker(), await startBroker()];
  try {
    const w = world({ relais: own });
    const admin = await w.activeAdmin();
    const a = await w.guest('Ana');
    const b = await w.guest('Ben');
    await rosterCount(admin, 2);
    await own[0].close();
    const c = await w.guest('Cléo'); // arrive alors qu'un relais est déjà mort
    await rosterCount(admin, 3);
    await draw(admin);
    const results = { Ana: await revealedName(a), Ben: await revealedName(b), 'Cléo': await revealedName(c) };
    assertValidDraw(results);
  } finally {
    for (const b of own) await b.close().catch(() => {});
  }
});

test('tous les relais redémarrent (leurs mémoires sont vidées) : tout se remet d’aplomb tout seul', async () => {
  const first = await startBroker();
  const port = first.port;
  let current = first;
  try {
    const w = world({ relais: [first] });
    const admin = await w.activeAdmin();
    const a = await w.guest('Ana');
    const b = await w.guest('Ben');
    await rosterCount(admin, 2);
    await registered(a);
    await current.close();
    await admin.waitForFunction(() => /Reconnexion/.test(document.querySelector('#host-status .label').textContent), null, { timeout: 15000 });
    current = await startBroker(port);
    await admin.waitForFunction(() => /en ligne/.test(document.querySelector('#host-status .label').textContent), null, { timeout: 30000 });
    await registered(a);
    await registered(b);
    await draw(admin);
    assertValidDraw({ Ana: await revealedName(a), Ben: await revealedName(b) });
  } finally {
    await current.close().catch(() => {});
  }
});

test('deux onglets organisateur dans le même navigateur : un seul atelier actif', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const second = await admin.context().newPage();
  await second.goto(w.adminUrl);
  await visible(second, '#a-locked');
  // le bloc participant fonctionne quand même dans le second onglet
  await visible(second, '#v-join');
  await admin.close();
  await visible(second, '#a-main', 15000);
});

test('onglet organisateur resté ouvert ailleurs : « utiliser cet onglet » le met en pause sans rien perdre', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const a = await w.guest('Ana');
  await rosterCount(admin, 1);
  const second = await admin.context().newPage();
  await second.goto(w.adminUrl);
  await visible(second, '#a-locked');
  await second.click('#locked-steal');
  await visible(second, '#a-main', 15000);
  await rosterCount(second, 1);
  await visible(admin, '#a-locked', 15000);
  assert.match(await admin.textContent('#locked-title'), /repris dans un autre onglet/);
  await registered(a);
  // et on peut revenir au premier onglet de la même façon
  await admin.click('#locked-steal');
  await visible(admin, '#a-main', 15000);
  await visible(second, '#a-locked', 15000);
  await rosterCount(admin, 1);
});

test('un autre appareil ouvre /admin : pas de vol silencieux, prise de main explicite', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const a = await w.guest('Ana');
  await rosterCount(admin, 1);

  const other = await w.admin();
  await visible(other, '#a-conflict', 15000);
  await visible(other, '#conflict-guest');
  assert.equal(await other.isVisible('#conflict-resume'), false);
  // rien n'a bougé pour les autres
  await registered(a);
  assert.deepEqual(await rosterNames(admin), ['Ana']);

  await other.click('#conflict-takeover');
  await confirmModal(other);
  await visible(other, '#a-main');
  await visible(admin, '#a-conflict', 15000);
  assert.match(await admin.textContent('#conflict-title'), /pris la main/);
  await visible(a, '#v-join');
  assert.match(await a.textContent('#join-notice'), /remis le tirage à zéro/);
  // Ana se réinscrit auprès du nouvel organisateur
  await a.click('#join-btn');
  await registered(a);
  await rosterCount(other, 1);
  w.assertNoErrors();
});

test('un ancien tirage laissé par un organisateur absent n’est pas écrasé sans confirmation', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const a = await w.guest('Ana');
  const b = await w.guest('Ben');
  await rosterCount(admin, 2);
  await draw(admin);
  const before = await revealedName(a);
  await revealedName(b);
  const saved = await admin.context().storageState();
  await admin.context().close(); // l'organisateur ferme tout

  const curious = await w.admin();
  await visible(curious, '#a-conflict', 15000);
  await a.waitForTimeout(1500);
  assert.equal(await a.textContent('#result-name'), before, 'le résultat d’Ana est intact');

  // le curieux insiste et démarre un nouveau tirage : Ana garde quand même son résultat
  await curious.click('#conflict-takeover');
  await confirmModal(curious);
  await visible(curious, '#a-main');
  await visible(a, '#result-moved', 15000);
  assert.equal(await a.textContent('#result-name'), before);

  // l'organisateur d'origine revient : son tirage est conservé, exportable, et il peut le reprendre
  const back = await w.admin({ storageState: saved });
  await visible(back, '#a-conflict', 15000);
  assert.match(await back.textContent('#conflict-title'), /pris la main/);
  assert.match(await back.textContent('#conflict-mine'), /2 participants, tirage déjà fait/);
  await back.click('#conflict-export');
  const [download] = await Promise.all([back.waitForEvent('download'), confirmModal(back)]);
  assert.match(readFileSync(await download.path(), 'utf8'), /Ana\s+→ {2}Ben/);
  await back.click('#conflict-resume');
  await confirmModal(back);
  await visible(back, '#a-main', 15000);
  await visible(back, '#drawn-actions');
  await visible(curious, '#a-conflict', 15000);
  await a.waitForSelector('#result-moved', { state: 'hidden', timeout: 15000 });
  assert.equal(await revealedName(a), before);
  w.assertNoErrors();
});

test('inscriptions laissées sur un relais : une récente est reprise (hors ligne), une très ancienne est ignorée et effacée', async () => {
  const w = world();
  const room = await deriveRoom(NAMESPACE, w.salon);
  const client = mqtt.connect(brokers[0].url, { clientId: `fantome-${Date.now()}` });
  await new Promise((resolve, reject) => {
    client.on('connect', resolve);
    client.on('error', reject);
  });
  const publishJoin = async (pid, name, at) => {
    const identity = await newIdentity();
    const topic = `${room.topicBase}/p/${pid}`;
    const payload = await seal(room.key, { v: 1, t: 'join', pid, name, pub: identity.pub, sid: null, got: null, at }, topic);
    await new Promise((resolve, reject) => client.publish(topic, payload, { qos: 1, retain: true }, (err) => (err ? reject(err) : resolve())));
  };
  try {
    await publishJoin('recent000001', 'Tonton Marc', Date.now() - 3600 * 1000);
    await publishJoin('ancien000001', 'Vieux Fantôme', Date.now() - 30 * 24 * 3600 * 1000);

    const admin = await w.activeAdmin();
    await rosterCount(admin, 1);
    assert.deepEqual(await rosterNames(admin), ['Tonton Marc']);
    assert.match(await admin.textContent('#roster li'), /hors ligne/);

    // la fiche périmée a été effacée du relais ; la récente y est toujours
    const kept = [];
    await new Promise((resolve) => setTimeout(resolve, 600));
    client.on('message', (topic, payload, packet) => {
      if (packet.retain && payload.length) kept.push(topic);
    });
    await new Promise((resolve, reject) => client.subscribe(`${room.topicBase}/p/+`, { qos: 1 }, (err) => (err ? reject(err) : resolve())));
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.deepEqual(kept, [`${room.topicBase}/p/recent000001`]);
  } finally {
    await new Promise((resolve) => client.end(true, {}, resolve));
  }
  w.assertNoErrors();
});

test('deux salons ne se mélangent pas', async () => {
  const w1 = world();
  const w2 = world();
  const admin1 = await w1.activeAdmin();
  const admin2 = await w2.activeAdmin();
  await w1.guest('Ana');
  await w2.guest('Zed');
  await rosterCount(admin1, 1);
  await rosterCount(admin2, 1);
  assert.deepEqual(await rosterNames(admin1), ['Ana']);
  assert.deepEqual(await rosterNames(admin2), ['Zed']);
});

test('un prénom piégé est affiché comme du texte, jamais exécuté', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const evil = '<img src=x onerror=a()>';
  const a = await w.guest(evil);
  const b = await w.guest('Ben');
  await rosterCount(admin, 2);
  assert.deepEqual(await rosterNames(admin), [evil, 'Ben']);
  await draw(admin);
  assert.equal(await revealedName(b), evil);
  await revealedName(a);
  for (const page of [admin, a, b]) {
    assert.equal(await page.$$eval('#guest-root img, #host-root img', (n) => n.length), 0);
  }
  w.assertNoErrors();
});

test('préférence « réduire les animations » : ni compte à rebours ni roue, le cadeau s’ouvre directement', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const a = await w.guest('Ana', { reducedMotion: true });
  const b = await w.guest('Ben', { reducedMotion: true });
  await rosterCount(admin, 2);
  await draw(admin);
  assert.equal(await revealedName(a), 'Ben');
  assert.equal(await revealedName(b), 'Ana');
  w.assertNoErrors();
});

test('secret : sur les relais, aucun prénom en clair, et les tirages ne sont lisibles que par leur destinataire', async () => {
  const w = world();
  const seen = [];
  const sniffer = mqtt.connect(brokers[0].url, { clientId: `espion-${Date.now()}` });
  await new Promise((resolve, reject) => {
    sniffer.on('connect', () => sniffer.subscribe('#', (err) => (err ? reject(err) : resolve())));
    sniffer.on('error', reject);
  });
  sniffer.on('message', (topic, payload) => seen.push({ topic, text: payload.toString() }));

  const admin = await w.activeAdmin();
  const names = ['Capucine', 'Barnabé', 'Philomène'];
  const pages = [];
  for (const name of names) pages.push(await w.guest(name));
  await rosterCount(admin, 3);
  await draw(admin);
  for (const page of pages) await revealedName(page);
  await admin.waitForFunction(() => document.querySelectorAll('#roster .tag.ok').length === 3, null, { timeout: 12000 });
  await new Promise((resolve) => sniffer.end(false, {}, resolve));

  const room = await deriveRoom(NAMESPACE, w.salon);
  const mine = seen.filter((m) => m.topic.startsWith(`${room.topicBase}/`));
  assert.ok(mine.length > 10, 'l’espion a bien capté le trafic du salon');
  // 1. rien de lisible sans la clé du salon
  for (const m of mine) {
    for (const name of names) assert.ok(!m.text.includes(name), 'prénom en clair sur le relais');
    assert.ok(!m.topic.includes(w.salon), 'nom du salon en clair dans le sujet');
  }
  // 2. même avec la clé du salon (un participant curieux), les tirages restent chiffrés et de taille identique
  const results = [];
  for (const m of mine) {
    if (!m.text || !/\/r\/[a-z0-9]+$/.test(m.topic)) continue;
    const msg = await unseal(room.key, m.text, m.topic);
    assert.ok(msg, 'enveloppe de salon lisible avec la clé du salon');
    assert.equal(await unseal(room.key, m.text, `${m.topic}x`), null, 'une enveloppe ne vaut que sur son sujet');
    assert.equal(msg.t, 'result');
    assert.deepEqual(Object.keys(msg).sort(), ['box', 'host', 'pid', 'round', 'sid', 't', 'v']);
    for (const name of names) assert.ok(!JSON.stringify(msg).includes(name));
    results.push(msg);
  }
  assert.ok(results.length >= 3);
  assert.equal(new Set(results.map((r) => r.box.length)).size, 1, 'tous les tirages chiffrés font la même taille');
  w.assertNoErrors();
});

/* ------------------------------------------------------------------ */
/* Mot de passe de l'atelier                                          */
/* ------------------------------------------------------------------ */

test('mot de passe : /admin verrouillé, mauvais mot de passe refusé, bon mot de passe retenu, verrouillage', async () => {
  const w = world();
  const page = await w.newPage(w.adminUrl, 'admin');
  await visible(page, '#gate');
  // rien de l'atelier (ni du tirage) n'est chargé avant le mot de passe
  assert.equal(await page.$$eval('#host-root *, #guest-root *', (nodes) => nodes.length), 0);
  await page.fill('#gate-input', 'pas le bon');
  await page.click('#gate-btn');
  await page.waitForFunction(() => /incorrect/.test(document.querySelector('#gate-error').textContent), null, { timeout: 12000 });
  assert.equal(await page.isVisible('#gate'), true);
  // le mot de passe n'est jamais gardé : seule une clé qui en est dérivée l'est
  await page.fill('#gate-input', `  ${TEST_PASSWORD} `);
  await page.click('#gate-btn');
  await visible(page, '#a-main', 15000);
  const stored = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  assert.ok(!stored.includes(TEST_PASSWORD), 'le mot de passe ne doit pas être stocké');
  // retenu sur cet appareil
  await page.reload();
  await visible(page, '#a-main', 15000);
  assert.equal(await page.isVisible('#gate'), false);
  // une clé trafiquée ne suffit pas
  await page.evaluate(() => localStorage.setItem('santa-secret:v1:atelier', JSON.stringify({ key: 'A'.repeat(43) })));
  await page.reload();
  await visible(page, '#gate');
  await page.fill('#gate-input', TEST_PASSWORD);
  await page.click('#gate-btn');
  await visible(page, '#a-main', 15000);
  // verrouiller l'atelier sur cet appareil
  await page.click('#lock-btn');
  await visible(page, '#gate');
  // la page des participants, elle, reste ouverte à tous
  const guest = await w.guest();
  await visible(guest, '#v-join');
  w.assertNoErrors();
});

/* ------------------------------------------------------------------ */
/* Chat                                                               */
/* ------------------------------------------------------------------ */

test('chat : réservé aux inscrits, en direct, historique pour les retardataires, modération, vidé par la réinitialisation', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  // l'organisateur, même sans être inscrit, a le chat (il y écrit en tant qu'« organisateur »)
  await visible(admin, '#chat');
  const camille = await w.guest();
  await visible(camille, '#v-join');
  assert.equal(await camille.isVisible('#chat'), false, 'pas de chat avant d’avoir validé son prénom');
  await join(camille, 'Camille');
  await registered(camille);
  await visible(camille, '#chat');
  await visible(camille, '.chat-empty');

  await say(camille, 'Salut tout le monde 🎄');
  await chatCount(admin, 1);
  assert.deepEqual(await chatTexts(admin), ['Camille: Salut tout le monde 🎄']);
  await chatCount(camille, 1);
  assert.deepEqual(await chatTexts(camille), ['Salut tout le monde 🎄'], 'mon message, sans mon nom');

  await say(admin, 'Bienvenue au tirage !');
  await chatCount(camille, 2);
  assert.match((await chatTexts(camille))[1], /organisateur: Bienvenue au tirage !/);

  // un retardataire retrouve l'historique dès qu'il est inscrit
  const theo = await w.guest('Théo');
  await registered(theo);
  await chatCount(theo, 2);

  // un message piégé reste du texte
  await say(theo, '<img src=x onerror="window.__pwned=1">');
  await chatCount(camille, 3);
  assert.match((await chatTexts(camille))[2], /^Théo: <img src=x onerror=/);
  assert.equal(await camille.evaluate(() => window.__pwned), undefined);
  assert.equal(await admin.evaluate(() => window.__pwned), undefined);

  // GIF de la collection du site
  await theo.click('#chat-gif-btn');
  await visible(theo, '#chat-gifs');
  await theo.click('.chat-gif-pick >> nth=0');
  await chatCount(camille, 4);
  await camille.waitForFunction(() => {
    const img = document.querySelector('#chat-log .msg:last-child img.msg-gif');
    return !!img && /\/santa-secret\/gifs\/[a-z0-9-]+\.gif\?v=[A-Za-z0-9._-]+$/.test(img.src) && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 12000 });
  assert.equal(await theo.isVisible('#chat-gifs'), false, 'le panneau se referme après l’envoi');

  // lien Giphy collé : converti en adresse d'image (les images Giphy sont simulées ici)
  for (const page of [admin, camille, theo]) {
    await page.route('https://media.giphy.com/**', (route) => route.fulfill({ path: path.join(repoRoot, 'santa-secret/gifs/sapin.gif'), contentType: 'image/gif' }));
  }
  await camille.click('#chat-gif-btn');
  await camille.fill('#chat-gif-input', 'https://evil.example/x.gif');
  await camille.click('#chat-gif-form button[type="submit"]');
  await visible(camille, '#chat-gif-error');
  await camille.fill('#chat-gif-input', 'https://giphy.com/gifs/christmas-santa-AbCd1234Ef');
  await camille.click('#chat-gif-form button[type="submit"]');
  await chatCount(theo, 5);
  assert.equal(await theo.getAttribute('#chat-log .msg:last-child img.msg-gif', 'src'), 'https://media.giphy.com/media/AbCd1234Ef/giphy.gif');

  // l'organisateur supprime le message piégé : il disparaît chez tout le monde
  await admin.click('#chat-log .msg:nth-child(3) .msg-del');
  await chatCount(camille, 4);
  assert.ok(!(await chatTexts(camille)).some((t) => t.includes('<img')));
  assert.match(await admin.textContent('#chat-clear-btn'), /4 messages/);

  // tout réinitialiser vide aussi le chat
  await admin.click('#reset-btn');
  await confirmModal(admin);
  await visible(camille, '#v-join');
  assert.equal(await camille.isVisible('#chat'), false);
  await camille.click('#join-btn');
  await registered(camille);
  await visible(camille, '#chat');
  await visible(camille, '.chat-empty');
  await visible(admin, '.chat-empty');
  w.assertNoErrors();
});

test('chat : l’organisateur inscrit écrit avec son prénom ; rien ne se perd au rechargement ; « vider le chat »', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  await join(admin, 'Vincent');
  await registered(admin);
  const ana = await w.guest('Ana');
  await registered(ana);
  await say(admin, 'Coucou Ana');
  await chatCount(ana, 1);
  assert.deepEqual(await chatTexts(ana), ['Vincent: Coucou Ana']);
  // fluidité : un nouveau message s'ajoute sans recréer (ni réanimer) ceux déjà affichés
  await admin.waitForFunction(() => !document.querySelector('#chat-log .msg.enter'), null, { timeout: 5000 });
  await admin.$eval('#chat-log .msg', (node) => { node.__kept = true; });
  await say(ana, 'Coucou !');
  await chatCount(admin, 2);
  assert.equal(await admin.$eval('#chat-log .msg', (node) => node.__kept === true && !node.classList.contains('enter')), true);

  // rechargements : l'organisateur garde l'historique, le participant le retrouve
  await admin.reload();
  await visible(admin, '#a-main', 15000);
  await chatCount(admin, 2);
  await ana.reload();
  await registered(ana);
  await chatCount(ana, 2);
  assert.deepEqual(await chatTexts(ana), ['Vincent: Coucou Ana', 'Coucou !']);

  // le chat reste ouvert après le tirage
  const ben = await w.guest('Ben');
  await registered(ben);
  await draw(admin);
  await revealedName(ana);
  await visible(ana, '#chat');
  await say(ana, 'Trop bien 🎁');
  await chatCount(ben, 3);

  // liste noire (pour rire) : TOUS les messages d'Ana, même déjà écrits, sont remplacés chez tout le monde
  await admin.click('#roster li:has-text("Ana") .mute');
  const blocked = "Ana est bloqué parce qu'il dit des trucs limite.";
  await ben.waitForFunction(() => document.querySelectorAll('#chat-log .msg.blocked').length === 2, null, { timeout: 12000 });
  assert.deepEqual(await chatTexts(ben), ['Vincent: Coucou Ana', `Ana: ${blocked}`, blocked]);
  assert.equal(await ben.$eval('#chat-log .msg.blocked .msg-scream', (n) => n.textContent), '😱');
  assert.equal(await ben.$eval('#chat-log .msg.blocked .msg-bubble', (n) => getComputedStyle(n).backgroundColor), 'rgb(214, 40, 57)');
  assert.ok(!(await ben.textContent('#chat-log')).includes('Trop bien'), 'le message d’origine ne circule plus');
  await say(ana, 'Pas juste !');
  await chatCount(ben, 4);
  assert.equal((await chatTexts(ben))[3], blocked);
  await ana.waitForFunction(() => document.querySelectorAll('#chat-log .msg.blocked').length === 3, null, { timeout: 12000 });
  // on la débloque : ses vrais messages reviennent
  await admin.click('#roster li:has-text("Ana") .mute');
  await ben.waitForFunction(() => !document.querySelector('#chat-log .msg.blocked'), null, { timeout: 12000 });
  assert.deepEqual((await chatTexts(ben)).slice(1), ['Ana: Coucou !', 'Trop bien 🎁', 'Pas juste !']);

  // appui long de l'organisateur sur le prénom d'Ana dans le chat : liste noire… puis on l'en sort
  const longPress = async () => {
    const who = admin.locator('#chat-log .msg-who', { hasText: 'Ana' }).first();
    await who.scrollIntoViewIfNeeded();
    const box = await who.boundingBox();
    await admin.mouse.move(box.x + 5, box.y + box.height / 2);
    await admin.mouse.down();
    await admin.waitForSelector('.modal', { timeout: 3000 });
    await admin.mouse.up();
  };
  await longPress();
  assert.match(await admin.textContent('.modal'), /Tous les messages de Ana/);
  await confirmModal(admin);
  await ben.waitForFunction(() => document.querySelectorAll('#chat-log .msg.blocked').length === 3, null, { timeout: 12000 });
  await admin.waitForSelector('#roster .mute.on');
  await longPress();
  assert.match(await admin.textContent('.modal'), /Sortir de la liste noire/);
  await confirmModal(admin);
  await ben.waitForFunction(() => !document.querySelector('#chat-log .msg.blocked'), null, { timeout: 12000 });
  // les participants n'ont pas ce pouvoir
  const anaName = ben.locator('#chat-log .msg-who', { hasText: 'Ana' }).first();
  await anaName.scrollIntoViewIfNeeded();
  const box = await anaName.boundingBox();
  await ben.mouse.move(box.x + 5, box.y + box.height / 2);
  await ben.mouse.down();
  await ben.waitForTimeout(900);
  await ben.mouse.up();
  assert.equal(await ben.isVisible('.modal'), false);

  // vider le chat (sans toucher au tirage)
  await admin.click('#chat-clear-btn');
  await confirmModal(admin);
  await visible(ana, '.chat-empty');
  await visible(ben, '.chat-empty');
  await visible(ana, '#result-shown');
  w.assertNoErrors();
});

test('changer de prénom pendant que l’organisateur est absent : l’ancien prénom disparaît à son retour', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const paul = await w.guest('Paul');
  await registered(paul);
  await rosterCount(admin, 1);
  const ctx = admin.context();
  await admin.close(); // l'organisateur ferme sa page

  await paul.click('#leave-btn');
  await visible(paul, '#v-join');
  await paul.fill('#name-input', 'Pierre');
  await paul.click('#join-btn');
  await visible(paul, '#v-wait');

  const back = await ctx.newPage();
  await back.goto(w.adminUrl);
  await visible(back, '#a-main', 15000);
  await back.waitForFunction(() => {
    const names = Array.from(document.querySelectorAll('#roster .nm'), (n) => n.textContent);
    return names.length === 1 && names[0] === 'Pierre';
  }, null, { timeout: 15000 });
  await registered(paul);
  w.assertNoErrors();
});

test('visiteurs sans prénom : comptés chez l’organisateur et en salle d’attente, décomptés dès qu’ils s’inscrivent ou partent', async () => {
  const w = world();
  const admin = await w.activeAdmin();
  const lookers = (page, selector, text) => page.waitForFunction(([sel, expected]) => {
    const node = document.querySelector(sel);
    return expected === '' ? !!node && node.hidden : !!node && !node.hidden && node.textContent === expected;
  }, [selector, text], { timeout: 12000 });

  // la page organisateur, elle, ne se compte pas
  await lookers(admin, '#roster-lookers', '');
  const camille = await w.guest('Camille');
  await registered(camille);
  await lookers(admin, '#roster-lookers', '');

  const curieux = await w.guest();
  await lookers(admin, '#roster-lookers', '👀 1 personne connectée n\'a pas encore entré son prénom');
  await lookers(camille, '#wait-lookers', '👀 1 personne connectée n\'a pas encore entré son prénom');
  const timide = await w.guest();
  await lookers(admin, '#roster-lookers', '👀 2 personnes connectées n\'ont pas encore entré leur prénom');
  await lookers(camille, '#wait-lookers', '👀 2 personnes connectées n\'ont pas encore entré leur prénom');

  // l'un entre son prénom : il passe dans la liste
  await join(curieux, 'Théo');
  await registered(curieux);
  await rosterCount(admin, 2);
  await lookers(admin, '#roster-lookers', '👀 1 personne connectée n\'a pas encore entré son prénom');
  await lookers(curieux, '#wait-lookers', '👀 1 personne connectée n\'a pas encore entré son prénom');

  // l'autre ferme la page : il n'est plus compté
  await timide.context().close();
  await lookers(admin, '#roster-lookers', '');
  await lookers(camille, '#wait-lookers', '');

  // l'organisateur recharge : les visiteurs se re-signalent
  const revenant = await w.guest();
  await lookers(admin, '#roster-lookers', '👀 1 personne connectée n\'a pas encore entré son prénom');
  await admin.reload();
  await unlock(admin);
  await admin.waitForSelector('#a-main:not([hidden])', { timeout: 15000 });
  await lookers(admin, '#roster-lookers', '👀 1 personne connectée n\'a pas encore entré son prénom');
  assert.ok(revenant);
  w.assertNoErrors();
});
