# Boîte à outils

Application **portable pour Windows** qui regroupe des modules HTML : outils réseau et
système, exercices et petits jeux, dans une interface avec menu, recherche et thèmes.
Elle fonctionne hors ligne, sans installation ni droits administrateur.

Les modules suivent le même format que ceux de la plateforme ASRC : un module écrit pour
l'une marche dans l'autre.

## Télécharger et lancer

1. Dans [Releases](https://github.com/MikeyBoy0/Boite-outil/releases), téléchargez
   `Boite-a-outils-<version>-win-x64.zip`.
2. Décompressez-le où vous voulez (bureau, clé USB…).
3. Lancez `Boite a outils.exe`.

Les réglages (thème, taille de la fenêtre) sont rangés dans le dossier `donnees/`, à côté
de l'exe : supprimer le dossier décompressé suffit pour tout effacer.

Sans Windows, ou pour un essai rapide, `Boite-a-outils-navigateur.html` (également dans
Releases) contient la même interface et tous les modules dans un seul fichier à ouvrir
dans un navigateur.

## Mettre à jour

Le bouton **Mises à jour** (flèche ⤓ en bas du menu) propose deux actions :

- **Mettre à jour les modules** : récupère les modules nouveaux ou modifiés de la branche
  `main` de ce dépôt, sans redémarrer. Les modules que vous avez ajoutés vous-même sont
  conservés.
- **Mettre à jour l'application** : télécharge la dernière version publiée dans
  [Releases](https://github.com/MikeyBoy0/Boite-outil/releases), remplace les fichiers et
  relance l'application. Vos modules et vos réglages sont conservés.

Au démarrage, l'application vérifie discrètement s'il y a du nouveau. Si c'est le cas, une
pastille apparaît sur le bouton. Cette vérification se coupe dans le même panneau
(« Rechercher les mises à jour au démarrage »).

Il faut une connexion à Internet pour la mise à jour. Le reste de l'application fonctionne
hors ligne.

> **Depuis une version plus ancienne que la 1.2.1** : son bouton « Mettre à jour
> l'application » échoue (fermeture sans remplacement, ou erreur EBUSY). Téléchargez la
> 1.2.1 une fois à la main depuis Releases : les mises à jour suivantes se font ensuite
> toutes seules.

## Vérifier le téléchargement

L'application n'est pas signée numériquement : Windows SmartScreen peut afficher
« Windows a protégé votre ordinateur ». Cliquez sur « Informations complémentaires » puis
« Exécuter quand même ». Pour vérifier que le fichier est bien celui publié ici, comparez
son empreinte SHA-256 :

```powershell
Get-FileHash .\Boite-a-outils-1.2.1-win-x64.zip -Algorithm SHA256
```

| Fichier (version 1.2.1) | SHA-256 |
|---|---|
| `Boite-a-outils-1.2.1-win-x64.zip` | `e2959cc883704c70886262440b9a9b2573fddd053c9ddb72a7bac4c7c8e03958` |
| `Boite-a-outils-navigateur.html` | `025879095681aebbe6193d8ff73313b678d1830d59b58ad7aeddd1887c6f7647` |

Les empreintes de chaque version sont aussi dans ses notes de version et dans le fichier
`SHA256SUMS.txt` joint à la release. La mise à jour intégrée fait cette vérification
toute seule : elle refuse un fichier dont l'empreinte ne correspond pas à celle annoncée
par GitHub.

## Modules inclus

| Outils | Exercices | Jeux |
|---|---|---|
| 📟 Aide-mémoire de commandes (Linux, CMD, PowerShell, Cisco, Git, Docker) | 📐 Calcul de sous-réseaux | 💣 Démineur |
| 🧠 Calculateur de masque avancé (calculs détaillés, VLSM, agrégation) | 🕸️ Les 7 couches OSI | 🕹️ Mange-pastilles |
| 🧮 Calculateur de sous-réseaux IPv4 | ⌨️ Trouver la bonne commande | 🐍 Snake |
| 🔣 Convertisseur binaire · hexa · octal · ASCII | 🎯 Mots de passe | 🔢 Sudoku |
| 🔢 Convertisseur de valeurs & générateur de codes | 🎚️ Résistances | 🧱 Tetris |
| 🔌 Éditeur de schéma électrique | | |
| 🖧 Éditeur de topologie réseau | | |
| 🔐 Générateur et analyseur de mots de passe | | |
| 🧅 Modèle OSI interactif | | |
| 📈 Oscilloscope virtuel & générateur de signaux | | |
| 📦 Paquets Linux — infos et commandes | | |
| 🎚️ Résistances — code couleur et associations | | |
| Tableau blanc | | |

## Ajouter un module

Déposez son fichier `.html` dans le dossier `modules/` à côté de l'exe, glissez-le sur la
fenêtre, ou cliquez sur « Ajouter un module ». Il apparaît aussitôt dans le menu, sans
refabriquer l'application.

Un module est un fragment HTML (pas de `<html>`, `<head>` ni `<body>`) qui commence par un
en-tête :

```html
<!--
title: Nom du module
category: outil            (outil, exercice ou jeu)
description: Une phrase qui s'affiche sur la page d'accueil et sert à la recherche.
-->
<style> … </style>
<h2>🧰 Nom du module</h2>
…
<script> … </script>
```

Pour suivre le thème choisi (sombre, OLED, clair et 13 couleurs d'accent), utilisez les
variables CSS fournies au lieu de couleurs fixes : `--bg`, `--bg-panel`, `--bg-panel-2`,
`--line`, `--text`, `--text-dim`, `--amber` (accent), `--teal`, `--green`, `--red`,
`--mono`, `--sans`.

Chaque module s'exécute dans un cadre isolé : il n'a pas accès au réseau, ni à
`localStorage`, ni aux autres modules.

## Fabriquer l'application

Il faut [Node.js](https://nodejs.org/) 20 ou plus récent.

```powershell
npm install        # une seule fois
npm start          # lancer en développement (lit le dossier modules/)
npm run dist       # produire dist/Boite-a-outils/ et le .zip
```

`npm run dist` copie le dossier `modules/` dans l'application portable. Pour prendre les
modules ailleurs : `$env:BAO_MODULES = "C:\chemin\vers\modules"`.

| Fichier | Rôle |
|---|---|
| `modules/` | les modules (un fichier `.html` chacun) |
| `src/` | interface (menu, recherche, thèmes), assemblée en un seul `www/index.html` |
| `lib/parse-module.js` | lecture de l'en-tête `title / category / description` d'un module |
| `main.js`, `preload.js` | Electron : fenêtre, dossier `modules/`, import, raccourcis |
| `scripts/build.js` | assemble `www/index.html` (modules intégrés pour la version navigateur) |
| `scripts/package.js` | range le dossier portable, ajoute `modules/` et le LISEZ-MOI, crée le zip |
| `scripts/make-icon.js` | régénère `assets/icon.png` depuis `assets/icon.svg` (`npm run icon`) |

## Raccourcis

| Touche | Action |
|---|---|
| `Ctrl K` ou `/` | rechercher un module |
| `Ctrl B` | afficher ou masquer le menu |
| `F5` | recharger le module |
| `F11` | plein écran |
| `Ctrl +` / `Ctrl -` / `Ctrl 0` | zoom |
| `Alt ←` / `Alt →` | module précédent / suivant dans l'historique |

## Licence

Logiciel libre sous [licence MIT](LICENSE), © 2026 MikeyBoy0 : vous pouvez l'utiliser, le
modifier et le redistribuer, y compris ses modules, à condition de garder la mention de
copyright et le texte de la licence. Il est fourni sans garantie.

L'application embarque Electron (licence MIT) et Chromium (licences BSD et autres) :
leurs textes sont fournis dans le zip (`LICENSE.electron.txt`, `LICENSES.chromium.html`).
