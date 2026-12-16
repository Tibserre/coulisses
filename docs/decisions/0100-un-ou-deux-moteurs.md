# 0100 — Un ou deux moteurs

Statut : Acceptée (2026-12-14 : décision de l'utilisateur, relayée par Pilotage ; ADR et migration 0017 acceptés par l'utilisateur le même jour ; les profils vocaux appris surtout du précis, décision de l'utilisateur relayée par Pilotage le même jour).

## Contexte
Le moteur publiera deux profils :
- **précis** (`chaine-retenue`, environ 6 min de calcul par heure d'audio) ;
- **rapide** (`chaine-rapide`, environ 2,7 min par heure, bon en visio, moins juste en présentiel).

L'utilisateur : « précis par défaut oui, et mode rapide, c'est ok » ; « on peut avoir un moteur ou deux » ; « pendant un enregistrement, on peut changer le moteur qui traitera la réu ». Le moteur par défaut se choisit dans les Réglages (confirmé par l'utilisateur).

Aujourd'hui, le service tient un seul profil, fixé à son démarrage. Il le montre pour toutes les versions, dans le connecteur, les versions et l'export des temps. La provenance du moteur ne dit pas quel profil a tourné.

## Décision
- **Vocabulaire.** « Moteur », dans l'interface, désigne un profil (`profile`). Le glossaire garde « moteur » (`engine`) pour l'implémentation d'une étape, et ajoute ce sens d'interface.
- **Un moteur installé** est un profil dont tous les modèles et environnements sont sur ce Mac, d'après le catalogue du moteur. On en installe un ou deux.
  - Installer télécharge ce qui manque, sur demande explicite (P1).
  - Retirer passe par le moteur (`coulisses-models`) : l'application n'efface rien elle-même. Seul part ce que ce profil est le seul à utiliser.
  - Tailles annoncées par le Moteur : précis environ 6,4 Go, rapide environ 5,3 Go, les deux environ 6,4 Go, car le précis contient le rapide. Chaque autre langue ajoute environ 1,3 Go. Retirer le précis quand le rapide reste ne libère que ce qui est propre au précis.
- **Le retrait est refusé**, avec la raison (P8) :
  - pour le dernier moteur installé ;
  - tant qu'une séance pas encore traitée l'a choisi : en enregistrement, en attente ou en cours de traitement. L'utilisateur change d'abord le moteur de ces séances.
  - Le réglage global qui désignait le moteur retiré passe à celui qui reste, et les Réglages le montrent.
- **Le moteur par défaut** est `DEFAULT_PROFILE` de `coulisses.api`, jamais un identifiant écrit dans le code. Le choix de l'utilisateur, fait dans les Réglages, se garde dans une clé de `app_setting`.
- **Chaque séance a son moteur**, dans une colonne `session.profile`, nulle tant que rien n'est choisi (migration 0017).
  - Le choix se change jusqu'à ce que la tâche soit prise, y compris pendant l'enregistrement et pendant l'attente en file (présents, `starts_at`, « Ce qui manque »).
  - Une tâche déjà en file est mise à jour avec le choix (`ChainParams.profile`), comme le fait un changement de langue. Ensuite, sa langue est revérifiée pour ce profil et `waits_for_models` est recalculé (ADR 0072).
  - Une fois la tâche prise, le choix ne change plus (409).
  - Le moteur choisi n'est pas installé : la séance attend avec « Ce qui manque », et peut passer à l'autre moteur installé.
- **Le moteur d'une version** se lit dans `ChainParams.profile` de la tâche qui l'a produite, pas dans le profil du service. Le connecteur, les versions et l'export des temps (ADR 0095, qui sort aussi ce profil) le lisent là. On demande au Moteur d'écrire aussi le profil dans sa provenance (P7).
- **Une relance** propose le moteur de la version affichée s'il est installé, et l'autre moteur installé.
  - Changer de moteur impose « Tout refaire » : une version ne mêle jamais deux moteurs.
  - Les corrections se reportent comme d'une version à l'autre (ADR 0028, 0097).
- **La fenêtre des mises à jour** (ADR 0049) et « Ce qui manque » regardent chaque moteur installé, et seulement ceux-là. Le moteur non installé ne manque pas : il s'ajoute dans les Réglages.
- **Les langues** se vérifient pour le profil de chaque séance. Le refus de supprimer une langue tient compte des séances de chacun des deux moteurs.
- **Le temps appris** (`pace`, ADR 0096 précisée) se calcule par moteur, sans mélange : le profil et la sorte de la tâche (premier traitement ou relance). Toutes les tâches portent déjà leur profil. Sans historique, l'écran prend l'ordre de grandeur que le Moteur publie pour ce profil, au lieu des 10 min par heure.
- **Les empreintes de voix** (ADR 0055, 0057). Les deux moteurs calculent les empreintes avec le même modèle WeSpeaker. Elles se comparent donc, et chaque personne garde un seul profil vocal, quel que soit le moteur d'une séance.
  - Les profils s'apprennent surtout du précis (« oui, apprends les voix surtout du précis ») : les voix y sont plus propres (83 % contre 79 % en présentiel, mesure du Moteur). Le profil d'une personne se fait des confirmations des séances traitées en précis. Celles du rapide ne servent que si la personne n'en a aucune en précis, pour qu'elle soit quand même reconnue.
  - Le profil vocal est recalculé à chaque fois, sans rien stocker : cette règle se change sans migration.
- **Ce que le Moteur doit publier** dans `coulisses.api`, pour chaque profil : son nom à montrer, une phrase, ses modèles et environnements (pour l'état installé et le retrait), et l'ordre de grandeur de son temps. L'application ne nomme aucun modèle (P6) et ne fait correspondre aucun identifiant de profil à un nom.
- **L'API pour Interface** (forme indicative, figée avec le code) :
  - `GET /api/moteurs` : chaque profil, son nom et sa phrase, s'il est installé, la place qu'il prend, s'il est le moteur par défaut, ce qui manque ;
  - `POST /api/moteurs/{profil}/installer` et `/retirer` (refus motivé) ;
  - `PUT /api/reglages/moteur` : le moteur par défaut ;
  - `PUT /api/seances/{id}/moteur` : 409 une fois la tâche prise ;
  - `SessionDetail` dit le moteur de la séance, et `pace` celui de ce moteur.

## Précisé le 2026-12-14 : les écrans validés
Écrans « choisir son moteur » validés par l'utilisateur, relayés par Design. Le Moteur a mesuré que le précis contient tout le rapide.
- **Le rapide est la base** : il est toujours là et ne se retire jamais à part. C'est le « dernier moteur installé » de la règle de retrait.
- **Seul le précis s'installe ou se retire**. Il ajoute environ 1,1 Go au rapide.
- **Retirer le précis** fait du rapide le moteur par défaut. Le refus tient toujours tant qu'une séance pas encore traitée a choisi le précis.
- **Ce que l'API donne pour chaque moteur** : s'il est installé, ce qu'il ajoute ou prend, et son temps par heure d'audio ; le moteur par défaut ; le moteur de la séance. Ce dernier se change pendant l'enregistrement et dans « Qui était là ? », jusqu'au début du traitement.
- **À l'accueil**, « Quel moteur ? » remplace l'étape 2 de l'ADR 0079 (« Ce qu'il faut pour écouter »). Les étapes 4 et 5 suivent le choix.
- **Les points sur trois** (autour d'une table, en visio, répliques courtes) viennent du moteur, comme son nom et son temps : l'interface ne les écrit pas. Tant qu'il ne les publie pas, la carte montre sa phrase.

## Précisé le 2026-12-14 : un moteur à mettre à jour
L'utilisateur, cité par le Moteur : « il faut un état de moteur "mise à jour à faire" » ; « faut pousser vraiment à changer pour être à jour ». Le Moteur v1.16.0 le donne dans `readiness(profil)` (ADR 0102 du Moteur) :
- `update` : la chaîne était installée et le moteur a avancé ;
- `outdated` : les modèles installés à une ancienne révision, qui tournent encore ;
- `replaces` : sur chaque pièce manquante, ce qu'elle remplace déjà sur ce Mac.

Ce que fait le service :
- **Trois états par moteur** dans `GET /api/moteurs` : installé, à installer, ou mise à jour à faire. Ils sont lus tels quels de `update`, jamais devinés.
- **Avec la mise à jour à faire**, le service donne aussi :
  - ce qu'elle télécharge ;
  - ce qu'elle remplace, et la place que libère la suppression des anciennes pièces une fois la mise à jour faite (ADR 0049, toujours sur décision de l'utilisateur) ;
  - depuis quand ce Mac la voit à faire.
- **« Depuis quand »** est la première fois que le service a vu `update`. Il est retenu dans `app_setting` (`engine_update_seen:<profil>`), sans migration, et effacé quand la mise à jour est faite. C'est ce qui permet d'insister avec le temps.
- **Un moteur à mettre à jour traite toujours** : ses anciens modèles tournent encore (`outdated`). Rien n'est bloqué, et rien ne se télécharge sans un clic (P1).
- **La façon de pousser** suit les trois niveaux choisis pour la mise à jour de l'app : une pastille, une carte une fois par version, puis une fenêtre au lancement au-delà de 7 jours. Design la dessine, et l'utilisateur la valide. Ce qu'une carte écartée doit retenir s'ajoute à `app_setting` de la même façon.
- **La fenêtre des mises à jour** (ADR 0049) présente une mise à jour de moteur sous ce nom, au lieu de « ce qui manque ».

## Précisé le 2026-12-15 : quand les séances attendent la mise à jour
Accord de l'utilisateur (« Oui, précise-le »). « Un moteur à mettre à jour traite toujours » et « rien n'est bloqué » ne valent que pour le premier cas :
- **Un modèle installé à une ancienne révision** (`outdated`) tourne encore : le moteur traite, la mise à jour peut attendre.
- **Un modèle remplacé par un autre** (`replaces`), ou un environnement à refaire, manque : le moteur ne traite plus. Ses séances attendent la mise à jour, sans échouer. C'est le cas de la v1.16.0 sur un Mac qui n'a que l'ancien modèle de transcription : il est commun aux deux moteurs, donc toutes les séances attendent.

`GET /api/moteurs` dit lequel des deux (`ready`) et combien de séances attendent (`waiting_sessions`). Rien ne se télécharge sans un clic, dans les deux cas (P1).

**Remplacer un modèle abîmé ou d'une ancienne révision** le supprime d'abord, puis le télécharge aussitôt, sur un seul geste de l'utilisateur : le moteur ne garde pas les deux. Si le téléchargement échoue, les séances attendent qu'il soit relancé, et l'écran le dit avant.

## Précisé le 2026-12-15 : comment elle se dit
Planches validées par l'utilisateur le 2026-12-15 (page « 9 · Les moteurs » de la toile). Elles remplacent le rythme en trois niveaux prévu le 2026-12-14 (« une carte une fois par version, puis une fenêtre au-delà de 7 jours ») :
- la pastille tout le temps, la carte une fois par jour et dès qu'une séance de plus attend, la fenêtre à chaque lancement ;
- une seule mise à jour pour les deux moteurs, puisqu'ils partagent des pièces : sa taille compte chaque pièce une fois ;
- un nouveau modèle se télécharge avant que l'ancien parte ; un modèle abîmé ou d'une ancienne révision part d'abord, et la fenêtre dit ce que cela risque avant le clic ;
- l'ancienne pièce partie sans que la nouvelle soit là (téléchargement arrêté ou refusé), le moteur ne se dit plus « à mettre à jour » mais « à installer » : seule sa carte de Réglages › Transcription le propose, et la page d'une séance qui attend y mène. Ce qui manque au seul moteur par défaut s'annonce aussi dans « Ce qui manque » ;
- ce qu'écarte la carte (le jour, le nombre de séances) est retenu par l'interface, pas dans `app_setting` : le perdre ne fait que la remontrer.

## Conséquences
- Le service ne tient plus un seul profil fixé au démarrage. `EngineModels`, les langues, la file des tâches, le connecteur, les versions et l'export des temps raisonnent par profil.
- Une migration (0017) : `session.profile`, accordée.
- Le code qui dépend de la nouvelle version du Moteur (v1.16.0 : profils, `update`, `outdated`, `replaces`, profil dans la provenance) attend qu'elle soit étiquetée.
- La spec change avec le code : §7.4 (le temps), l'enregistrement, les Réglages, la relance (« Un autre moteur viendra… », §7.6), et la phrase « un second profil ne viendra que si le banc trouve mieux en plus lent », que le rapide contredit. Il faut aussi le glossaire (« Moteur », « Profil ») et la ligne « un seul profil » du `CLAUDE.md` de l'application.

## Alternatives écartées
- Le moteur choisi seulement dans les Réglages, pour toutes les séances : l'utilisateur veut changer de moteur pendant un enregistrement.
- Le choix stocké dans les paramètres de la tâche seulement : la tâche n'existe qu'à l'arrêt de l'enregistrement, et un choix fait pendant l'enregistrement doit survivre à un redémarrage.
- Une relance partielle avec l'autre moteur : la version mêlerait deux moteurs, et son moteur serait indéfini.
- Un seul `pace` pour les deux moteurs : le rapide va deux fois plus vite, l'estimation serait fausse pour les deux.
- Un profil vocal par moteur : les empreintes viennent du même modèle et se comparent. Deux profils réduiraient de moitié ce qui reconnaît une personne.

## Précisé le 2026-12-15 : le temps par heure des Réglages
Le temps par heure d'audio de chaque moteur, dans les Réglages, est celui que ce Mac a appris (`pace`, premiers traitements), compté comme le temps restant : le plus long de « transcription + alignement » et de « séparation des voix », plus l'attribution. L'utilisateur veut la vraie estimation, quitte à ce qu'elle bouge. Tant qu'une étape n'a pas d'historique pour ce moteur, c'est le chiffre que le moteur publie.

## Précisé le 2026-12-16 : l'app d'abord
Choix de l'utilisateur, relayé par Pilotage (« oui, l'app d'abord ») : quand, au même lancement, la fenêtre de mise à jour de Coulisses s'ouvre d'elle-même (une version qui attend depuis 7 jours, ADR 0101), la fenêtre du moteur à mettre à jour attend qu'elle soit fermée, quelle que soit la réponse ; sinon rien ne change. Une nouvelle version de l'app peut changer les modèles à télécharger. Le lanceur le dit à la page par `updates.sparkleFirst` (vrai tant que sa fenêtre doit s'ouvrir ou est ouverte) ; absent, la page fait comme s'il était faux.
