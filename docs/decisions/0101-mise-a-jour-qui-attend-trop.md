# 0101 — Une version qui attend depuis 7 jours ouvre seule la fenêtre de mise à jour

Statut : Acceptée (2026-12-14, choix de l'utilisateur sur les maquettes du Design, toile page « 8 · Mises à jour », rangée « Niveau 3 » : « celle de Sparkle » plutôt qu'une fenêtre à nous, puis « Oui, 7 jours »). Reprend, dans les ADR 0051 et 0075, la règle « aucune fenêtre ne s'ouvre d'elle-même » : elle ne vaut plus après ce délai.

## Contexte
- Les testeurs ne voient pas qu'une mise à jour les attend. « Mettre à jour » dans la colonne (0051, 0075) se laisse ignorer des semaines.
- L'utilisateur a choisi trois niveaux qui s'ajoutent : une pastille dans la barre du haut et une carte en bas à droite, montrée une fois par version (Interface), puis, au bout d'un délai, la fenêtre de Sparkle elle-même (ici).

## Décision
- L'app du Dock retient, d'un lancement à l'autre, la version qui attend, depuis quand, et quand « Plus tard » la ramène (réglages `versionEnAttente`, `versionEnAttenteDepuis`, `versionRappelee`).
- **Au lancement**, si une version attend depuis 7 jours, ou si 7 jours ont passé depuis « Me le rappeler plus tard », la fenêtre de Sparkle s'ouvre d'elle-même, même quand la page montre son rappel. Jamais pendant un enregistrement ni un traitement : elle attend leur fin, comme quand la page retire son rappel (0075).
- Seulement si l'utilisateur a accepté que Coulisses cherche seul ses mises à jour (0040) : sinon, rien ne change.
- « Me le rappeler plus tard » la ramène 7 jours après, au lancement. « Ignorer cette version » : plus rien jusqu'à la suivante. Installer, ou une recherche qui ne trouve plus rien : tout est oublié. Une version plus récente trouvée entre-temps repart de zéro.
- La page reçoit la version qui attend (`updates.version`, par exemple « 0.46.0 ») tant que `ready` est vrai : sa carte se montre une fois par version.
- Rien ne se télécharge ni ne s'installe sans clic (0040, inchangé).

## Conséquences
- La fenêtre ne s'ouvre qu'au lancement : une app restée ouverte des semaines ne la montre qu'à son prochain démarrage.
- Une version trouvée pour la première fois compte à partir de ce jour-là, pas de sa publication.
- Le cas de la personne qui a refusé la recherche automatique reste ouvert (un autre choix de l'utilisateur, qui touche P1 et 0040).

## Vérification
- App publiée, recherche automatique acceptée, une version plus récente dans l'appcast : au premier lancement, la fenêtre ne s'ouvre pas si la page montre son rappel. En reculant `versionEnAttenteDepuis` de 8 jours (`defaults write`), la fenêtre s'ouvre au lancement suivant, sauf pendant un enregistrement ou un traitement.
- « Plus tard » : elle ne revient pas au lancement suivant ; en reculant `versionRappelee`, elle revient.
- « Ignorer cette version » : plus rien au lancement.

## Précisé le 2026-12-16 : la fenêtre de Sparkle d'abord
Choix de l'utilisateur (« oui, l'app d'abord ») : quand la fenêtre de Sparkle doit s'ouvrir au lancement, la fenêtre d'un moteur à mettre à jour attend qu'elle soit fermée ; sinon rien ne change.
- L'app donne `updates.sparkleFirst` à la page (`window.coulissesApp`, évènement `coulisses:mises-a-jour`) : vrai dès le lancement si une version attend depuis 7 jours, jusqu'à la fermeture de la fenêtre de Sparkle, quel que soit le choix fait (ou rien trouvé). Faux si elle ne s'ouvre finalement pas (accord retiré, version ignorée, app réveillée par un assistant sans fenêtre).
- Pendant un enregistrement ou un traitement, la fenêtre de Sparkle attend qu'il finisse : `updates.sparkleFirst` reste vrai jusque-là.
- Absent dans l'app de dév et dans un navigateur : la page n'attend rien.
