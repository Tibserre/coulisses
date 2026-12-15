# 0105 — La page d'un espace en tableau de bord

Statut : Acceptée (2026-12-14, maquettes de la page « 6 · Un espace » de la toile, rangée du haut, `EspaceBento` à `EspaceBentoProjetsRanger`, validées par l'utilisateur : « Oui, validé »). Précise l'ADR 0020 (ce qu'on règle sur un espace) et l'ADR 0065 (les deux options du connecteur, montrées en une réponse sur trois).

## Contexte
La page d'un espace était une longue fiche : personnes, glossaire, résumé proposé, langue, voix, théâtre, connecteur et archivage, les uns sous les autres, chacun avec sa phrase d'explication. Tout y avait le même poids, et ce qu'on y fait souvent (ajouter quelqu'un, un terme) se perdait parmi des réglages qu'on touche une fois.

## Décision
- **Un tableau de bord** : des tuiles de tailles mêlées sur une trame de 12 colonnes, chacune de la taille de son importance (quand la page a moins de 1 000 px, la colonne ouverte ou la fenêtre étroite, les tuiles passent sur deux colonnes, puis une sous 560 px, chacune gardant sa hauteur, les plus larges sur toute la largeur), un chiffre en haut à droite de celles qui comptent. Personnes (tous les visages, « Ajouter » d'abord), Glossaire (quelques termes et un champ d'ajout), Projets (leurs séances comptées, « Sans projet », « Nouveau projet »), Résumé proposé (son nom en grand), et des tuiles d'une ligne : Langue par défaut, Voix reconnues, Jeu et personnages. Les explications passent dans une infobulle (le « i » à côté du nom). Archiver l'espace passe derrière « ⋯ ». Il n'y a plus de section « Réglages ».
- **« Options du connecteur »** : une réponse sur trois, « Espace fermé », « Ouvert, sans les noms », « Ouvert, avec les noms ». Ce sont les deux réglages de l'ADR 0065, rien de neuf dans les données ; fermer l'espace laisse le réglage des noms tel quel.
- **Trois pages de détail**, ouvertes par le rond à flèche à côté du nom de la tuile, ou d'un clic ailleurs sur elle :
  - **Personnes** : Membres, Invités, Archivés, chacun sa tuile, les visages alignés sous le titre ; un champ « Chercher ou ajouter un nom » en haut à droite (Entrée ajoute un membre). Un clic sur un visage ouvre sa fiche : son nom et son rôle s'y changent, membre ou invité, archiver. Le « + » d'un invité le passe membre.
  - **Glossaire** : un terme par carte, ses graphies fautives barrées dessous ; un clic la change. Un champ ajoute plusieurs termes séparés par des virgules (une liste collée, une ligne par terme, aussi) (ce qu'ils ajouteraient se voit en tapant, les termes déjà là cochés et grisés) ; « Importer une liste » lit un fichier Excel (.xlsx, sa première feuille) ou CSV, et montre d'abord ce qu'il ajoutera ; un modèle de chacun se télécharge. « Annuler », juste après, retire tout ce qui vient d'être ajouté.
  - **Projets** : un projet par tuile à gauche, ses séances à droite ; on coche des séances puis « Déplacer vers… », ou on les glisse sur un projet. Toutes passent, ou aucune.

## Conséquences
- Les « Mots proposés » des maquettes attendent une décision (questions ouvertes, G1) : leur place reste vide jusque-là. La lecture des fichiers Excel, accordée par l'utilisateur le même jour, est faite par le service.
- La tuile « Voix reconnues » montre l'interrupteur et une pastille « Bêta » (demande de l'utilisateur, 2026-12-15) ; allumée, elle montre aussi les visages des personnes dont la voix est connue (ADR 0103), et un signe quand une séance n'a pas pu être lue.
- À l'essai (2026-12-15), l'utilisateur a demandé des tuiles d'une ligne moins hautes (« Voix reconnues », « Jeu et personnages », « Langue par défaut ») et des projets plus compacts sur leur page. La tuile « Personnes » montre 11 visages au plus, puis « Voir tout ». La liste des projets défile dans sa tuile quand elle ne tient pas.

## Alternatives écartées
- Garder la fiche, en la découpant en onglets : on cherche dans quel onglet est un réglage.
- Deux interrupteurs pour le connecteur, comme avant : le second ne voulait rien dire quand le premier était fermé.
