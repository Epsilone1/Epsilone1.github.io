// Santa Secret — fabrique le verrou (sel + empreinte) d'un nouveau mot de passe organisateur.
//   node santa-secret/tools/admin-password.mjs
// Le mot de passe est demandé au clavier (il n'apparaît ni à l'écran ni dans l'historique du terminal).
// Copie ensuite l'objet affiché à la place de ADMIN_LOCK dans js/auth.js. Le mot de passe lui-même
// ne doit jamais être écrit dans le dépôt.
import readline from 'node:readline';
import { makeLock, unlockAdmin } from '../js/auth.js';

function ask(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (text) => {
      if (text.includes(question)) process.stdout.write(text);
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

const first = process.env.SS_ADMIN_PASSWORD ?? await ask('Nouveau mot de passe : ');
const again = process.env.SS_ADMIN_PASSWORD ?? await ask('Encore une fois : ');
if (first !== again) {
  console.error('Les deux saisies ne correspondent pas.');
  process.exit(1);
}
if (first.trim().length < 4) {
  console.error('Mot de passe trop court.');
  process.exit(1);
}
const lock = await makeLock(first);
if (!(await unlockAdmin(first, lock))) throw new Error('Vérification impossible');
console.log('\nRemplace ADMIN_LOCK dans js/auth.js par :\n');
console.log(`export const ADMIN_LOCK = {\n  salt: '${lock.salt}',\n  iterations: ${lock.iterations},\n  check: '${lock.check}',\n};`);
