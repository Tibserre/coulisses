# 0098 — Exporter une séance en Word et en PDF

Statut : Acceptée (2026-12-02 : demande de l'utilisateur, d'après deux testeuses qui veulent un fichier Word pour lire et partager ; écran du bouton « Exporter » validé le même jour ; dépendance native du PDF, fpdf2 et Pillow, accordée le même jour).

## Contexte
L'export ne sortait que du Markdown, en téléchargement ou dans le dossier d'export (ADR 0030, 0043). L'écran validé propose un bouton « Exporter » : quoi (tout, le résumé, la transcription), le format (Word, PDF, Markdown) et où (le dossier d'export s'il est réglé, ou « Ailleurs… »), puis « Exporté », le nom du fichier et « Montrer dans le Finder ».

## Décision
- **Le même contenu dans les trois formats** : le Markdown de l'export d'aujourd'hui, déjà rendu inerte (ni image ni lien, le HTML brut reste du texte), lu une fois en HTML par markdown-it-py (HTML brut non lu), puis :
  - **Word** par `textutil`, l'outil de macOS : aucune dépendance ;
  - **PDF** par fpdf2, avec l'Arial du Mac (et Arial Unicode pour ce qui lui manque).

  Rien n'est cherché ni envoyé ailleurs (P1).
- **Une route** : `POST /api/seances/{id}/exporter` avec `contenu` (`tout`, `resume`, `transcript`), `format` (`docx`, `pdf`, `md`), `resume` (le résumé voulu, sinon le dernier), `ou` (`dossier` ou `ailleurs`) et `remplacer`. Elle répond `fichier` (le chemin écrit ; null si l'utilisateur a fermé la fenêtre « Enregistrer ») et `resume` (le résumé exporté).
- **« Ailleurs »** : la fenêtre « Enregistrer » de macOS, ouverte par le service comme celle du choix du dossier (le service tourne sur le Mac de l'utilisateur). Elle demande elle-même avant de remplacer un fichier. Ainsi le service sait si le fichier est écrit, et où.
- **Le dossier d'export** reçoit les trois formats et les trois contenus. Un fichier du même nom n'est remplacé que si l'utilisateur le dit (409 sinon, P8).
- **Un fichier est écrit à côté, puis mis en place** : personne ne voit un fichier à moitié écrit.
- **« Montrer dans le Finder »** : `POST /api/montrer`, seulement pour un fichier que l'export de ce lancement du service vient d'écrire.

## Conséquences
- Deux dépendances : markdown-it-py (pur Python) et fpdf2, qui tire Pillow (native, environ 3 Mo) et fontTools. Le tout fait une dizaine de Mo et s'embarque dans l'app construite (à vérifier par Distribution).
- Le PDF dépend des polices Arial du Mac (`/System/Library/Fonts/Supplemental`). Si l'une manque, l'erreur le dit.
- Les anciennes routes (`GET …/export` en Markdown, `POST …/exporter-dossier`) restent tant que l'écran les utilise. L'export vers le dossier passe désormais par le même chemin.
- Un tableau du résumé reste un tableau en Word et en PDF. Les lettres d'une autre écriture passent par Arial Unicode.

## Alternatives écartées
- Le PDF imprimé par l'app du Dock (WebKit) : sans dépendance, mais il ne marcherait ni en dév dans le navigateur ni vers le dossier d'export.
- `cupsfilter` : il ne sait pas convertir du HTML ou du RTF en PDF.
- python-docx pour Word : `textutil` le fait déjà, sans dépendance.
- Un téléchargement par le navigateur : la page ne saurait ni si le fichier est enregistré, ni où, et ne pourrait pas dire « Exporté » ni « Montrer dans le Finder ».

## Précisé le 2026-12-02
- Le bouton « Exporter » en place, les anciennes routes (`GET …/export`, `POST …/exporter-dossier`) sont retirées, comme prévu ci-dessus.
- Un résumé demandé (tout, ou le résumé) mais introuvable (jamais fait, ou son fichier déplacé) est refusé avant tout choix d'endroit, jamais omis en silence (P8).
