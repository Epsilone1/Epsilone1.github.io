// Santa Secret — numéro de version des fichiers du site (pour contourner le cache des navigateurs).
//
// GitHub Pages laisse les navigateurs garder les fichiers jusqu'à 10 minutes : après une mise en
// ligne, une page rechargée pourrait mélanger l'ancien JavaScript et le nouveau. Chaque fichier est
// donc appelé avec la version du site (« js/core.js?v=20261208-1530 ») : changer de version change
// toutes les adresses, et le navigateur télécharge les nouveaux fichiers.
//
//   node santa-secret/tools/version.mjs            -> nouvelle version (date et heure UTC)
//   node santa-secret/tools/version.mjs 2026-noel  -> version choisie
//   node santa-secret/tools/version.mjs --check    -> vérifie que tout est à la même version
//
// À lancer avant chaque mise en ligne. Les tests vérifient qu'aucun fichier n'a été oublié.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Fichiers du site qui appellent d'autres fichiers du site. */
export function siteFiles() {
  return [
    'index.html',
    'admin/index.html',
    'css/style.css',
    ...readdirSync(path.join(SITE, 'js')).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`),
  ];
}

const VERSION_RE = /export const VERSION = '([A-Za-z0-9._-]+)';/;
const RULES = [
  // HTML : <link href="…">, <script src="…"> vers nos fichiers
  /((?:href|src)=")((?:\.\.\/)?(?:js|css|lib|fonts)\/[^"?#]+\.(?:js|mjs|css|woff2))(?:\?v=[A-Za-z0-9._-]*)?(")/g,
  // JS : import … from './x.js' et import('./x.js')
  /((?:from |import\()')(\.{1,2}\/[^'?#]+\.m?js)(?:\?v=[A-Za-z0-9._-]*)?(')/g,
  // CSS : url("../fonts/…")
  /(url\(")(\.\.\/fonts\/[^"?#]+)(?:\?v=[A-Za-z0-9._-]*)?("\))/g,
];

/** Toutes les références versionnables d'un texte : [{ ref, version }] (version null si absente). */
export function references(text) {
  const out = [];
  for (const rule of RULES) {
    for (const m of text.matchAll(new RegExp(rule.source.replace('(?:\\?v=[A-Za-z0-9._-]*)?', '(\\?v=[A-Za-z0-9._-]*)?'), 'g'))) {
      out.push({ ref: m[2], version: m[3] ? m[3].slice(3) : null });
    }
  }
  return out;
}

export function currentVersion() {
  const m = readFileSync(path.join(SITE, 'js/config.js'), 'utf8').match(VERSION_RE);
  return m ? m[1] : null;
}

function apply(version) {
  for (const file of siteFiles()) {
    const full = path.join(SITE, file);
    let text = readFileSync(full, 'utf8');
    for (const rule of RULES) text = text.replace(rule, (_, a, ref, b) => `${a}${ref}?v=${version}${b}`);
    if (file === 'js/config.js') text = text.replace(VERSION_RE, `export const VERSION = '${version}';`);
    writeFileSync(full, text);
  }
}

function check() {
  const version = currentVersion();
  const problems = [];
  for (const file of siteFiles()) {
    for (const { ref, version: v } of references(readFileSync(path.join(SITE, file), 'utf8'))) {
      if (v !== version) problems.push(`${file} : ${ref} (${v ?? 'sans version'})`);
    }
  }
  return { version, problems };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2];
  if (arg === '--check') {
    const { version, problems } = check();
    if (problems.length) {
      console.error(`Version ${version} : fichiers à mettre à jour :\n${problems.join('\n')}`);
      process.exit(1);
    }
    console.log(`Tout est à la version ${version}.`);
  } else {
    const now = new Date().toISOString();
    const version = arg || `${now.slice(0, 10).replace(/-/g, '')}-${now.slice(11, 16).replace(':', '')}`;
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(version)) {
      console.error('Version invalide (lettres, chiffres, . _ - uniquement).');
      process.exit(1);
    }
    apply(version);
    const { problems } = check();
    if (problems.length) throw new Error(problems.join('\n'));
    console.log(`Site passé à la version ${version}.`);
  }
}

export { check };
