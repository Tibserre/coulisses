# 0104 — Un clic sur un mot l'écoute, un double-clic le corrige

Statut : Acceptée (2026-12-14, à l'essai de la pause sur la réplique : l'utilisateur, « le fait de cliquer sur un mot d'une réplique pour l'écouter est plus important que de modifier le texte » ; maquettes de la page « 4 · Une séance » de la toile, dernière rangée, `Mot1Survol` à `Mot5SansTemps`, validées : « A, double-clic », puis « Oui, validé »). Change la façon d'entrer dans l'édition directe : un clic ne pose plus le curseur dans une réplique.

## Contexte
L'édition directe faisait d'un clic dans une réplique un curseur pour la corriger, et l'heure dans la marge était le seul moyen d'écouter. En relisant, on écoute bien plus souvent qu'on ne corrige : l'utilisateur veut cliquer sur un mot pour l'entendre.

## Décision
- **Survol** d'un mot qui a un temps mesuré : un fond gris clair arrondi, le curseur en main. Pas d'infobulle.
- **Un clic** sur ce mot : la lecture part de son début mesuré, ou y reprend ; le mot prend la marque du mot en cours et l'heure de la réplique montre la pause. Glisser pour sélectionner du texte ne lance rien.
- **Un mot sans temps mesuré** (tapé, ou sans temps du moteur) ne se marque pas et ne lance rien : aucun temps n'est inventé (P2).
- **Un double-clic** sur un mot : la lecture s'arrête, la réplique passe en correction, le mot sélectionné (taper le remplace). La réplique se corrige ensuite comme avant : ses clics posent le curseur, sans survol ni lecture ; aucun cadre ni fond, seuls la sélection et le curseur en brique. Entrée et quitter la réplique enregistrent, Échap annule, Cmd-Z et la touche E ne changent pas.
- **Au clavier**, une réplique atteinte par Tab passe en correction par Entrée.

## Conséquences
- Le premier des deux clics d'un double-clic lance la lecture un court instant, puis le second l'arrête.
- Pendant une correction, un clic sur un mot d'une autre réplique enregistre la correction (on quitte la réplique), puis lance la lecture à ce mot.

## Alternatives écartées
- Un crayon au survol de la réplique pour corriger : rien d'ambigu, mais on perd « je clique et je tape » sur le mot.
- ⌥-clic pour corriger : invisible.
- Un interrupteur « Écouter / Corriger » pour la page : on se trompe de mode sans le voir.
