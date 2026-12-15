# Direction artistique de l'interface

Statut : retenue (2026-10-02, ADR 0017). Ce document décrit une seule direction. Les pistes écartées sont listées à la fin, pour ne pas les reproposer.

## En une phrase

Une interface sobre et éditoriale : des fonds neutres, une typographie soignée, et la couleur réservée à ce qui porte du sens. L'écran de relecture se lit en une colonne : la transcription, ou les résumés (ADR 0060) ; les détails de la séance sont chacun à leur place (ADR 0062).

## Principes

Dans cet ordre de priorité quand ils se contredisent :

1. **Aéré.** Relire deux heures d'enregistrement ne doit pas fatiguer. L'espace prime sur la densité.
2. **Sobre.** Fonds neutres, filets fins, peu d'effets. L'interface s'efface derrière le texte.
3. **La couleur porte du sens.** Elle identifie les participants et les chapitres, et signale l'action. Elle ne décore pas.
4. **Le mouvement dit quelque chose.** Un état change, un élément arrive, le son avance. Rien ne bouge en boucle, sauf ce qui dit qu'un travail est en cours (ADR 0096).
5. **Générique.** Le vocabulaire de l'interface vaut pour toute réunion : participants, chapitres, décisions, actions, questions ouvertes, notes. Les mots de l'impro (scène, retours) viennent du contenu, jamais de l'interface.
6. **Rien qui sente l'IA.** Pas d'icône d'étincelles, pas de dégradé gratuit, pas de ton de chatbot.

## Couleur

Valeurs données en clair puis en sombre. Les deux modes sont conçus ensemble.

| Rôle | Clair | Sombre |
|---|---|---|
| Fond de page | `#fafafa` | `#131313` |
| Surface, carte | `#ffffff` | `#1b1b1b` |
| Zone atténuée | `#f2f2f2` | `#212121` |
| Texte principal | `#1d1d1f` | `#ededed` |
| Texte secondaire | `#6b6b6b` | `#a3a3a3` |
| Bordure, filet | noir à 10 % | blanc à 9 % |
| Accent (brique) | `#a63d1e` | `#ec9a78` |
| Texte sur l'accent | `#ffffff` | `#2a0f06` |
| Mot en cours de lecture | `#f5dfd9` | `#4a241c` |
| Mot peu sûr (soulignement) | `#a8742f` | `#d5a86e` |

- **Neutres sans teinte.** Jamais de crème, de beige, de jaunâtre ni de brun. Jamais de noir pur.
- **Un seul accent**, la brique. Il sert aux actions principales, à la sélection et à la réplique en cours. Il passe 4,5:1 sur les boutons dans les deux modes.
- **Participants** : huit teintes à luminosité constante, hors de la zone de la brique. Chacune a une encre (nom, repères) et un fond pâle (pastille, citation). Encres en clair : framboise `#a33d78`, ciel `#0075ae`, olive `#697100`, prune `#824ba9`, sarcelle `#00817f`, ambre `#995700`, bleuet `#4860be`, menthe `#00803b`. Au-delà de huit, la palette boucle.
- **Participant non nommé** : gris neutre (`#737373`, `#a8a8a8`), jamais une couleur de la palette.
- **Chapitres** : trois poids. Principal en brique atténuée, secondaire en gris moyen, discret en gris clair.
- **États** (succès, avertissement, erreur) : ceux d'Astryx. Une erreur se voit toujours (principe 8 du projet).

## Typographie

- **Titres** : DM Sans, graisse medium, approche serrée (-0,03 em). La hiérarchie vient de la taille, pas du gras.
- **Texte et interface** : Figtree.
- **Échelle** (ADR 0038) : base 15 px ; rien sous 12 px ; texte d'appoint 13 px ; titres 18, 22, 28 et 34 px. Transcript en 17 px, interligne 1,6. Largeur de lecture d'environ 70 caractères. Seule exception : le temps qui reste pendant le traitement, en 76 px (56 px pour « quelques secondes »), et l'aperçu du texte en 16 px dessous (ADR 0096).
- **Chiffres** : tabulaires partout (horodatages, durées, pourcentages). Pas de police à chasse fixe.
- **Noms dans le transcript** : petites capitales espacées (0,1 em), dans l'encre du participant.
- Polices variables, sous licence OFL, embarquées dans l'application. Aucune ressource distante (principe 1).

## Forme, espace, matière

- **Angles nets** : 4 px pour les petits éléments, 8 px pour les contrôles, 10 px pour les conteneurs. Les boutons ne sont pas en pilule.
- **Filets plutôt que boîtes.** On sépare par un filet ou par de l'espace. La carte est réservée à un bloc isolé.
- **Ombres** rares, amples et neutres. En sombre, un liseré clair remplace l'ombre.
- **Aucun effet de matière** : ni grain, ni verre dépoli, ni halo, ni dégradé de fond. Une seule exception (ADR 0059) : le **flou du contenu derrière une information mise au premier plan** (la pause, l'arrêt en cours), modéré (8 px au plus), sous un voile neutre d'environ 70 %, opaque si macOS réduit la transparence.
- **Icônes** : Lucide, trait de 1,75. Une seule famille. Pas d'emoji dans l'interface.

## Mouvement

- Durées : 160 ms (survol, retour tactile), 400 ms (entrée, sortie), 850 ms (rare). Courbe `cubic-bezier(0.22, 1, 0.36, 1)` : départ vif, arrivée douce, sans rebond.
- Ce qui bouge, et pourquoi :
  - le surlignage glisse d'un mot au suivant : suivre l'audio ;
  - une citation s'allume quand sa réplique passe : relier le résumé à ce qu'on entend ;
  - un panneau s'ouvre en glissant : voir d'où vient le contenu ;
  - un bouton se soulève au survol et s'enfonce au clic : retour tactile.
- **Le traitement en cours** (ADR 0096) a ses propres temps, sur `ease` : le passage d'une étape à « fait » (800 ms, la marque grandit à 1,2 puis revient : seul rebond permis), l'étape suivante qui s'allume (480 ms, à 800 ms), et des boucles qui disent qu'un travail est en cours (le segment, 1,9 s ; le reflet, 2,6 s ; le point qui respire, 1,6 s). Les minutes qui restent tournent comme un compteur quand elles changent (650 ms, `cubic-bezier(0.35, 0, 0.15, 1)`, l'ancien chiffre descend, le nouveau arrive par le haut ; d'un coup sous mouvement réduit).
- **Un fichier qui s'envoie** (ADR 0069, précisé le 2026-12-11) : dans la colonne, un anneau de 12 px dont un quart est en brique tourne (0,9 s, linéaire) tant que l'envoi dure ; mouvement réduit, il s'arrête et le pourcentage avance seul.
- `prefers-reduced-motion` est respecté : les transitions deviennent instantanées.
- Bibliothèque : `motion` pour les éléments partagés et les mises en page ; CSS seule pour les survols.
- La piste d'animations est à l'essai dans l'atelier, en trois niveaux (sans, sobres, généreuses). Le niveau reste à choisir ; cette section sera précisée ensuite.

## Animations dessinées et animations en code

Deux outils, chacun pour ce qu'il fait le mieux.

- **En code** : tout ce qui dépend des données ou du pointeur. Les micro-interactions de la relecture, et l'écran « Traitement en cours » : chaque voix est une corde, le fil gris emmêlé se sépare en une corde colorée par personne, avec ses mots et son nom. Les cordes se pincent au survol, se tirent et se relâchent ; un son facultatif donne une note par voix.
- **Le traitement, de l'arrêt aux chapitres** : la proposition retenue (deux disques, les voix qui arrivent, les chapitres progressifs) est décrite dans [animation-du-traitement.md](animation-du-traitement.md). Elle remplace l'idée des cordes, pas encore construite.
- **Dans Rive** : ce qui est dessiné. Une illustration d'état, un moment de réussite. Les fichiers seront produits plus tard. En attendant, chaque emplacement affiche un visuel d'attente fait en code, pensé pour avoir l'air fini.

Emplacements prévus :

| Fichier | Quand | Entrées |
|---|---|---|
| `etat-vide.riv` | La liste des enregistrements est vide | `survol` |
| `enregistrement.riv` | Pendant la captation | `niveau` (0 à 100), `pause` |
| `termine.riv` | Le traitement se termine | `jouer` |
| `erreur.riv` | Une étape a échoué | aucune |

Règles :
- Un emplacement prend les mêmes entrées, qu'il affiche le visuel d'attente ou le fichier Rive. Déposer le fichier suffit à le faire jouer.
- Une machine à états par fichier, nommée `Principal`, et une entrée commune `sombre` : un fichier Rive ne lit pas les couleurs du thème, il porte ses deux palettes.
- Encre neutre et accent brique, fond transparent, trait de 1,75. Ni dégradé de fond, ni grain.
- Une boucle seulement si elle porte un état. Sinon l'animation se joue une fois.
- Fichiers et moteur Rive embarqués dans l'application : par défaut Rive télécharge son moteur depuis un CDN, ce que le principe 1 interdit. Il faut lui donner ses fichiers locaux.
- Si un fichier est illisible, le visuel d'attente reste affiché et l'erreur est journalisée.

La fiche complète pour la personne qui dessine est dans l'atelier : `atelier/web/src/illustrations/rive/README.md`.

## L'écran de relecture : une lecture à la fois

Une seule colonne de lecture, à la largeur du texte, l'en-tête au-dessus à la même largeur (ADR 0060) : on lit la transcription **ou** les résumés. Dans la coquille de l'application (ADR 0030), elle s'ouvre à droite de la colonne des espaces et des séances, qui se masque pour relire au large. Elle reste sobre : texte secondaire, la séance ouverte sur un fond atténué, jamais un trait de couleur sur un côté ; ce qui se passe (enregistrement, traitement, échec) est dit en tête, dans une tuile chaude « En cours » (ADR 0106), sans point sur les séances.

**En-tête.** Le type d'enregistrement, le titre, une ligne de contexte (date, lieu, durée, nombre de participants). À droite, « Exporter » (discret) et « Compte rendu » (principal). Dessous, une frise fine des chapitres : une barre par chapitre, proportionnelle à sa durée, le nom du chapitre en cours au-dessus, une tête de lecture. Sous la frise, la bascule « Transcription | Résumé » ; à droite, le nombre de corrections.

**Vue « Transcription » : la transcription entière.** Elle se lit comme un texte édité :
- l'horodatage dans la marge, cliquable pour lire à partir de là ;
- le nom en petites capitales dans l'encre du participant, puis la réplique ; quand la même voix continue, sans rien entre, son nom n'est pas répété : la ligne garde son horodatage, et au survol une petite barre au-dessus de sa fin rend le nom (pour nommer la voix) et ses actions ;
- pas de pastille ni d'avatar dans le texte ;
- la réplique en cours a son horodatage en brique ; le mot en cours est surligné. Aucun trait de couleur sur le bord (retour de l'utilisateur du 2026-10-06) ;
- le texte d'une réplique se modifie directement, comme dans Notion : ni cadre, ni fond, ni contour, au survol comme pendant la saisie ; seul le curseur (brique) montre où l'on écrit ;
- un titre de chapitre, centré entre deux filets, à chaque changement de chapitre ;
- une annotation prise pendant l'enregistrement s'intercale dans une ligne atténuée, en italique, avec son icône ;
- un mot peu sûr est souligné en pointillé ; au survol, « le modèle doutait » et sa certitude, qui compte depuis 0 ;
- un mot ajouté à la main, sans temps mesuré, porte un petit « + » en exposant (ADR 0011 du moteur).

**Vue « Résumé ».** Un onglet par résumé rédigé, en pastilles discrètes, « + Rédiger… » en pointillé pour un autre. Sous l'onglet : la date, Copier, Exporter, Refaire ; « Revenir à la version d'avant » sous un résumé refait. Le texte à la largeur de lecture. Chaque point renvoie aux répliques qui le justifient par une **citation** : une petite étiquette à l'heure de la réplique, dans la couleur de la personne ; un clic ouvre la transcription à cet endroit.

**Les détails de la séance, à leur place** (ADR 0062). Les participants en pastilles sous le titre (le nom dans son encre, la part du temps de parole) ; « N voix à nommer » à leur suite, en pointillé brique. Les présents dans le fil (« 5 présents ▾ »), les corrections à droite de la bascule (« 3 corrections ▾ »), en petits menus flottants. Les versions et le traitement dans « ⋯ », en fenêtre. La note d'après séance en onglet « Ma note » de la vue Résumé.

**Nommer, guidé.** La page passe sous un voile flouté, comme celui de la pause mais plus dense (fond à 82 % au lieu de 70 %, flou modéré, ADR 0059), en 400 ms. Au premier plan, une carte sur la surface (filet, ombre légère), toujours au même endroit : le nom de la voix en petites capitales italiques grises ; la réplique regardée en grand, dans un cadre fin de hauteur fixe (un filet tout autour, sans fond coloré), ▶ dans un rond ; une frise haute, qu'on parcourt au pointeur : chaque réplique un trait brique pâle, de largeur selon sa durée, celle approchée plus haute et plus franche avec son aperçu au-dessus, celle regardée pleine. À la demande, ses répliques en liste, une ligne chacune, coupée en points de suspension. En bas, fixe, le champ du nom, les noms proposés s'ouvrant au-dessus, la voix reconnue contre le champ. Icônes Lucide au trait de 1,75, chacune dite au survol.

**Pied de page : le lecteur.** Réplique précédente, lecture, réplique suivante, position, vitesse. Espace pour lire ou mettre en pause, flèches pour changer de réplique.

**Comportements.**
- Le transcript ne défile tout seul que pendant la lecture ou après un clic de navigation. Jamais à l'ouverture.
- Un participant non nommé s'appelle « Locuteur N », en italique gris, numéroté dans l'ordre de détection. L'action « Nommer » est toujours visible à côté. Nommer ne demande jamais d'ouvrir un autre écran : le nom devient un champ à sa place, sans rien déplacer, et la liste des personnes s'ouvre juste dessous, accrochée à la ligne, par-dessus les suivantes.
- Les longs enregistrements : le texte d'un chapitre peut se replier, le chapitre en cours restant ouvert. Le transcript est virtualisé (`rules/web.md`).
- Chaque état d'une étape se voit : en file, en cours avec sa progression, réussie, échouée avec une erreur lisible.

## Ce qu'on s'interdit

- Une barre ou un bord de couleur sur un seul côté d'un élément (réplique, élément sélectionné, carte) : jugé « signature IA ». On signale par la couleur du texte, un fond léger ou la graisse.
- Fonds crème, beige, jaunâtres ou « papier ». Grain sur un fond plat.
- Dégradés de fond, dégradés maillés, verre dépoli décoratif, halos. (Le flou n'est permis que pour mettre une information au premier plan, ADR 0059.)
- Violet ou bleu électrique en accent. Plus d'un accent.
- Icône d'étincelles, baguette magique, ou tout code visuel « IA ».
- Inter, Roboto ou la police système comme choix par défaut.
- Boutons en pilule, cartes empilées pour tout, pastilles colorées décoratives.
- Animations en boucle, rebonds, confettis (hors ce qui dit qu'un travail est en cours : l'écran du traitement, ADR 0096, et l'anneau d'un envoi, ADR 0069).
- Emojis dans l'interface, points médians en série.
- Texte anglais visible, ressource distante, police non embarquée.

## Pistes écartées

Explorées dans l'atelier du moteur entre le 28 septembre et le 2 octobre 2026, puis abandonnées :

- **Directions** : Projecteur (crème, framboise, très rond) et Atelier (sable, sarcelle).
- **Police de titre** : Bricolage Grotesque, jugée inadaptée.
- **Fonds chauds** : papier, ivoire, grain. Jugés « signature IA ».
- **Finitions** : Loge d'origine (pastilles, pilules, corail), Velours, Lumière (halo, verre), puis les finitions vives Gélatines, Rideau et Affiche.
- **Organisations** : Programme (trop propre au théâtre), Table de montage, Carnet, Surtitres, Annotations en marge, Double page, Lecture focus, Par chapitres. De cette dernière, on garde le repli par chapitre.

## Mise en œuvre

- **Référence visuelle** : l'atelier du moteur (ADR 0015), qui n'est pas le produit. Lancer `cd ~/Coulisses/Moteur/atelier/web && npm run dev`, puis ouvrir `#/maquette`. L'atelier ne contient plus que cette direction. Trois vues s'y choisissent : relecture, traitement, états. Deux exemples s'y comparent : une réunion d'équipe et une répétition.
- **Code de référence**, à relire et non à importer : thème dans `atelier/web/src/theme/coulisses.ts` (palette des participants dans `shared.ts`), écran dans `atelier/web/src/pages/maquette/` (`ColumnsLayout.tsx`, `parts.tsx`, modèle dans `model.ts`). Emplacements d'illustration dans `atelier/web/src/illustrations/`, cordes dans `pages/maquette/VoiceStrings.tsx`.
- **Dans l'application** : un seul thème Astryx, écrit avec `defineTheme`, sans sélecteur de finition. Construit avec `npx astryx theme build` et importé avec sa CSS. Polices depuis les paquets Fontsource `dm-sans` et `figtree`.
- **Validation** : une capture en clair et une en sombre à chaque changement visuel, relues avant de continuer.
