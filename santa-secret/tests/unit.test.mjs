// Tests unitaires du cœur logique : node --test unit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  randomInt, randomId, shuffle, derangement, drawPairs, isValidDraw,
  cleanName, isValidName, nameKey, sanitizeRoom,
  toB64u, fromB64u, deriveRoom, seal, unseal, newIdentity, isPublicKey, pairKey, sealResult, openResult,
  parseState, parseJoin, parseResult, parseNack, compareAuthority, formatExport, createStore, isId,
  MAX_NAME_LENGTH, MAX_PLAYERS, DEFAULT_ROOM, lookersText, MAX_LOOKERS,
} from '../js/core.js';

test('randomInt reste dans les bornes et couvre toutes les valeurs', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) {
    const v = randomInt(7);
    assert.ok(Number.isInteger(v) && v >= 0 && v < 7);
    seen.add(v);
  }
  assert.equal(seen.size, 7);
  assert.equal(randomInt(1), 0);
  assert.throws(() => randomInt(0));
  assert.throws(() => randomInt(1.5));
});

test('randomId : longueur et alphabet', () => {
  const id = randomId(12);
  assert.match(id, /^[a-z0-9]{12}$/);
  assert.ok(isId(id));
  assert.notEqual(randomId(12), randomId(12));
});

test('shuffle conserve les éléments sans modifier l’original', () => {
  const src = [1, 2, 3, 4, 5, 6];
  const out = shuffle(src);
  assert.deepEqual(src, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(out.slice().sort(), src);
});

test('derangement : personne ne se tire soi-même, de 2 à 60 joueurs', () => {
  for (let n = 2; n <= MAX_PLAYERS; n++) {
    for (let k = 0; k < 20; k++) {
      const p = derangement(n);
      assert.equal(p.length, n);
      assert.deepEqual(p.slice().sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
      assert.ok(p.every((v, i) => v !== i), `point fixe pour n=${n}`);
    }
  }
  assert.throws(() => derangement(1));
  assert.throws(() => derangement(0));
});

test('derangement : les 9 dérangements de 4 éléments sortent tous, à peu près équitablement', () => {
  const counts = new Map();
  const N = 9000;
  for (let i = 0; i < N; i++) {
    const key = derangement(4).join('');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  assert.equal(counts.size, 9);
  for (const [key, c] of counts) {
    // attendu 1000 chacun ; écart-type ≈ 30 -> marge très large
    assert.ok(c > 800 && c < 1200, `dérangement ${key} : ${c}`);
  }
});

test('drawPairs produit un tirage valide', () => {
  const ids = ['aaaaaa', 'bbbbbb', 'cccccc', 'dddddd', 'eeeeee'];
  for (let i = 0; i < 200; i++) {
    const pairs = drawPairs(ids);
    assert.ok(isValidDraw(ids, pairs));
    assert.deepEqual(pairs.map((p) => p.from), ids);
  }
  assert.throws(() => drawPairs(['aaaaaa', 'aaaaaa']));
  assert.throws(() => drawPairs(['aaaaaa']));
});

test('isValidDraw refuse les tirages truqués ou incomplets', () => {
  const ids = ['aaaaaa', 'bbbbbb', 'cccccc'];
  assert.ok(isValidDraw(ids, [{ from: 'aaaaaa', to: 'bbbbbb' }, { from: 'bbbbbb', to: 'cccccc' }, { from: 'cccccc', to: 'aaaaaa' }]));
  assert.ok(!isValidDraw(ids, [{ from: 'aaaaaa', to: 'aaaaaa' }, { from: 'bbbbbb', to: 'cccccc' }, { from: 'cccccc', to: 'bbbbbb' }]));
  assert.ok(!isValidDraw(ids, [{ from: 'aaaaaa', to: 'bbbbbb' }, { from: 'bbbbbb', to: 'aaaaaa' }]));
  assert.ok(!isValidDraw(ids, [{ from: 'aaaaaa', to: 'bbbbbb' }, { from: 'bbbbbb', to: 'cccccc' }, { from: 'cccccc', to: 'bbbbbb' }]));
  assert.ok(!isValidDraw(ids, null));
  assert.ok(!isValidDraw(['aaaaaa'], []));
});

test('cleanName : espaces, caractères invisibles, longueur', () => {
  assert.equal(cleanName('  Marie   Claire \n'), 'Marie Claire');
  assert.equal(cleanName('Zo\u200Bé\u202E'), 'Zoé');
  assert.equal(cleanName('e\u0301'), 'é'); // NFC
  assert.equal(cleanName(''), '');
  assert.equal(cleanName('   '), '');
  assert.equal(cleanName(null), '');
  assert.equal(cleanName(42), '');
  assert.equal(Array.from(cleanName('x'.repeat(100))).length, MAX_NAME_LENGTH);
  assert.equal(Array.from(cleanName('🎅'.repeat(40))).length, MAX_NAME_LENGTH);
  assert.equal(cleanName('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert'); // tronqué, et de toute façon affiché en texte brut
});

test('isValidName', () => {
  assert.ok(isValidName('Léa'));
  assert.ok(isValidName('Jean-Baptiste'));
  assert.ok(isValidName('Mamie Jo'));
  assert.ok(isValidName('R2'));
  assert.ok(!isValidName(''));
  assert.ok(!isValidName('---'));
  assert.ok(!isValidName('🎅'));
  assert.ok(!isValidName(' Léa'));
  assert.ok(!isValidName(undefined));
});

test('nameKey rapproche les variantes d’un même prénom', () => {
  assert.equal(nameKey('Léa'), nameKey('LEA'));
  assert.equal(nameKey('Jean-Baptiste'), nameKey('jean baptiste'));
  assert.equal(nameKey('  Zoé '), nameKey('zoe'));
  assert.notEqual(nameKey('Marie'), nameKey('Marie D.'));
  assert.notEqual(nameKey('Léa'), nameKey('Léo'));
});

test('sanitizeRoom', () => {
  assert.equal(sanitizeRoom(null), DEFAULT_ROOM);
  assert.equal(sanitizeRoom(''), DEFAULT_ROOM);
  assert.equal(sanitizeRoom('Famille Dupont 2026 !'), 'famille-dupont-2026');
  assert.equal(sanitizeRoom('Noël'), 'noel');
  assert.equal(sanitizeRoom('../../etc'), 'etc');
  assert.ok(sanitizeRoom('a'.repeat(100)).length <= 32);
  assert.match(sanitizeRoom('x'.repeat(31) + '-y'), /^[a-z0-9-]{1,32}$/);
});

test('base64url aller-retour', () => {
  const bytes = new Uint8Array(300).map((_, i) => (i * 7) % 256);
  assert.deepEqual(fromB64u(toB64u(bytes)), bytes);
  assert.ok(!/[+/=]/.test(toB64u(bytes)));
  assert.throws(() => fromB64u('pas du base64 !'));
});

test('deriveRoom : déterministe, et distinct d’un salon à l’autre', async () => {
  const a1 = await deriveRoom('ns', 'noel');
  const a2 = await deriveRoom('ns', 'noel');
  const b = await deriveRoom('ns', 'amis');
  const c = await deriveRoom('autre', 'noel');
  assert.equal(a1.topicBase, a2.topicBase);
  assert.match(a1.topicBase, /^ss1\/[0-9a-f]{24}$/);
  assert.notEqual(a1.topicBase, b.topicBase);
  assert.notEqual(a1.topicBase, c.topicBase);
  const wire = await seal(a1.key, { bonjour: 'Noël' });
  assert.deepEqual(await unseal(a2.key, wire), { bonjour: 'Noël' });
  assert.equal(await unseal(b.key, wire), null);
  assert.equal(await unseal(c.key, wire), null);
});

test('seal/unseal : IV aléatoire, rejet des messages abîmés', async () => {
  const { key } = await deriveRoom('ns', 'noel');
  const w1 = await seal(key, { n: 1 });
  const w2 = await seal(key, { n: 1 });
  assert.notEqual(w1, w2);
  assert.equal(await unseal(key, ''), null);
  assert.equal(await unseal(key, 'x'.repeat(50)), null);
  assert.equal(await unseal(key, null), null);
  assert.equal(await unseal(key, w1.slice(0, -2) + (w1.endsWith('AA') ? 'BB' : 'AA')), null);
  assert.equal(await unseal(key, await seal(key, [1, 2, 3])), null); // un tableau n'est pas un message
  assert.equal(await unseal(key, 'A'.repeat(30000)), null);
});

test('seal/unseal : une enveloppe est liée à son sujet (pas de rejeu sur un autre sujet)', async () => {
  const { key } = await deriveRoom('ns', 'noel');
  const wire = await seal(key, { t: 'leave', pid: 'aaaaaa' }, 'ss1/abc/p/aaaaaa');
  assert.deepEqual(await unseal(key, wire, 'ss1/abc/p/aaaaaa'), { t: 'leave', pid: 'aaaaaa' });
  assert.equal(await unseal(key, wire, 'ss1/abc/p/bbbbbb'), null);
  assert.equal(await unseal(key, wire), null);
});

test('tirage chiffré : seul le destinataire peut le lire', async () => {
  const host = await newIdentity();
  const alice = await newIdentity();
  const bob = await newIdentity();
  assert.ok(isPublicKey(host.pub) && isPublicKey(alice.pub));

  const ctx = { sid: 'sid123', round: 1, pid: 'alice1' };
  const hostToAlice = await pairKey(host.priv, alice.pub, host.pub, alice.pub);
  const box = await sealResult(hostToAlice, ctx, { to: 'Mamie Jo', toId: 'mamie1' });

  const aliceKey = await pairKey(alice.priv, host.pub, host.pub, alice.pub);
  assert.deepEqual(await openResult(aliceKey, ctx, box), { to: 'Mamie Jo', toId: 'mamie1' });

  const bobKey = await pairKey(bob.priv, host.pub, host.pub, bob.pub);
  assert.equal(await openResult(bobKey, ctx, box), null);
  // mauvais tour, mauvaise session, mauvais destinataire : refusé (données associées)
  assert.equal(await openResult(aliceKey, { ...ctx, round: 2 }, box), null);
  assert.equal(await openResult(aliceKey, { ...ctx, sid: 'autre1' }, box), null);
  assert.equal(await openResult(aliceKey, { ...ctx, pid: 'bobby1' }, box), null);
  assert.equal(await openResult(aliceKey, ctx, 'n-importe-quoi'), null);
});

test('tirage chiffré : même taille quel que soit le prénom', async () => {
  const host = await newIdentity();
  const guest = await newIdentity();
  const key = await pairKey(host.priv, guest.pub, host.pub, guest.pub);
  const ctx = { sid: 'sid123', round: 1, pid: 'guest1' };
  const short = await sealResult(key, ctx, { to: 'Jo', toId: 'aaaaaa' });
  const long = await sealResult(key, ctx, { to: 'É'.repeat(MAX_NAME_LENGTH), toId: 'z'.repeat(24) });
  assert.equal(short.length, long.length);
});

test('parseState valide et nettoie', () => {
  const pub = 'A'.repeat(87);
  const ok = {
    v: 1, t: 'state', host: 'hosthost', era: 5, seq: 9, sid: 'sidsid', phase: 'lobby', round: 0, hpub: pub,
    players: [{ id: 'aaaaaa', name: ' Léa ', extra: 'x' }],
  };
  const s = parseState(ok);
  assert.deepEqual(s.players, [{ id: 'aaaaaa', name: 'Léa' }]);
  assert.equal(s.inst, null);
  assert.equal(parseState({ ...ok, inst: 'abcdef12' }).inst, 'abcdef12');
  assert.equal(parseState({ ...ok, inst: '<script>' }).inst, null);
  // une « ère » est une date : celles qui prétendent venir du futur sont refusées
  assert.ok(parseState({ ...ok, era: Date.now() }));
  assert.equal(parseState({ ...ok, era: Date.now() + 10 * 86400000 }), null);
  assert.equal(parseState({ ...ok, era: Number.MAX_SAFE_INTEGER }), null);
  assert.equal(parseState({ ...ok, era: Infinity }), null);
  assert.equal(parseState({ ...ok, v: 2 }), null);
  assert.equal(parseState({ ...ok, phase: 'autre' }), null);
  assert.equal(parseState({ ...ok, era: -1 }), null);
  assert.equal(parseState({ ...ok, seq: 1.5 }), null);
  assert.equal(parseState({ ...ok, hpub: 'court' }), null);
  assert.equal(parseState({ ...ok, players: 'non' }), null);
  assert.equal(parseState({ ...ok, players: [{ id: 'aaaaaa', name: 'A' }, { id: 'aaaaaa', name: 'B' }] }), null);
  assert.equal(parseState({ ...ok, players: [{ id: '__proto__', name: 'A' }] }), null);
  assert.equal(parseState({ ...ok, players: [{ id: 'aaaaaa', name: '   ' }] }), null);
  assert.equal(parseState({ ...ok, players: Array.from({ length: MAX_PLAYERS + 1 }, (_, i) => ({ id: `p${String(i).padStart(6, '0')}`, name: 'x' })) }), null);
  assert.equal(parseState(null), null);
});

test('parseJoin', () => {
  const pub = 'B'.repeat(87);
  const base = { v: 1, t: 'join', pid: 'pidpid', pub, name: 'Théo', sid: null };
  assert.deepEqual(parseJoin(base), { pid: 'pidpid', pub, name: 'Théo', host: null, era: null, sid: null, got: null, claim: false, at: null });
  assert.equal(parseJoin({ ...base, at: 1765000000000 }).at, 1765000000000);
  assert.equal(parseJoin({ ...base, at: 'hier' }).at, null);
  assert.equal(parseJoin({ ...base, sid: 'sidsid', host: 'hosthost', era: Number.MAX_SAFE_INTEGER }), null);
  const bound = parseJoin({ ...base, sid: 'sidsid', host: 'hosthost', era: 3, got: 1, claim: true });
  assert.equal(bound.sid, 'sidsid');
  assert.equal(bound.got, 1);
  assert.equal(bound.claim, true);
  assert.equal(parseJoin({ ...base, sid: 'sidsid' }), null); // session annoncée sans organisateur
  assert.equal(parseJoin({ ...base, name: '🎅' }), null);
  assert.equal(parseJoin({ ...base, pub: 'x' }), null);
  assert.equal(parseJoin({ ...base, pid: 'A B' }), null);
  assert.equal(parseJoin({ ...base, t: 'leave' }), null);
});

test('parseResult et parseNack', () => {
  const r = { v: 1, t: 'result', host: 'hosthost', sid: 'sidsid', pid: 'pidpid', round: 1, box: 'abc' };
  assert.deepEqual(parseResult(r), { host: 'hosthost', sid: 'sidsid', pid: 'pidpid', round: 1, box: 'abc' });
  assert.equal(parseResult({ ...r, box: 'x'.repeat(601) }), null);
  assert.equal(parseResult({ ...r, round: '1' }), null);
  const n = { v: 1, t: 'nack', host: 'hosthost', sid: 'sidsid', pid: 'pidpid', reason: 'name-taken' };
  assert.deepEqual(parseNack(n), { host: 'hosthost', sid: 'sidsid', pid: 'pidpid', reason: 'name-taken' });
  assert.equal(parseNack({ ...n, reason: 'inconnu' }), null);
});

test('compareAuthority : ère, puis organisateur, puis séquence', () => {
  const a = { host: 'aaaaaa', era: 10, seq: 5 };
  assert.ok(compareAuthority({ ...a, era: 11, seq: 0 }, a) > 0);
  assert.ok(compareAuthority({ ...a, era: 9, seq: 99 }, a) < 0);
  assert.ok(compareAuthority({ ...a, seq: 6 }, a) > 0);
  assert.equal(compareAuthority({ ...a }, a), 0);
  // même ère, deux organisateurs : le plus petit identifiant l'emporte, peu importe la séquence
  assert.ok(compareAuthority({ host: 'aaaaaa', era: 10, seq: 0 }, { host: 'bbbbbb', era: 10, seq: 99 }) > 0);
  assert.ok(compareAuthority({ host: 'bbbbbb', era: 10, seq: 99 }, { host: 'aaaaaa', era: 10, seq: 0 }) < 0);
});

test('formatExport : une ligne par participant', () => {
  const txt = formatExport({
    room: 'noel',
    drawnAt: Date.UTC(2026, 11, 24, 18, 0),
    pairs: [{ from: 'Léa', to: 'Jean-Baptiste' }, { from: 'Jean-Baptiste', to: 'Théo' }, { from: 'Théo', to: 'Léa' }],
  });
  assert.match(txt, /SANTA SECRET/);
  assert.match(txt, /Participants : 3/);
  assert.match(txt, /Léa\s+→ {2}Jean-Baptiste/);
  assert.match(txt, /Jean-Baptiste {2}→ {2}Théo/);
  assert.match(txt, /Théo\s+→ {2}Léa/);
  assert.ok(txt.includes('\r\n'));
  const lines = txt.split('\r\n');
  // la liste est triée par prénom (pas dans l'ordre du tirage) et repoussée loin sous l'avertissement
  const rows = lines.filter((line) => line.includes('→'));
  assert.deepEqual(rows.map((line) => line.split('→')[0].trim()), ['Jean-Baptiste', 'Léa', 'Théo']);
  const first = lines.findIndex((line) => line.includes('→'));
  assert.ok(first > 30, 'un aperçu du fichier ne doit pas montrer les tirages');
  assert.ok(lines.slice(0, first).some((line) => /SPOILER/.test(line)));
});

test('createStore : stockage réel, et repli en mémoire si le stockage est interdit', () => {
  const data = new Map();
  const real = createStore({
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  });
  assert.equal(real.persistent, true);
  assert.equal(real.get('x'), null);
  assert.equal(real.set('x', { a: 1 }), true);
  assert.deepEqual(real.get('x'), { a: 1 });
  real.remove('x');
  assert.equal(real.get('x'), null);
  data.set('casse', '{pas du json');
  assert.equal(real.get('casse'), null);

  const forbidden = createStore({
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
    removeItem() { throw new Error('SecurityError'); },
  });
  assert.equal(forbidden.persistent, false);
  assert.equal(forbidden.set('x', { a: 2 }), false);
  assert.deepEqual(forbidden.get('x'), { a: 2 });

  const none = createStore(null);
  assert.equal(none.persistent, false);
  none.set('y', { b: 1 });
  assert.deepEqual(none.get('y'), { b: 1 });
});

/* ------------------------------------------------------------------ */
/* Chat et mot de passe                                               */
/* ------------------------------------------------------------------ */

test('chat : texte nettoyé (une ligne, pas d’invisibles, émojis composés intacts, longueur bornée)', async () => {
  const { cleanText, MAX_CHAT_TEXT } = await import('../js/core.js');
  assert.equal(cleanText('  Salut\n\ttoi  '), 'Salut toi');
  assert.equal(cleanText('a‮b​c'), 'abc', 'marques bidi et espaces invisibles retirés');
  assert.equal(cleanText('👨‍👩‍👧'), '👨‍👩‍👧', 'le liant des émojis est gardé');
  assert.equal(Array.from(cleanText('🎄'.repeat(500))).length, MAX_CHAT_TEXT);
  assert.equal(cleanText(42), '');
});

test('chat : seuls les GIF de la collection, de Giphy ou de Tenor (https) sont acceptés', async () => {
  const { cleanGif, gifFromInput } = await import('../js/core.js');
  assert.equal(cleanGif('p:sapin'), 'p:sapin');
  assert.equal(cleanGif('https://media.giphy.com/media/abc/giphy.gif?cid=x#y'), 'https://media.giphy.com/media/abc/giphy.gif');
  assert.equal(cleanGif('https://media.tenor.com/AbC/noel.gif'), 'https://media.tenor.com/AbC/noel.gif');
  for (const bad of [
    'http://media.giphy.com/media/abc/giphy.gif',
    'https://media.giphy.com.evil.com/a.gif',
    'https://evil.com/a.gif',
    'https://user:pw@media.giphy.com/a.gif',
    'https://media.giphy.com:444/a.gif',
    'https://media.giphy.com/media/abc/page.html',
    'javascript:alert(1)//.gif',
    'data:image/gif;base64,AAAA',
    'p:../etc',
    'P:sapin',
    null,
  ]) assert.equal(cleanGif(bad), null, String(bad));
  assert.equal(gifFromInput('https://giphy.com/gifs/joyeux-noel-xT0xeJpnrWC4XWblEk'), 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif');
  assert.equal(gifFromInput('giphy.com/embed/xT0xeJpnrWC4XWblEk'), 'https://media.giphy.com/media/xT0xeJpnrWC4XWblEk/giphy.gif');
  assert.equal(gifFromInput(' media1.giphy.com/media/v1.Y2lk/abc/giphy.gif '), 'https://media1.giphy.com/media/v1.Y2lk/abc/giphy.gif');
  assert.equal(gifFromInput('https://tenor.com/view/noel-gif-123'), null);
  assert.equal(gifFromInput(''), null);
});

test('chat : messages reçus validés champ par champ, historique borné en taille', async () => {
  const { parseSay, parseChat, chatWindow, cleanChatEntry, PROTOCOL, CHAT_WINDOW, MAX_WIRE_LENGTH } = await import('../js/core.js');
  const say = { v: PROTOCOL, t: 'say', pid: 'pid000001', host: 'host00001', sid: 'sid000001', id: 'msg000001', text: ' Coucou ' };
  assert.deepEqual(parseSay(say), { pid: 'pid000001', host: 'host00001', sid: 'sid000001', id: 'msg000001', text: 'Coucou', gif: null });
  assert.equal(parseSay({ ...say, text: '   ' }), null, 'message vide');
  assert.equal(parseSay({ ...say, gif: 'https://evil.com/a.gif' }), null, 'GIF refusé');
  assert.ok(parseSay({ ...say, text: undefined, gif: 'p:sapin' }), 'un GIF seul suffit');
  assert.equal(parseSay({ ...say, pid: 'X' }), null);

  const entry = { id: 'msg000001', pid: 'pid000001', name: 'Léa', text: 'Salut', at: 1 };
  assert.deepEqual(cleanChatEntry(entry), entry);
  assert.deepEqual(cleanChatEntry({ id: 'msg000002', org: true, pid: 'pid000001', name: 'Usurpateur', text: 'x', at: 2 }), { id: 'msg000002', at: 2, text: 'x', org: true });
  assert.equal(cleanChatEntry({ ...entry, name: '' }), null);
  const chat = parseChat({ v: PROTOCOL, t: 'chat', host: 'host00001', sid: 'sid000001', rev: 3, msgs: [entry, { id: 'bad' }, entry] });
  assert.equal(chat.msgs.length, 1, 'entrées abîmées ou en double ignorées');
  assert.equal(parseChat({ v: PROTOCOL, t: 'chat', host: 'host00001', sid: 'sid000001', rev: -1, msgs: [] }), null);

  // historique plein de longs messages : le paquet republié tient toujours sur le réseau
  const many = Array.from({ length: 200 }, (_, i) => ({ id: `msg${String(i).padStart(6, '0')}`, pid: 'pid000001', name: 'Léa', text: '🎄'.repeat(280), gif: 'https://media.giphy.com/media/abc/giphy.gif', at: i }));
  const win = chatWindow(many);
  assert.ok(win.length > 0 && win.length <= CHAT_WINDOW);
  assert.equal(win[win.length - 1].id, many[199].id, 'les plus récents');
  const sealedLength = Math.ceil((new TextEncoder().encode(JSON.stringify({ v: PROTOCOL, t: 'chat', host: 'host00001', sid: 'sid000001', rev: 1, msgs: win })).length + 28) / 3) * 4;
  assert.ok(sealedLength < MAX_WIRE_LENGTH, `paquet trop gros : ${sealedLength}`);
});

test('mot de passe de l’atelier : verrou publié bien formé, mauvais mots de passe refusés, clé dérivée vérifiable', async () => {
  const { ADMIN_LOCK, isLock, makeLock, unlockAdmin, isAdminKey, deriveAdminKey } = await import('../js/auth.js');
  assert.ok(isLock(ADMIN_LOCK));
  assert.ok(ADMIN_LOCK.iterations >= 600000, 'dérivation volontairement lente');
  for (const guess of ['', ' ', 'admin', 'password', 'noel', 'santa']) {
    assert.equal(await unlockAdmin(guess, ADMIN_LOCK), null, guess);
  }
  const lock = await makeLock('secret de test', 1000);
  const key = await unlockAdmin(' secret de test ', lock);
  assert.ok(key, 'espaces autour ignorés');
  assert.ok(await isAdminKey(key, lock));
  assert.equal(await unlockAdmin('Secret de test', lock), null, 'majuscules comprises');
  assert.equal(await isAdminKey(await deriveAdminKey('autre', lock), lock), false);
  assert.equal(await isAdminKey('A'.repeat(43), lock), false);
});

test('version : chaque fichier du site est appelé avec la version courante (cache des navigateurs)', async () => {
  const { check } = await import('../tools/version.mjs');
  const { version, problems } = check();
  assert.match(version, /^[A-Za-z0-9._-]+$/);
  assert.deepEqual(problems, [], 'lancer : node santa-secret/tools/version.mjs');
});

test('export .html : page autonome, sans script, prénoms échappés, triée, chaque tirage replié', async () => {
  const { formatExportHtml } = await import('../js/core.js');
  const html = formatExportHtml({
    room: 'noel',
    drawnAt: Date.UTC(2026, 11, 8, 20, 0),
    pairs: [{ from: 'Zoé', to: '<img src=x onerror=alert(1)>' }, { from: 'Ana', to: 'Zoé & "Co"' }],
  });
  assert.match(html, /^<!doctype html>/);
  assert.doesNotMatch(html, /<script|<img|https?:\/\//i);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /Zoé &amp; &quot;Co&quot;/);
  assert.ok(html.indexOf('>Ana<') < html.indexOf('>Zoé<'), 'trié par prénom');
  assert.equal((html.match(/<details>/g) || []).length, 2);
  assert.match(html, /2 participants/);
});

test('chat : liste noire, tous les messages de la personne sont remplacés avant de partir sur le réseau', async () => {
  const { chatWindow, parseChat, blockedText, PROTOCOL } = await import('../js/core.js');
  const entries = [
    { id: 'msg000001', pid: 'pid000001', name: 'Léa', text: 'secret', gif: 'p:sapin', at: 1 },
    { id: 'msg000002', pid: 'pid000002', name: 'Tom', text: 'salut', at: 2 },
    { id: 'msg000003', org: true, text: 'bienvenue', at: 3 },
  ];
  const win = chatWindow(entries, new Set(['pid000001']));
  assert.deepEqual(win[0], { id: 'msg000001', at: 1, pid: 'pid000001', name: 'Léa', text: blockedText('Léa'), blocked: true });
  assert.equal(blockedText('Léa'), "Léa est bloqué parce qu'il dit des trucs limite.");
  assert.ok(!JSON.stringify(win).includes('secret'));
  assert.deepEqual(win.slice(1), entries.slice(1));
  const parsed = parseChat({ v: PROTOCOL, t: 'chat', host: 'host00001', sid: 'sid000001', rev: 1, msgs: win });
  assert.equal(parsed.msgs[0].blocked, true);
  assert.equal(parsed.msgs[1].blocked, undefined);
  assert.deepEqual(chatWindow(entries), entries, 'sans liste noire, rien ne change');
});

test('visiteurs sans prénom : nombre transmis dans l’état et phrase affichée', () => {
  const ok = {
    v: 1, t: 'state', host: 'hosthost', era: 5, seq: 9, sid: 'sidsid', phase: 'lobby', round: 0, hpub: 'A'.repeat(87), players: [],
  };
  assert.equal(parseState(ok).look, 0);
  assert.equal(parseState({ ...ok, look: 3 }).look, 3);
  assert.equal(parseState({ ...ok, look: -2 }).look, 0);
  assert.equal(parseState({ ...ok, look: 'beaucoup' }).look, 0);
  assert.equal(parseState({ ...ok, look: 1e9 }).look, MAX_LOOKERS);
  assert.equal(lookersText(0), '');
  assert.equal(lookersText(1), '👀 1 personne connectée n\'a pas encore entré son prénom');
  assert.equal(lookersText(4), '👀 4 personnes connectées n\'ont pas encore entré leur prénom');
});
