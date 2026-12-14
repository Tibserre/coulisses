# 0093 — L'en-tête d'une séance : le dossier, le titre, les faits, la pile des voix

Statut : Acceptée (2026-11-19, maquettes de la page 4 de la toile retenues par l'utilisateur : l'ordre A, « garde le A », puis la liste des voix sur la séance, « Oui, validées »). Remplace, dans l'ADR 0062, les participants en étiquettes sous le titre et « N voix à nommer ». Amendée le 2026-11-23 (planche NommerM0Avant validée) : tant qu'aucune voix n'a de nom, la pile montre un rond vide par voix (l'essai du 2026-11-20 trouvait « +4 » seul incompréhensible, la pastille « 4 voix à nommer » qui l'avait remplacé disparaît). Puis le 2026-11-24, après essai en dév, l'utilisateur : chaque voix garde sa place, comme les présents à l'enregistrement (« si j'en nomme qu'un, un rond et +3 alors que je devais avoir toujours 4 ronds ») : les nommées, puis un rond vide par voix sans nom, six places au plus, puis « +N ». Précisée le 2026-12-14 par 0103 : les voix reconnues prennent un rond en pointillé à la couleur de la personne, après les nommées, et la question « Marie, Paul et Léa ? » se pose à côté de la pile.

## Contexte
L'en-tête d'une séance alignait le fil (espace, projet, présents, langue), le titre et ses faits, des étiquettes par voix nommée avec leur part de parole, « Fusionner les deux … » et « N voix à nommer », puis la frise des chapitres. Avec « Qui parle ? » (0090), les voix ont une pile et une liste : l'en-tête les reprend.

## Décision
- **De haut en bas** : le dossier en retrait (icône, « espace › projet », la langue seulement selon 0072, « ⋯ » au bout de la ligne) ; le titre ; les faits sur une ligne discrète (date · durée · présents, ce dernier ouvrant les présents) ; la pile des voix.
- **La pile des voix** est un seul bouton, sans libellé : chaque voix a sa place, comme les présents à l'enregistrement : les voix nommées superposées, puis un rond vide par voix sans nom (le rond de la voix à nommer de « Qui parle ? », en petit : fond clair, pointillé, une silhouette), six places au plus, puis « +N » en gris ; la même pile dans « Qui parle ? » ; tant qu'aucune voix n'a de nom, un clic ouvre « Qui parle ? » sur la voix la plus bavarde ; « Nommer les voix » au survol. Un clic ouvre la liste de « Qui parle ? » : les voix à nommer d'abord (une voix sans nom ouvre « Qui parle ? » sur elle), un trait, puis les nommées avec leur temps de parole ; un nom n'affiche plus que ses répliques (la barre au-dessus du texte, inchangée) ; deux voix d'une même personne y sont proposées à la réunion (« Réunir les deux Marie »).
- **Les chapitres** : le chapitre lu au-dessus de la barre ; au survol, un segment s'épaissit et son infobulle donne son titre, son genre, son heure et sa durée ; « N chapitres » les liste tous par-dessus le texte, avec « Détecter à nouveau ». Le genre ne se montrera que dans un espace qui a « Jeu et personnages » (0091).

## Conséquences
- Spec §7.5 et §7.6 mises à jour.
- La part de parole en pourcentage disparaît de l'en-tête : le temps de parole est dans la liste des voix.
- Pointer une étiquette ne marque plus la voix sur la barre du lecteur ; l'afficher seule le fait toujours.

## Alternatives écartées
- L'ordre B (le dossier à côté de la pile) : retiré au profit de A.
- Garder les étiquettes des voix sous la pile : la liste fait la même chose, sans doubler.
