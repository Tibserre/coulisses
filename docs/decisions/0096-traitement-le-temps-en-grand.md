# 0096 — Le traitement en cours : le temps en grand

Statut : Acceptée (2026-11-30). Maquettes de Design (toile, page 4, planches « Traitement P1 »), validées par l'utilisateur : « ça me va tout ça, faut que ça soit développé proprement et précisément ». Remplace les deux disques de 0058 et 0060, et ceux d'une relance (0066). Précisé le 2026-11-30 après essai : l'utilisateur attend le même écran quand il refait le traitement. Précisé le 2026-12-02 (la ligne qui glisse, la fin).

## Contexte
Retour de l'utilisateur après essai : l'écran du traitement « est frustrant, on voit mal l'avancement, et au début on a juste deux disques vides qui ont l'air de pas avancer ». Il demande aussi « des micro interactions ou animation simples » et de « voir la transition d'un point (les voix par exemple) de chargement à validé ». La règle « rien ne tourne en boucle » (0058, spec §7.4) laissait l'écran immobile pendant les premières minutes, quand le moteur n'a encore rien publié.

## Décision
- **Le temps qui reste, en grand, dès la première seconde** : « Il reste environ » et « 12 min ». Il ne dépend que de la durée de l'audio, déjà connue (environ 10 min par heure d'audio). Pendant « Qui a dit quoi », « Il reste » et « quelques secondes ». Le nombre de minutes montré ne remonte jamais, même si l'estimation oscille.
- **Depuis quand** : « Traitement commencé il y a 5:10 · vous pouvez fermer Coulisses », une horloge qui change chaque seconde. L'heure de début est celle du service, quand le traitement a démarré (`processing_started_at`), jamais celle de l'ouverture de la page. Tant que le service ne la donne pas, la phrase dit seulement « Vous pouvez fermer Coulisses. ». En file, en attente des présents, ou quand une étape ne donne plus de nouvelles, la phrase d'avant prend sa place.
- **Une seule ligne d'avancement** : la part de l'étape la moins avancée entre le texte et les voix, pleine pendant « Qui a dit quoi ». Tant qu'elle se lit 0 % (moins de 1 %, comme le « démarre » des étapes) et qu'une étape tourne, un segment la traverse, pour que le début ne paraisse pas figé. Précisé le 2026-12-02 : avec « tant qu'elle vaut zéro », quelques millièmes donnaient une ligne vide et immobile (retour de l'utilisateur après essai).
- **Trois étapes dessous** : « Le texte », « Les voix », « Qui a dit quoi ». Les chapitres n'en font pas partie : ils s'écrivent après, dans la relecture. Une étape à venir a un rond vide et un nom plus pâle ; une étape en cours, un cerne et un point qui respire, puis « démarre » (ou « démarrent ») tant que sa part vaut zéro, ensuite son pourcentage entier. Le plafond de 90 % tant qu'une étape n'est pas finie reste. Une étape faite a un rond plein et une coche.
- **Une étape qui finit** : la ligne va à sa nouvelle largeur (400 ms) ; la marque « en cours » s'efface en rétrécissant, la marque « fait » grandit jusqu'à 1,2, puis revient à sa taille (800 ms) ; la coche se trace (800 ms, à partir de 160 ms) ; le pourcentage s'efface, puis sa place se referme. À 800 ms, l'étape suivante passe à « en cours » (480 ms), et le temps en grand change de forme au même moment.
- **« Arrêter le traitement »** est sous les étapes, discret, en gris tant qu'on ne le survole pas.
- **Dessous** : les moments et les annotations dès le début, puis le texte, en gris, dès qu'il est transcrit (inchangé, 0058). La phrase « Le texte arrive dès que la transcription est faite. » disparaît.
- **La fin** (précisé le 2026-12-02, retour de l'utilisateur après essai : « il faudrait que ça passe de chargement à, une fois que c'est bon, disparaître et la transcription prend sa place ») : l'écran du traitement reste jusqu'à ce que la relecture soit lue, puis disparaît ; la relecture prend sa place dans le fondu ordinaire de la page, sans squelette entre les deux. Le disque des parts de parole de l'arrivée et la place qui se refermait (0060, étapes 4 et 5 de `animation-du-traitement.md`) sont retirés : ils faisaient passer « des genre de cercles » et un déplacement en deux temps.
- **Ce qui tourne en boucle porte un état** : le segment du début, le reflet de la ligne, le point d'une étape en cours. Le reflet est une bande étroite, toujours de la même largeur, qui traverse la partie remplie. Il n'apparaît qu'à partir de 15 % : sur une ligne plus courte, il ne faisait que la faire clignoter (retour de l'utilisateur après essai, 2026-11-30). Tout s'arrête sous « mouvement réduit », où les états changent d'un coup ; l'horloge continue de changer.

## Conséquences
- Le service doit donner l'heure de début du traitement en cours. Demande faite au Service le 2026-11-30.
- **Une relance** (0066) montre le même écran, au-dessus de la version affichée, qui reste lisible et corrigeable dessous. La phrase dit « la version affichée reste en place, vos corrections seront reportées » à la place de « vous pouvez fermer Coulisses ». La partie gardée est faite d'emblée et dite « gardé » ou « gardées ». « Arrêter le traitement » est sous les étapes, comme au premier traitement. Design n'a pas dessiné ce cas : l'écran du premier traitement est repris tel quel.
- La direction artistique admet une boucle quand elle porte un état, et ce seul dépassement d'échelle pour dire « fait ».

## Précisé le 2026-12-11

Les 10 minutes par heure d'audio ne valent que pour le Mac où elles ont été mesurées. Accord de l'utilisateur, relayé par Pilotage : le temps restant mêle la vitesse apprise et l'avancement observé.
- **Vitesse apprise** : le service la donne dans l'état de la séance (`pace`). Pour chaque étape, c'est la médiane des 5 dernières exécutions réussies sur ce Mac, en minutes de calcul par heure d'audio. Elle se lit dans les provenances, sans rien enregistrer de plus (ADR 0095). Les premiers traitements et les relances sont comptés à part. Un essai raté n'est pas compté. Une exécution ne télécharge jamais de modèle, donc aucune n'en est faussée.
- **Sans historique** : on garde environ 10 minutes par heure d'audio. Précisé le 2026-12-15 : une étape sans historique de sa sorte (une relance qui n'en a pas encore) prend le temps par heure du moteur de la séance tel que les Réglages le montrent, appris sur ses premiers traitements, ou à défaut celui qu'il annonce (ADR 0100).
- **Mélange** : l'écran penche vers l'avancement observé de l'étape en cours (temps écoulé depuis son début, part faite) à mesure qu'elle avance. Le temps montré ne remonte toujours pas et ne fait pas de grand saut.

## Alternatives écartées
- Garder les disques, avec un anneau qui tourne au début : l'utilisateur veut l'avancement lisible d'un coup d'œil, et le temps qui reste en premier.
- Une ligne par étape : deux lignes qui avancent ensemble disent moins bien quand ce sera fini que la plus lente seule.
- L'heure d'ouverture de la page comme début : fausse dès qu'on revient sur la séance.

## Précisé le 2026-12-15 : la vitesse apprise
Mesuré en dév : 57 min d'audio traitées en 8 min, annoncées en 57 min. La médiane apprenait des séances de quelques secondes, où le chargement des modèles pèse des centaines de minutes par heure d'audio, et d'anciens modèles gardés sous le même nom de moteur. Désormais :
- une étape apprend le total de calcul de ses 5 dernières exécutions réussies, rapporté au total de leur audio, et non plus une médiane de rapports ;
- un audio de moins de 20 min n'apprend rien ; une séance courte est donc estimée au rythme des longues, sans son temps fixe ;
- seules comptent les exécutions faites par la version du moteur installée. Après une mise à jour du moteur, la page repart du temps que le moteur de la séance annonce (ADR 0100), jusqu'au premier traitement d'au moins 20 min.
