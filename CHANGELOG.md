# Journal des versions

Versions de l'application Coulisses, numérotées à la publication (ADR 0064) à partir des
messages de commit (`scripts/release.py`, convention dans `CLAUDE.md`). À chaque fusion dans
`main`, la section « Non publié » est réécrite d'après les commits : ne pas la retoucher.
La section d'une version se réécrit pour les utilisateurs après `publier.py --numeroter` :
la publication lit celle de `main`.

## v0.49.0 — 2026-12-18

### Nouveautés

- Un moteur plus net sur « qui a dit quoi » : quand deux personnes parlent en même temps, chaque instant n'est plus donné qu'à une seule voix. Les répliques se suivent mieux et sont moins hachées. Les séances déjà traitées ne changent pas ; une relance « Tout » ou « Les voix » en profite.
- Le temps de traitement appris repart de zéro avec ce moteur : l'estimation du moteur s'affiche jusqu'à ce qu'une première longue séance soit traitée.

## v0.48.0 — 2026-12-16

### Corrections

- Au lancement, quand une mise à jour de Coulisses attend depuis une semaine, sa fenêtre s'ouvre seule et passe en premier ; celle d'un moteur à mettre à jour attend qu'elle soit fermée, au lieu de s'ouvrir en même temps.

## v0.47.0 — 2026-12-15

### Nouveautés

- Dans Réglages › Transcription, le temps par heure d'audio de chaque moteur est celui de votre Mac, appris sur vos traitements, et il s'ajuste au fil des séances. Tant qu'un moteur n'a pas encore traité de séance assez longue, c'est son estimation qui s'affiche ; une infobulle dit lequel des deux vous voyez.

## v0.46.0 — 2026-12-15

### Nouveautés

- Deux moteurs au choix : le précis, par défaut, et le rapide, environ 2,5 fois plus vite et idéal en visio. On le choisit dans Réglages › Transcription, et on peut en changer pour une séance pendant l'enregistrement ou dans « Qui était là ? ».
- Un nouveau modèle de transcription, plus juste, qui écrit mieux les mots du glossaire. Quand un moteur a une mise à jour, Coulisses le dit, montre ce qu'elle apporte et la fait d'un clic.
- Dans la transcription, un clic sur un mot réécoute depuis ce mot, et un double-clic le corrige. L'heure de la réplique qui joue devient un bouton pause.
- La colonne montre un espace à la fois, avec ses projets et ses séances. « En cours », en tête, suit les enregistrements et les traitements avec leur pourcentage. L'app s'ouvre sur la page de l'espace, et les alertes sont dans la barre du haut.
- La page d'un espace devient un tableau de bord : personnes, glossaire, projets, langue et connecteur.
- Le glossaire accepte plusieurs termes d'un coup et l'import d'une liste Excel ou CSV, modèles fournis. Plusieurs séances se rangent d'un coup dans un projet. Les deux s'annulent.
- Voix reconnues (bêta) : dans un espace qui l'active, Coulisses propose le nom des voix déjà entendues. Vous confirmez toujours, d'un seul « Oui » pour toutes.
- Une nouvelle version de Coulisses se voit dans la barre du haut. Si elle attend depuis 7 jours, la fenêtre de mise à jour s'ouvre d'elle-même au lancement.
- Le temps restant d'un traitement ne se base plus que sur les longues séances, avec le moteur installé, et ses minutes défilent comme un compteur.

### Corrections

- Le préavis de suppression d'audio s'affiche avec l'icône de Coulisses.
- Un fichier abîmé, par exemple après un arrêt brutal, n'empêche plus d'ouvrir la liste des séances, de démarrer ni de reprendre un traitement.
- Les ronds des invités sont nets, et le « +N » est aligné avec les autres.

## v0.45.0 — 2026-12-11

### Nouveautés

- ⌘F cherche dans la séance ouverte : toute la transcription, même les répliques hors de l'écran, ou le résumé affiché. Les endroits trouvés sont surlignés, « 3 sur 17 » dit où vous en êtes, et les mots proches (une faute, un mot mal transcrit) sont comptés à part.
- Dans la transcription, « Remplacer » corrige l'endroit en cours, et « Tout remplacer » corrige toutes les répliques d'un coup. Un seul ⌘Z annule tout, et ces corrections suivent quand vous refaites le texte.
- Le « + » d'un espace propose d'enregistrer ou d'importer un fichier. Pendant l'envoi, une ligne en tête de l'espace montre le fichier et son pourcentage.
- Le temps restant d'un traitement apprend la vitesse de votre Mac, puis s'ajuste à l'avancement réel. Il ne remonte jamais.
- Le connecteur des assistants lit les répliques remises, à leur place dans la transcription.

## v0.44.0 — 2026-12-11

### Nouveautés

- Un bouton « Exporter », en haut à droite de chaque séance, enregistre tout, le résumé seul ou la transcription seule, en Word, en PDF ou en Markdown, dans votre dossier d'export ou ailleurs. Une fois le fichier écrit, « Montrer dans le Finder » vous y mène. Les anciens exports du menu « ⋯ » disparaissent.
- Pendant un traitement, le temps qui reste s'affiche en grand, avec l'heure du démarrage, une ligne qui avance et les trois étapes, y compris pendant une relance. À la fin, la transcription prend simplement sa place.
- Quand vous refaites le texte d'une séance que vous aviez corrigée, Coulisses vous dit si toutes vos corrections ont suivi. Sinon, il vous les propose une à une, au fil de la lecture : « Remettre votre correction ? ». Entrée la remet, Échap passe.
- Si une réplique corrigée a disparu de la nouvelle version, sa place est marquée et Coulisses demande « Remettre cette réplique ? », en nommant la voix. Une réplique remise compte ensuite dans les résumés et dans les exports. Le connecteur des assistants ne la voit pas encore.
- La fenêtre de mise à jour montre les nouveautés de chaque version que vous auriez sautée, pas seulement la dernière.

### Corrections

- Un export qui demande le résumé d'une séance qui n'en a pas est refusé, au lieu d'écrire la transcription seule sans le dire.
- Coulisses ne demande plus de reprendre une correction que la nouvelle version contient déjà.

## v0.43.0 — 2026-11-27

### Nouveautés

- Un assistant comme Claude Desktop ou Claude Code peut maintenant lire vos séances, sans rien pouvoir modifier : il cherche, lit une séance, son résumé ou sa transcription. Le connecteur est coupé d'office. On l'ouvre dans le nouvel onglet « Connecteur » des Réglages, qui dit ce que l'ouverture implique. L'extension pour Claude Desktop s'y installe d'un clic.
- Chaque espace a deux nouvelles options, fermées d'office : « Accessible au connecteur », puis « Transmettre les noms ». Sans la seconde, chaque nom devient « Personne A », « Personne B »… pour l'assistant.
- Le journal des accès, dans le même onglet, liste tout ce que l'assistant a lu, le plus récent d'abord.
- Dans « Qui parle ? », l'onde de la réplique écoutée reste précise, même sur une longue séance.
- « Exporter les temps de traitement », dans Réglages › Avancé, enregistre dans un fichier la durée de chaque traitement avec la description du Mac, pour la transmettre si vous le souhaitez.

### Corrections

- « Télécharger la transcription » ouvre de nouveau la fenêtre « Enregistrer » sans afficher à tort « Le service Coulisses ne répond pas ».

## v0.42.0 — 2026-11-24

### Nouveautés

- « Qui parle ? » permet de nommer chaque voix d'une séance : on écoute ses répliques, puis on choisit qui parle, ou on ajoute quelqu'un par l'avatar « + ». Quand une voix ressemble à une personne déjà connue, l'app demande « C'est Marie ? ».
- Sous le bouton de lecture, l'onde de la réplique écoutée : la partie déjà entendue change de couleur, et un clic dans l'onde reprend l'écoute à cet endroit. Dessous, toute la séance tient sur une ligne, avec un trait là où la voix parle.
- Un nom déjà pris pose la question « C'est la même personne ? ». Si ce n'est pas elle, l'app propose « Paul 2 ».
- L'en-tête d'une séance est rangé autour de la pile des voix : un rond par voix, vide tant qu'elle n'a pas de nom. Un clic ouvre « Qui parle ? ».
- Un clic sur le nom d'une réplique ouvre « Cette réplique est de », pour la donner à une autre voix.
- Dans la liste des personnes, une petite onde marque celles dont l'app connaît déjà la voix.
- Nouveau réglage d'espace « Jeu et personnages », allumé d'office pour une nouvelle troupe d'impro.
- L'onde d'une séance est mesurée sur son son, et elle reste après la suppression de l'audio.
- Les comptes rendus tiennent compte de la langue de la séance.
- Les infobulles sont plus claires et plus discrètes.

### Corrections

- Un fichier AIFF importé est de nouveau transcrit.
- Les noms longs de « Qui est là ? » passent sur deux lignes au lieu d'être coupés.

## v0.41.1 — 2026-11-19

### Corrections

- Le son d'une séance se recharge quand son fichier est remplacé, par exemple juste après l'enregistrement, même si sa page est restée ouverte. La lecture ne saute plus.
- La liste des langues est triée : d'abord celles qui sont sur ce Mac, puis celles à télécharger, avec leur taille. Une langue absente n'est choisie qu'une fois son téléchargement lancé ; « Plus tard » ne change rien.

## v0.41.0 — 2026-11-18

### Nouveautés

- L'écran d'enregistrement est refait. L'onde suit le son réel et défile plus vite. La pause et l'arrêt se font dans l'écran même : en pause, le temps se grise et « En pause » s'affiche au-dessus. Une ligne pleine largeur sert à ajouter une personne.

### Corrections

- Cliquer deux fois sur « Traiter » ou « Reprendre » ne lance plus deux fois le même traitement.
- La page d'une séance se met à jour quand son traitement s'arrête ou que sa reprise est refusée.
- Après l'arrêt d'un enregistrement, la page qu'on vient de quitter n'emmène plus vers la séance.
- Les présents en train d'être cochés ne se décochent plus pendant un traitement.
- L'accueil dit chaque panne du service par une phrase claire.
- L'échec de la suppression d'un modèle est expliqué en français.
- Une suppression d'audio qui échoue ne fait plus perdre ses rappels, et l'écoute d'une séance ne se prépare plus pendant que son audio est supprimé.

## v0.40.0 — 2026-11-17

### Nouveautés

- Réglages › Séances est refait. La durée de conservation de l'audio se choisit d'un clic : 7, 14, 30, 60 ou 90 jours. « Bientôt supprimés » liste les séances dont l'audio va partir, avec les jours qui restent et « Garder ». Les réglages d'enregistrement et le dossier d'export passent en cartes.
- Un second rappel avant que l'audio d'une séance soit supprimé : 7 jours avant, puis 3 jours avant, chacun par un bandeau et une notification.
- L'audio se garde 90 jours au plus. Une durée réglée plus longue redescend à 90 jours, et les suppressions proches sont annoncées de nouveau, avec tout leur préavis. Le texte des séances, lui, n'est jamais supprimé.

### Corrections

- Ce que signale l'arrêt d'un enregistrement s'affiche sous les disques, au lieu d'un bandeau à refermer.
- Les avertissements (audio bientôt supprimé, modèle manquant, micro perdu) sont écrits dans un jaune lisible.
- Un signe de ponctuation isolé est attribué à la voix du mot qu'il accompagne.

## v0.39.0 — 2026-11-11

### Nouveautés

- Un premier lancement en quelques étapes. Coulisses se présente, montre ce qu'il faut télécharger pour écouter les séances, avec la taille de chaque chose, vous laisse choisir les langues, puis télécharge sur votre accord. L'avancement se suit sans rien ouvrir, et « Plus tard » vous le repropose au lancement suivant.
- Plus besoin de compte Hugging Face. Le modèle qui sépare les voix est livré avec l'app. Ses auteurs sont cités dans Réglages › Avancé, section « Crédits ».
- Ollama devient facultatif. Sans lui, une séance est quand même transcrite, avec qui a dit quoi ; seuls le titre, les chapitres et les résumés attendent qu'il soit installé.
- Le son de l'ordinateur (Zoom, Teams, Meet…) s'autorise dès le premier lancement, au lieu de se découvrir muet après un premier enregistrement.
- Une séance à qui il manque quelque chose pour être traitée le dit en grand et propose de tout télécharger d'un coup, au lieu d'échouer.
- Réglages › Transcription montre la place prise sur ce Mac, les langues en cartes, et un seul bouton pour arrêter ou reprendre les téléchargements.
- Une installation neuve commence avec un espace nommé « Espace 1 ».
- « Mettre à jour » reste visible dans la colonne après « Plus tard ».

### Corrections

- La fenêtre qui propose de remplacer un ancien modèle ou de supprimer d'anciens composants est redessinée.
- Pendant le téléchargement de la transcription, les langues ne se disent plus toutes en téléchargement.
- Plus d'alerte vide dans Réglages › Transcription.

## v0.38.3 — 2026-11-06

### Corrections

- Les séances enregistrées avant la v0.38.2 repartent elles aussi exactement à la phrase cliquée. Au premier démarrage, Coulisses range leur son dans le nouveau format, en tâche de fond, sans perte de qualité : chaque fichier est vérifié avant que l'ancien soit supprimé, et la conversion est notée au journal. Une séance qui n'a pas pu être convertie garde ses fichiers.
- Plus de son en double. Chaque son est gardé en un seul fichier : une séance enregistrée sans le son de l'ordinateur ne prend plus les 260 Mo par heure de plus de la v0.38.2, et la copie déjà faite par cette version est retirée.

## v0.38.2 — 2026-11-04

### Corrections

- Quand on clique sur une phrase, l'écoute repart exactement à cet endroit. Avant, sur une séance enregistrée, le lecteur tombait à plusieurs secondes de la phrase cliquée, et le mot surligné prenait de l'avance sur la voix. Le son garde la même qualité, sans perte. Une séance enregistrée sans le son de l'ordinateur prend un peu plus de place (environ 260 Mo de plus par heure). Les séances enregistrées avant cette version gardent pour l'instant l'ancien comportement.

## v0.38.1 — 2026-10-30

### Corrections

- On peut maintenant enregistrer avec des AirPods, ou tout micro qui ne tourne pas à 48 kHz. Avant, « Nouvelle note » ne démarrait pas avec un tel micro. Le micro et le son de l'ordinateur sont convertis ensemble, et restent calés l'un sur l'autre. Avec des AirPods, le son de l'ordinateur perd ses aigus les plus hauts (au-delà de 12 kHz) : la voix n'est pas touchée.

## v0.38.0 — 2026-10-30

### Nouveautés depuis la 0.37.0

- Transcrire dans une autre langue. Une séance peut maintenant être transcrite en anglais, allemand, espagnol, italien ou portugais, en plus du français. Chaque langue s'ajoute une fois dans **Réglages > Transcription**, rubrique « Langues » (environ 1,3 Go par langue autre que le français, téléchargés quand vous le demandez). Chaque espace a une langue par défaut, réglée dans ses paramètres ; une séance la prend à sa création, et se change au-dessus de son titre. Une séance déjà transcrite peut être refaite dans une autre langue : « ⋯ › Refaire le traitement… › Le texte ».
- Les comptes rendus (titres, chapitres, résumés) restent rédigés en français, quelle que soit la langue de la séance. Leur qualité sur une séance dans une autre langue n'est pas encore mesurée.

### Corrections

- Une base de données mise à jour par une version de développement de Coulisses est maintenant reconnue au démarrage, avec un message qui dit quelle copie reprendre, au lieu d'une erreur plus tard.
- Si la reprise des séances qui attendaient un modèle échoue, l'app démarre quand même et le dit.

## v0.37.0 — 2026-10-29

### Nouveautés depuis la 0.36.0

- Télécharger la transcription. Dans le menu « ⋯ » d'une séance, « Télécharger la transcription (.md) » enregistre la transcription corrigée dans un fichier Markdown, dès qu'elle existe, même sans résumé.

## v0.36.0 — 2026-10-29

### Nouveautés depuis la 0.35.0

- Importer en un geste. Glissez un fichier audio ou vidéo n'importe où sur la fenêtre, ou utilisez ⌘O, « Importer un fichier… » dans le menu « ⋯ » d'un espace ou d'un projet, ou « ou importer un fichier » sur l'accueil. Le fichier va dans l'espace (et le projet) où vous l'avez demandé ; pendant que vous le glissez, la fenêtre dit où il ira. La séance s'ouvre aussitôt, et l'espace, le projet et les présents s'y changent au-dessus du titre. La fenêtre « Nouvelle note » disparaît.
- « Qui était là ? » avant le traitement d'un import. Donnez d'abord le nombre de présents, avec − et + ; leurs noms sont au choix. Puis « Lancer avec N présents » ou « Lancer sans ». Sans réponse, le traitement part seul au bout de 2 minutes, avec ce qui a été donné ; un compte à rebours le dit. Les présents cochés avant le traitement servent de minimum à la séparation des voix ; cochés après, la liste le dit et propose « Refaire les voix… ».
- Arrêter un traitement. « Arrêter le traitement », sous les disques ou dans « ⋯ », arrête un traitement que vous ne voulez finalement pas faire. Ce qui était déjà fait est gardé, et la séance dit « Traitement arrêté », avec « Reprendre » pour relancer ce qui reste.
- Supprimer une séance pendant son traitement, par exemple un fichier importé par erreur : Coulisses arrête d'abord le traitement, puis supprime la séance, en un geste. Si un programme du traitement tourne encore, rien n'est supprimé et la séance demande de réessayer un instant plus tard.
- Le moteur de traitement passe à la v1.13.2 : un traitement arrêté se termine proprement.

## v0.35.0 — 2026-10-28

### Nouveautés depuis la 0.34.0

- Enregistrer en un geste. « Nouvelle note » (⌘N) démarre l'enregistrement aussitôt, avec le micro du Mac et le son de l'ordinateur, dans l'espace où vous êtes. L'espace, le projet et les présents se corrigent pendant qu'on enregistre. Au centre, le déroulé de la séance : vos annotations, les moments marqués d'une ★ et les passages du jeu à la discussion, à leur heure.
- Les micros pendant l'enregistrement. Coupez un micro, tous les micros ou le son de l'ordinateur à tout moment : du silence est enregistré à sa place, sans décaler le reste. Ajoutez un micro en cours de route, ou retirez celui que vous aviez ajouté (ce qu'il a déjà enregistré est gardé). Chaque nouvelle note repart du micro du Mac et du son de l'ordinateur ; un autre micro s'ajoute à la demande.
- Pause et arrêt plus clairs. Une grande icône, au premier plan. « Arrêter » ne demande plus de confirmation : vous avez 3 secondes pour reprendre (Espace ou Échap).
- Un enregistrement oublié ne passe plus inaperçu. Pendant un enregistrement, la barre des menus montre « ● » et sa durée, avec Pause, Arrêter et Ouvrir Coulisses, même fenêtre fermée. Après un long silence (5 minutes par défaut) ou une longue durée (1 h 30 par défaut), une notification demande s'il faut arrêter : « Arrêter » ou « Continuer ». Coulisses n'arrête jamais un enregistrement de lui-même. Les deux délais se règlent dans Réglages > Séances. macOS demande l'autorisation des notifications au premier enregistrement ; si vous la refusez, le rappel reste visible dans la barre des menus.
- Le traitement se suit. Deux disques, « Le texte » et « Les voix », avancent étape par étape, sans jamais reculer. Le texte apparaît dès qu'il est transcrit, puis les noms se posent. S'il y a moins de voix que de présents cochés, Coulisses le dit et propose de relancer avec le bon nombre.
- Une lecture à la fois. La transcription ou les résumés, en une colonne. Les résumés sont en onglets ; « Refaire » utilise le modèle choisi dans Réglages > Rédaction, et « Revenir à la version d'avant » annule le dernier. Votre note d'après séance est dans l'onglet « Ma note ».
- Nommer les voix, guidé. « N voix à nommer », sous le titre, passe d'une voix à l'autre : on écoute ses seules répliques, à la suite, et on choisit qui c'est. Les participants s'affichent sous le titre avec leur temps de parole ; un clic n'affiche que leurs répliques.
- Coulisses reconnaît les voix d'une séance à l'autre. Une voix pas encore nommée qui ressemble à celle d'une personne de l'espace est proposée : « C'est Marie ? ». Une coche confirme, une croix refuse (et s'annule par Cmd-Z) ; rien n'est jamais nommé sans vous. À activer dans les réglages de chaque espace (« Reconnaître les voix d'une séance à l'autre », désactivé par défaut). Les voix des séances traitées avant cette version ne comptent que si vous refaites leur séparation des voix.
- Refaire le traitement, depuis « ⋯ › Refaire le traitement… » : tout, le texte seul ou les voix seules. La version affichée reste lisible pendant ce temps, et vos corrections sont reportées sur la nouvelle.
- Les chapitres apparaissent au fur et à mesure. Pendant leur détection, Coulisses montre les premiers chapitres trouvés, sans attendre la fin. Ils peuvent encore évoluer et ne se modifient qu'une fois définitifs.

## v0.34.0 — 2026-10-20

### Nouveautés

- Les Réglages se rangent en quatre onglets, selon ce qu'on vient y faire : Séances, Rédaction, Transcription, Avancé ; plus aucun chemin ni nom technique hors du mode développeur.
- Quand une nouvelle version de Coulisses est disponible, un discret « Mettre à jour » apparaît en bas de la colonne, au lieu d'une fenêtre (à partir de la prochaine mise à jour).
- Coulisses ne garde plus que les trois dernières copies de sa base : les plus anciennes sont supprimées, et c'est noté dans Réglages > Séances.
- L'ancien modèle de transcription n'apparaît plus, sauf s'il est encore installé, pour le supprimer.

## v0.33.1 — 2026-10-19

### Nouveautés depuis la 0.28.0

- Coulisses pèse 183 Mo au lieu de 2 Go : ses mises à jour se téléchargent bien plus vite.
- Une partie du traitement s'installe désormais à part, une seule fois : l'environnement « torch » (environ 1,3 Go), depuis Réglages > Transcription, qui dit aussi à quoi sert chaque environnement.
- La transcription passe à un modèle presque deux fois plus léger (2,5 Go au lieu de 4,7 Go) et plus rapide, aussi juste. Au lancement, une fenêtre propose de le télécharger, puis de supprimer l'ancien.
- Les enregistrements finis sont gardés en FLAC : environ deux fois moins de place, sans rien perdre du son.

## v0.33.0 — 2026-10-19

### Nouveautés

- Au lancement, une fenêtre explique les mises à jour qui attendent un geste de votre part : télécharger le nouveau, supprimer l'ancien.

## v0.32.0 — 2026-10-19

### Nouveautés

- La transcription passe à un modèle en 8 bits, plus léger et plus rapide, aussi juste.

## v0.31.0 — 2026-10-19

### Nouveautés

- Réglages > Transcription dit à quoi sert chaque environnement.

## v0.30.1 — 2026-10-19

### Corrections

- Rend à la transcription sa justesse, perdue dans la 0.30.0, jamais publiée.

## v0.30.0 — 2026-10-19

### Nouveautés

- Une partie du traitement s'installe à part, une seule fois : l'environnement « torch ». Version jamais publiée (transcription moins juste, corrigée en 0.30.1).

## v0.29.0 — 2026-10-19

### Nouveautés

- Les enregistrements finis sont gardés en FLAC, sans perte : environ deux fois moins de place.

## v0.28.1 — 2026-10-19

### Corrections

- Coulisses prend environ 170 Mo de moins : une bibliothèque audio qui ne servait plus est retirée.

## v0.28.0 — 2026-10-16

### Nouveautés

- Les chapitres suivent mieux la séance, impro comme réunion : environ un toutes les 6 à 10 minutes, en Jeu ou Discussion (« Autre » se choisit à la main), avec un type vérifié.
- Le titre proposé nomme le sujet principal et un détail qui distingue la séance, et reste court.

## v0.27.0 — 2026-10-14

### Nouveautés

- guide l'installation d'Ollama et conseille un modèle selon la mémoire (redaction)

## v0.26.3 — 2026-10-14

### Corrections

- distingue un accord donné pendant l'essai d'une connexion sans accord (construction)

## v0.26.2 — 2026-10-13

### Corrections

- ne signe plus le DMG, pour un seul « Ouvrir quand même » (publication)

## v0.26.1 — 2026-10-13

### Corrections

- n'accepte que la page de Coulisses et neutralise ce que le modèle écrit (securite)

## v0.26.0 — 2026-10-13

### Nouveautés

- prépare, envoie et confirme une version pour les amis (publication)

### Corrections

- ne touche aux préférences de l'app publiée que pour les remettre (publication)
- protège une préparation envoyée et éprouve mieux la version (publication)

## v0.25.1 — 2026-10-13

### Corrections

- ne reprend que les étapes de la version du moteur en place (traitement)

## v0.25.0 — 2026-10-13

### Nouveautés

- cherche les nouvelles versions par Sparkle, sur accord (mises-a-jour)

## v0.24.0 — 2026-10-13

### Nouveautés

- signe chaque binaire de Coulisses.app avec le certificat (construction)

### Corrections

- lit la signature entière dans l'essai du paquet (construction)

## v0.23.0 — 2026-10-13

### Nouveautés

- construit Coulisses.app autonome et l'essaie (construction)

## v0.22.1 — 2026-10-13

### Corrections

- passe au moteur v1.7.1, qui n'écrit plus de bytecode dans son paquet (moteur)

## v0.22.0 — 2026-10-13

### Nouveautés

- passe au moteur v1.7.0, qui range uv sous ses environnements (moteur)

## v0.21.0 — 2026-10-13

### Nouveautés

- trouve l'interface et ses outils dans Coulisses.app (service)

## v0.20.0 — 2026-10-13

### Nouveautés

- sépare Coulisses (dév) de l'app de tous les jours (lanceur)

## v0.19.0 — 2026-10-13

### Nouveautés

- choisit le modèle de langage du titre, des chapitres et des résumés (redaction)
- retrouve les répliques d'une voix, nommée ou non (relecture)
- nomme une voix en place, sous son nom, dans sa ligne (relecture)
- commence depuis l'accueil, édite l'espace en place et charge sans à-coups (interface)

### Corrections

- dit qu'un service trop ancien est à relancer au lieu de planter (redaction)
- ouvre la liste des noms par-dessus les lignes, sans rien pousser (relecture)

## v0.18.0 — 2026-10-12

### Nouveautés

- baisse le micro à l'écoute quand personne n'y parle (ecoute)

## v0.17.0 — 2026-10-12

### Nouveautés

- retire un environnement de calcul inutilisé, par le moteur v1.6.0 (reglages)
- ajoute la section Modèles par l'API de modèles du moteur v1.5.0 (reglages)

## v0.16.0 — 2026-10-09

### Nouveautés

- ajoute le rapatriement des séances vers un dossier de données vide (donnees)

## v0.15.0 — 2026-10-09

### Nouveautés

- ajoute l'app Coulisses dans le Dock, avec sa fenêtre, à la place de la PWA (app)

## v0.14.0 — 2026-10-09

### Nouveautés

- ajoute autant de micros que voulu et refait « Nouvelle séance » (enregistrement)
- enregistre le son de l'ordinateur avec le micro pour les réunions en ligne (enregistrement)

### Corrections

- démarre le son de l'ordinateur même quand rien ne joue (enregistrement)

## v0.13.0 — 2026-10-07

### Nouveautés

- enregistre avec deux micros à la fois, le Mac et l'iPhone (enregistrement)

### Corrections

- relit les micros avant d'ouvrir l'iPhone, qui change d'identité en se réveillant (enregistrement)

## v0.12.0 — 2026-10-07

### Nouveautés

- coquille d'application, projets, recherche et export vers un dossier (bibliotheque)

## v0.11.0 — 2026-10-07

### Nouveautés

- garde ou purge l'audio et supprime une séance pour de bon (conservation)

## v0.10.0 — 2026-10-07

### Nouveautés

- relance la transcription ou les voix et reporte les corrections (relance)

## v0.9.0 — 2026-10-06

### Nouveautés

- pose des marqueurs et des notes pendant la séance (enregistrement)
- enregistre une séance avec le micro du Mac (enregistrement)

### Corrections

- fait avancer la frise en direct sans à-coups (enregistrement)
- fait partir les ondes du centre au lieu de faire varier les anneaux (enregistrement)
- anime le niveau sans à-coups (enregistrement)

### Performances

- arrête l'animation du niveau quand il ne bouge plus (enregistrement)

## v0.8.0 — 2026-10-06

### Nouveautés

- propose le titre à la demande, à partir des chapitres (titre)
- ajoute les quatre actions, leur page et la note d'après séance (actions)

### Corrections

- fusionne deux voix nommées d'après la même personne (relecture)

## v0.7.0 — 2026-10-06

### Nouveautés

- découpe la séance en chapitres détectés puis corrigeables (chapitres)

### Corrections

- fait recharger la page après une nouvelle version (interface)
- garde le titre quand le modèle continue après sa première ligne (titre)

## v0.6.0 — 2026-10-06

### Nouveautés

- souligne les mots dont le modèle de transcription doutait (relecture)

## v0.5.0 — 2026-10-06

### Nouveautés

- ajoute au Résumé Impro l'organisation hors plateau (resumes)
- génère le titre et le Résumé Impro avec le LLM local (resumes)

### Corrections

- affiche la péremption du résumé dès qu'une correction change (resumes)

## v0.4.0 — 2026-10-06

### Nouveautés

- corrige le texte en place, comme dans un document (relecture)
- nomme les voix et corrige le transcript sans quitter l'écran (relecture)
- range les séances par espace et garde les corrections en journal (espaces)

### Corrections

- rétablit l'infobulle des mots dans les répliques modifiables (relecture)
- rétablit une scission annulée et refuse un double rétablissement (corrections)

## v0.3.0 — 2026-10-05

### Nouveautés

- explique chaque échec d'étape d'après le code d'erreur du moteur (erreurs)

## v0.2.0 — 2026-10-05

### Nouveautés

- range les détails techniques derrière un mode développeur (interface)

## v0.1.0 — 2026-10-05

### Nouveautés

- range les vraies séances dans le dossier de données réel par défaut (donnees)
- affiche l'avancement, la provenance et le transcript avec l'audio (relecture)
- importe un enregistrement et le traite en tâche de fond avec le moteur (socle)
