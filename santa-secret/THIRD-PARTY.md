# Composants tiers embarqués

Le site n'a aucune dépendance à installer : ces fichiers sont copiés tels quels dans le dépôt.

| Fichier | Projet | Version | Licence |
| --- | --- | --- | --- |
| `lib/mqtt.min.js` | [MQTT.js](https://github.com/mqttjs/MQTT.js) (client MQTT) | 5.17.0 | MIT — voir [`lib/LICENSE-mqtt.md`](lib/LICENSE-mqtt.md) |
| `lib/qrcode.mjs` | [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) de Kazuhiko Arase | 2.0.4 | MIT — mention en tête du fichier |
| `fonts/mountains-of-christmas-latin-700-normal.woff2` | Mountains of Christmas (Font Diner, Inc DBA Tart Workshop), via [Fontsource](https://fontsource.org/fonts/mountains-of-christmas) | 5.3.1 | Apache 2.0 — voir [`fonts/LICENSE-mountains-of-christmas.txt`](fonts/LICENSE-mountains-of-christmas.txt) |

Les GIF du chat (`gifs/*.gif`) sont des dessins originaux du projet (recette dans `tools/gifs/`).
Ils contiennent :

- des émojis **Noto Color Emoji** de Google (🎅 🎁 🤫 ⛄ 🦌 🤩,
  [googlefonts/noto-emoji](https://github.com/googlefonts/noto-emoji)) : police sous SIL Open Font
  License 1.1, images sous licence Apache 2.0 ;
- du texte écrit avec la police **Mountains of Christmas** ci-dessus (Apache 2.0).

« QR Code » est une marque déposée de DENSO WAVE INCORPORATED.

Les tests (`tests/`) utilisent en plus, uniquement en développement, les paquets npm `aedes`, `ws` et
`mqtt` ainsi que Playwright ; ils ne sont pas distribués avec le site. La fabrication des GIF
(`tools/gifs/`) utilise Playwright, ffmpeg et la police d'émojis du système, elle aussi uniquement
en développement.
