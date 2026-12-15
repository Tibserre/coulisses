# 0103 — Les voix reconnues se voient sur la séance : un signe « proposé », la question dans l'en-tête, non / oui dans la liste et sur les répliques

Statut : Acceptée (2026-12-14, maquettes de la page « 5 · Nommer les voix » de la toile, dernière rangée, `Reconnue1Seance` à `Reconnue5Proposer`, validées par l'utilisateur : « je valide les maquettes »). Précise 0057 (où se montre la proposition), 0090 (« C'est Marie ? » hors de « Qui parle ? ») et 0093 (la pile de l'en-tête). La place des voix connues sur la page d'un espace (`Reconnue6Espace`) viendra avec la page d'un espace.

## Contexte
La reconnaissance des voix (0057) ne se voyait que dans « Qui parle ? », voix par voix : à l'arrivée sur une séance, rien ne disait que trois voix avaient déjà un nom probable, et chacune demandait d'ouvrir la fenêtre de nommage.

## Décision
- **Un seul signe pour « proposé »**, entre le visage plein (nommé) et le rond vide en pointillé (à nommer) : l'initiale de la personne, dans sa couleur, dans un contour en pointillé ; sur une réplique, son nom suivi d'un « ? » plus pâle. Jamais un nom posé sans un oui (P3).
- **L'en-tête d'une séance** : dans la pile, les voix reconnues prennent ce signe, après les nommées et avant les ronds vides. À côté, « Marie, Paul et Léa ? » (chaque personne une fois), « Une par une », qui ouvre la liste des voix, et « Oui », qui les nomme. Le « Oui » ne fait jamais de fusion : une voix reconnue comme une personne qui a déjà une voix, ou une deuxième voix reconnue comme la même personne, se règle une par une (« C'est aussi Marie ? »). Une seule voix à demander : « C'est Marie ? » (ou « C'est aussi Marie ? ») et deux ronds non / oui. Pas de « non » global : refuser plusieurs personnes d'un geste serait une erreur facile.
- **La liste des voix** (ouverte par la pile ou « Une par une ») : « Reconnues » en tête, chacune avec son temps de parole et non / oui, puis les voix sans nom, puis les nommées.
- **Les répliques** : « Marie ? » à la place de « Voix 2 » ; un clic ouvre « C'est Marie ? » avec non / oui (au lieu de « Cette réplique est de ») ; « Nommer » ne s'y montre plus. Quand la personne a déjà une voix, la question devient « C'est aussi Marie ? » et oui réunit les deux voix, comme dans « Qui parle ? ».
- **Allumer la reconnaissance** : elle reste éteinte à la création d'un espace (0057). Après un nommage dans un espace où elle est éteinte, une carte en bas à droite, au-dessus du lecteur, montre les visages des voix nommées de la séance : « Reconnaître ces voix la prochaine fois ? », avec « Coulisses proposera leur nom, vous confirmerez. Leur empreinte reste sur ce Mac. », Non et Oui. Oui l'allume ; Non comme Oui sont retenus par l'espace (`voice_recognition_offered`, qui ne se défait pas), et la carte ne revient plus pour cet espace. Elle attend que « Qui parle ? » soit fermé.
- **En bêta** (demande de l'utilisateur, 2026-12-15, après essai) : une pastille « Bêta » là où la reconnaissance s'allume ou se présente, soit l'interrupteur de l'espace, la carte qui la propose, la question de l'en-tête et le titre « Reconnues » de la liste. Pas sur les répliques ni dans « Qui parle ? », où elle se répéterait à chaque voix.
- Oui et non restent les corrections de 0057 : oui nomme (`assign_speaker`), non est gardé (`reject_voice_match`) pour que la même question ne revienne pas ; les deux s'annulent par Cmd-Z.

## Conséquences
- « Oui » pour plusieurs voix est une seule correction, `assign_speakers` du service : tout est écrit ou rien, en un lot (un `assign_speaker` par voix ; l'écran n'y met jamais de fusion, voir Décision), qu'un seul Cmd-Z annule, comme « Tout remplacer ».
- L'interrupteur actuel des réglages de l'espace reste en place jusqu'à la page d'un espace : il allume ou éteint la reconnaissance, la carte déjà montrée ou non.

## Alternatives écartées
- Une carte flottante, une ligne par voix : plus insistante, mais loin de la pile qu'elle modifie.
- La question seulement sur les répliques : pas de geste unique pour toute la séance.
