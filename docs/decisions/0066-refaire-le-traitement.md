# 0066 — Refaire le traitement : tout ou une partie, à part des versions

Statut : Acceptée (2026-10-27, demande de l'utilisateur après un essai en dév : « c'est assez moche ce parcours et pas clair… il faut que l'on puisse tout relancer ou relancer qu'une partie si on veut, fais ça plus en lien avec le style des interfaces actuelles »). Précise l'ADR 0062 (« ⋯ › Versions et traitement… ») et l'ADR 0028 (les relances).

## Contexte
Relancer passait par « ⋯ › Versions et traitement… », puis « Relancer… », puis une seconde fenêtre à boutons radio (la transcription ou la séparation des voix, jamais les deux). Pendant la relance, un bandeau montrait une roue qui tourne en boucle (contraire à la DA) et le pourcentage de la phase en cours, qui repartait de zéro à chaque phase.

## Décision
- **Une entrée à part dans « ⋯ » : « Refaire le traitement… »**, absente quand l'audio est supprimé. « Versions et traitement… » devient « Versions… » (la liste des versions, ce qui a été reporté, l'état des étapes en mode développeur ou en cas d'échec) ; son bouton « Refaire le traitement… » ouvre la même fenêtre.
- **Trois choix en tuiles**, avec les icônes du texte et des voix (celles des disques de l'écran de traitement, que 0096 a remplacés) : **Tout** (le texte et les voix, depuis l'audio, avec le glossaire de l'espace tel qu'il est et un nombre de présents, minimum de voix, P3), **Le texte** (les voix gardées), **Les voix** (le texte gardé, un autre nombre de présents). « Tout » est proposé d'abord. Une phrase dit ce qui est refait et gardé, la durée (mesurée la dernière fois, sinon environ 10 min par heure d'audio ; pour « Tout », la plus longue des deux, faites côte à côte), et le bouton dit l'action : « Tout refaire », « Refaire le texte », « Refaire les voix ».
- **Pendant la relance**, au-dessus du texte, les deux disques de l'écran de traitement, « Le texte » et « Les voix », qui avancent de la même façon (phase par phase, sans recul) ; la partie gardée est pleine, « Le texte · gardé » ou « Les voix · gardées » ; dessous, « environ N min · la version affichée reste en place, vos corrections seront reportées ». La version affichée reste en dessous, lisible. (Précisé le 2026-10-27 après l'essai de l'utilisateur : « je veux que ça affiche les mêmes ronds que la transcription et diarisation normale, juste par-dessus le texte actuel » ; un premier essai montrait un petit anneau dans un bandeau.) Les disques sont remplacés par le temps en grand de 0096 (2026-11-30).
- Le service accepte `etape: "all"` (demandé à Service) ; la nouvelle version a pour origine « tout refait ».

## Conséquences
- La fenêtre ne s'ouvre plus par-dessus une autre.
- Tant que le service ne connaît pas `all`, « Tout refaire » est refusé et l'erreur s'affiche : la branche web n'entre dans `main` qu'avec celle de Service.

## Écarté
- Garder la relance dans la fenêtre des versions : deux fenêtres l'une sur l'autre, jugé « pas clair ».
- Des cases à cocher par étape (transcription, alignement, voix, attribution) : trop technique ; l'alignement suit le texte et l'attribution suit toujours.
