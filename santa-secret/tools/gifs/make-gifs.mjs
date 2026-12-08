#!/usr/bin/env node
// Génère le pack de GIF animés du chat : santa-secret/gifs/<id>.gif (240 × 180, boucle infinie).
//
// Les scènes sont dessinées au canvas dans scenes.html (une fonction draw(ctx, t) par GIF, où
// t ∈ [0, 1[ est la phase de la boucle). Ce script ouvre cette page dans Chromium sans interface
// (Playwright), capture chaque image de façon déterministe, calcule une palette avec ffmpeg
// (palettegen) puis assemble le GIF avec gif-encoder.mjs (tramage ordonné, différences entre
// images et LZW avec pertes, pour rester léger). Rien n'est téléchargé : tout est calculé en local.
//
//   Régénérer tout le pack :          node santa-secret/tools/gifs/make-gifs.mjs
//   Seulement certains GIF :          node santa-secret/tools/gifs/make-gifs.mjs cadeau sapin
//   Aperçu animé dans un navigateur : node santa-secret/tools/gifs/make-gifs.mjs --serve
//
// Prérequis : Node 18+, le paquet npm « playwright » (avec son Chromium), ffmpeg dans le PATH et
// la police système « Noto Color Emoji ». Les images intermédiaires vont dans $GIF_FRAMES_DIR
// (par défaut un dossier temporaire du système), jamais dans le dépôt.
// Pour ajouter un GIF : ajouter une scène dans SCENES (scenes.html), puis relancer ce script.

import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeGif } from './gif-encoder.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.resolve(HERE, '..', '..'); // santa-secret/
const OUT = path.join(SITE, 'gifs');
const FRAMES = process.env.GIF_FRAMES_DIR || path.join(os.tmpdir(), 'santa-secret-gif-frames');
const SIZE = { width: 240, height: 180 };

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.gif': 'image/gif',
  '.png': 'image/png',
};

// Petit serveur statique local (la police du site ne se charge pas depuis file://).
function serve() {
  const server = createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    const file = path.resolve(SITE, `.${decodeURIComponent(pathname)}`);
    if (!file.startsWith(SITE + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// Palette optimale (ffmpeg palettegen) calculée sur toutes les images de la scène.
function paletteOf(dir, colors) {
  const raw = execFileSync('ffmpeg', [
    '-v', 'error',
    '-i', path.join(dir, '%03d.png'),
    '-vf', `palettegen=max_colors=${colors}:reserve_transparent=0:stats_mode=full`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
  ], { maxBuffer: 1 << 20 });
  return Array.from({ length: colors }, (_, k) => [raw[k * 3], raw[k * 3 + 1], raw[k * 3 + 2]]);
}

const args = process.argv.slice(2);
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}/tools/gifs/scenes.html`;

if (args.includes('--serve')) {
  console.log(`Aperçu des scènes : ${base}  (Ctrl+C pour arrêter)`);
} else {
  const { chromium } = require('playwright');
  const browser = await chromium.launch();
  const results = [];
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err));
    await page.goto(`${base}?capture`);
    const scenes = await page.evaluate(async () => {
      await window.ready;
      return window.SCENES;
    });
    if (errors.length) throw errors[0];
    const unknown = args.filter((id) => !scenes.some((s) => s.id === id));
    if (unknown.length) throw new Error(`Scène(s) inconnue(s) : ${unknown.join(', ')}`);
    const wanted = args.length ? scenes.filter((s) => args.includes(s.id)) : scenes;

    await mkdir(OUT, { recursive: true });
    for (const scene of wanted) {
      const dir = path.join(FRAMES, scene.id);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      const frames = [];
      for (let f = 0; f < scene.frames; f++) {
        const { png, rgba } = await page.evaluate(([id, n]) => window.renderFrame(id, n), [scene.id, f]);
        await writeFile(path.join(dir, `${String(f).padStart(3, '0')}.png`), Buffer.from(png.slice(png.indexOf(',') + 1), 'base64'));
        frames.push(new Uint8Array(Buffer.from(rgba, 'base64')));
      }
      const { colors = 255, ...tuning } = scene.gif;
      const gif = encodeGif({ ...SIZE, frames, delay: scene.delay, palette: paletteOf(dir, colors), ...tuning });
      const out = path.join(OUT, `${scene.id}.gif`);
      await writeFile(out, gif);
      const { size } = await stat(out);
      results.push({
        id: scene.id,
        file: `gifs/${scene.id}.gif`,
        bytes: size,
        ...SIZE,
        frames: scene.frames,
        durationMs: scene.frames * scene.delay * 10,
        alt: scene.alt,
      });
      console.log(`${scene.id}.gif  ${(size / 1024).toFixed(1)} Ko  ${scene.frames} images × ${scene.delay * 10} ms`);
    }
    if (errors.length) throw errors[0];
  } finally {
    await browser.close();
    server.close();
  }
  if (process.env.GIF_JSON) console.log(JSON.stringify(results, null, 2));
}
