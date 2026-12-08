# Santa Secret 🎅

Un tirage au sort de Père Noël secret, en direct, sans serveur : chacun entre son prénom sur son
téléphone, l'organisateur lance le tirage, et tout le monde découvre son résultat sans recharger la page.

- Page des participants : `https://epsilone1.github.io/santa-secret/`
- Page de l'organisateur : `https://epsilone1.github.io/santa-secret/admin/`

## Le soir du tirage

1. **L'organisateur** ouvre `/santa-secret/admin/` et **garde cette page ouverte, au premier plan**.
   Il peut s'inscrire lui aussi, dans le bloc tout en haut de la page.
2. Il partage le lien (bouton « Copier », « Partager » ou QR code). Chaque participant entre son
   prénom et arrive en salle d'attente.
3. Quand tout le monde est dans la liste, l'organisateur lance le tirage. Un compte à rebours démarre
   chez tout le monde, puis chacun reçoit **son cadeau à toucher** : le prénom ne s'affiche que
   lorsqu'on ouvre le cadeau, à l'abri des regards.
4. L'organisateur **exporte le fichier `.txt`** (tous les tirages) et le garde de côté sans l'ouvrir :
   c'est la sauvegarde si quelqu'un oublie son tirage.

L'organisateur peut aussi retirer un prénom, refaire le tirage, ou tout réinitialiser.

## Bon à savoir

- **Où sont les données ?** GitHub Pages ne stocke rien. La liste et le tirage vivent dans le
  navigateur de l'organisateur (c'est lui « l'hôte »), et chaque participant garde son propre résultat
  dans le sien. Un navigateur peut oublier ces données au bout de quelques jours (surtout sur iPhone) :
  d'où le fichier `.txt` et le conseil de noter son prénom.
- **Pas de mot de passe sur `/admin/`.** Quiconque ouvre cette page voit que le tirage est déjà
  organisé ailleurs et ne peut prendre la main qu'après confirmation. Dans ce cas, personne ne perd
  le résultat qu'il a déjà reçu, et l'organisateur d'origine peut « reprendre son tirage ».
- **Changement de téléphone ou de navigateur ?** Le participant entre de nouveau son prénom ; la page
  de l'organisateur affiche alors une demande à valider (« C'est bien Léa ? »).
- **Plusieurs tirages séparés** (famille, amis, collègues) : ajoute `?salon=un-nom` aux deux adresses,
  par exemple `…/santa-secret/admin/?salon=amis`. Le lien d'invitation le reprend tout seul.
  Sans ce paramètre, tout le monde partage le salon par défaut.
- **Jusqu'à 60 participants.** À partir de 4, personne ne peut deviner le tirage des autres.

## Comment les téléphones se parlent

Faute de serveur, les pages communiquent par des **relais MQTT publics et gratuits** (WebSocket
sécurisé), listés dans [`js/config.js`](js/config.js). Le site se connecte à tous à la fois : il suffit
qu'un seul fonctionne pour tout le monde.

- Tout ce qui passe par ces relais est chiffré (AES-GCM, clé dérivée du nom du salon), et chaque
  résultat est en plus chiffré pour son seul destinataire (ECDH P-256) : les autres participants ne
  peuvent pas le lire, l'organisateur ne le voit jamais à l'écran.
- Ce sont des **services de test, sans garantie de disponibilité**. Deux d'entre eux utilisent des
  ports inhabituels que certains Wi-Fi (entreprise, école, hôtel) bloquent ; les deux autres passent par
  le port 443. **Fais un essai avec deux téléphones avant le grand soir.** En cas de souci sur un
  Wi-Fi, passer en 4G/5G règle en général le problème. Le nombre de relais joignables est affiché en
  bas de la page de l'organisateur.
- Le salon par défaut est ouvert à tous ceux qui connaissent l'adresse du site : c'est un jeu de
  famille, pas un coffre-fort. Pour un peu plus de discrétion, utilise un `?salon=` difficile à deviner.

## Structure

```
index.html            page des participants
admin/index.html      page de l'organisateur (participant en haut, commandes en dessous)
css/style.css         le décor de Noël
js/core.js            logique pure : tirage, chiffrement, validation des messages, export
js/net.js             connexion aux relais (tous à la fois, reconnexions, doublons)
js/app.js             démarrage commun aux deux pages
js/guest.js           rôle « participant »
js/host.js            rôle « organisateur »
js/config.js          relais et durées
js/fx.js, js/ui.js    neige, confettis, sons, boîtes de dialogue
lib/, fonts/          bibliothèques et police embarquées (voir THIRD-PARTY.md)
tests/                tests (non nécessaires au fonctionnement du site)
```

Aucune étape de construction : ce sont des fichiers statiques.

## Tests

```
cd santa-secret/tests
npm install
npm test
```

Les tests unitaires couvrent le tirage, le chiffrement et la validation des messages. Les tests de
bout en bout ouvrent de vrais navigateurs (Playwright, à installer à part) contre des relais MQTT
lancés en local, et rejouent une soirée complète : inscriptions, tirage en direct, export,
rechargements, pannes de relais, second organisateur, changement d'appareil…

Pour essayer le site en local : `npm run serve` et `npm run relais`, puis ouvrir
`http://localhost:8080/santa-secret/admin/?relais=ws://localhost:9101,ws://localhost:9102`
(les paramètres `relais` et `rapide=1` ne sont acceptés que sur `localhost`).
