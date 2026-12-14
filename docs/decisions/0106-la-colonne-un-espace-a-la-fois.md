# 0106 — La colonne, un espace à la fois

Statut : Acceptée (2026-12-14 : planches « Colonne » de la toile, page 10, validées par l'utilisateur ; il a choisi le même jour que la colonne suive la séance ouverte, que « Nouvelle note » enregistre dans l'espace montré, que « En cours » attende un pourcentage de traitement donné par le service, de ne garder en bas que « Réglages », de retirer la page d'accueil, d'ouvrir à sa place la page de l'espace montré, et que son grand bouton « Enregistrer dans » disparaisse). Remplace la partie « La colonne » de 0030.

## Contexte
La colonne de 0030 montrait tous les espaces, chacun avec ses projets et ses séances, chaque ligne avec sa date, et « Accueil », « Actions de résumé », « Réglages » en lignes. Avec plusieurs espaces, elle devenait une longue liste où l'on cherchait sa troupe. Les planches proposent de ne montrer qu'un espace, celui qu'on regarde, et de passer aux autres par son nom.

## Décision
- **Un seul espace dans la colonne.** En tête, une tuile blanche : le nom de l'espace (sur deux lignes au plus, en entier dans une infobulle s'il est coupé) et, derrière lui, un menu : « Page de l'espace », les espaces ouverts (celui montré coché), « Nouvel espace », « Espaces archivés » (on y montre un espace archivé, ou on le désarchive). Sous un trait, les visages des personnes de l'espace : la ligne dit « Page de l'espace » au survol et l'ouvre (0105).
- **Quel espace.** La colonne suit ce qui est ouvert : la séance (même d'un autre espace, choisie par la recherche), la page d'un espace, l'enregistrement en cours. Choisir un espace dans son menu ouvre la page de cet espace, que la colonne suit donc aussi. Ailleurs (les réglages, les actions de résumé), elle garde le dernier espace montré, retenu par le navigateur, au lancement aussi ; à défaut, là où un enregistrement commencerait.
- **« Nouvelle note » (⌘N)** enregistre dans l'espace montré par la colonne, s'il est ouvert ; sur une séance, dans son espace et son projet, comme avant.
- **Les projets en groupes.** Chaque projet non archivé est un titre de groupe (chevron, nom, nombre de séances), puis « Sans projet ». Une séance ne montre que son titre ; dans chaque groupe, les cinq plus récentes, puis « Les N autres » (celle ouverte, et celles qui portent un point, restent visibles). Un projet archivé quitte la colonne : il reste sur la page Projets de l'espace.
- **Au survol d'une séance, « ⋮ »** : « Ranger dans un projet » (les autres projets de l'espace, « Sans projet »), « Garder l'audio », « Supprimer la séance… », confirmée par la même fenêtre que sur la page de la séance, qui dit ce qui est perdu. Au survol d'un projet, « ⋮ » : nouvelle note ou import dans ce projet, renommer, archiver.
- **« Ajouter »**, sous les groupes : « Lancer un enregistrement », « Importer un fichier… », « Nouveau projet ».
- **En bas, « Réglages » seul**, une ligne écrite (icône et nom) ; le point des gestes demandés par une mise à jour y reste (0049). Les actions de résumé, que l'utilisateur pense abandonner peu à peu, s'ouvrent depuis l'onglet « Rédaction » des Réglages.
- **Plus de page d'accueil.** Au lancement, et sur le nom « Coulisses » de la barre du haut, l'app ouvre la page de l'espace montré par la colonne. Son grand bouton « Enregistrer dans » et « ou importer un fichier » disparaissent : « Nouvelle note » (⌘N) et « Ajouter » (⌘O) les font. Ses listes « En cours » et « Récemment » aussi : la colonne montre les séances de l'espace, et « En cours » viendra en tête de la colonne. Ce qu'elle disait d'important s'affiche en tête de la page de l'espace : le service qui ne répond pas, ses erreurs de fond, ce qui est à vérifier depuis le dernier lancement, une suppression restée incomplète, les purges d'audio annoncées. Tant qu'aucun espace n'existe, l'ancienne page reste.
- Inchangés : glisser une séance sur un projet (ou « Sans projet ») pour la ranger, dans son espace seulement ; le repli des groupes retenu ; `⌘\` ; sous 1 100 px, la colonne par-dessus la page.
- **« En cours »** (enregistrement, traitement avec son pourcentage, échec), en tête de la colonne, attend que le service donne le pourcentage de traitement de chaque séance : rien n'est estimé par l'interface. D'ici là, le point de chaque séance dit son état.

## Conséquences
- On ne voit plus les autres espaces d'un coup d'œil : on y passe par le nom en tête, ou par la recherche (⌘K), qui ouvre la séance et fait suivre la colonne.
- Les actions de résumé sont à deux clics au lieu d'un.
- On ne voit plus les séances de tous les espaces sur une même page : la recherche (⌘K) les couvre toutes.
- La date ne figure plus sur les lignes : la page de la séance la dit.
- Le reste de 0030 (la coquille, les projets, la recherche, l'export vers un dossier) est inchangé.
