# 0097 — Reprendre une correction au passage

Statut : Acceptée (2026-11-30 : écran validé par l'utilisateur sur la toile, rangée « La même arrivée, proposée autrement » de la page « 4 · Une séance » ; changement de la base accordé le même jour. 2026-12-02 : la réplique sans équivalent, écran validé, nouvelle sorte de correction et son heure accordées par l'utilisateur). Complète 0028 : le report par le temps mesuré ne change pas, seul ce qu'on fait de ce qui n'a pas suivi change.

## Contexte
Après une relance, les corrections de texte que le report n'a pas pu poser étaient listées dans « Versions », loin de leur passage ; pour les reprendre, il fallait retaper le texte. Une testeuse ne comprenait pas pourquoi l'app lui demandait de reprendre une correction que la nouvelle version disait déjà (un terme ajouté au glossaire).

## Décision
- **Où elle se poserait.** Pour chaque correction de texte non reportée, le service dit la réplique de la nouvelle version qui partage le plus de temps mesuré avec celle qu'elle corrigeait (`NotCarried.turn`), ou qu'aucune ne la recouvre. C'est là que l'écran la montre et pose la question « Remettre votre correction ? ».
- **Une réplique sans équivalent.** Quand aucune réplique ne recouvre son passage, l'écran demande « Remettre cette réplique ? » à sa place. Oui la remet : une nouvelle sorte de correction (`restore_turn`), avec le texte de l'utilisateur, le début, la fin et la voix de la version précédente (cette voix passée par la correspondance des voix du report ; sans correspondance, voix inconnue). Début et fin ont été mesurés par le moteur sur le même audio, dans la version précédente : ils sont gardés tels quels ; ses mots n'ont aucun temps (P2). La vue la donne à part (`restored`), placée après la dernière réplique qui commence avant elle : les index des répliques du moteur ne bougent pas. Elle s'annule comme une correction et se décrit « Réplique remise à 44:12 ». Elle suit les versions suivantes : remise encore tant qu'elles ne l'ont pas, « déjà dans la nouvelle version » si l'une la dit, à reprendre si une réplique la recouvre avec un autre texte. Elle ne se corrige pas ni ne change de voix : on l'annule et on la refait.
- **Oui.** Le texte que l'utilisateur avait tapé devient une correction de la nouvelle version, sur cette réplique (`POST /api/seances/{id}/a-reprendre/{edit_id}/remettre`). Elle s'annule comme les autres. La version demandée est vérifiée comme pour toute correction : jamais écrite sur une autre version.
- **Non.** La correction quitte « à reprendre », par la décision de l'utilisateur (`…/ecarter`) ; le texte de la nouvelle version reste. L'original reste sur la version précédente, lisible (P8).
- **La réponse est gardée.** `edit_carryover.settled` (`put_back` ou `dismissed`) et `settled_at` (migration 0015) ; « oui » y relie la copie faite (`carried_edit_id`). Une correction déjà répondue ne se répond pas deux fois. Rien n'est supprimé.
- **Déjà dans la nouvelle version.** Une correction de texte que la nouvelle version dit déjà (0028) porte `already` : rien à annuler, et sa réplique ne compte pas comme corrigée (pas de « Revenir au texte d'origine »). Sa copie reste écrite, pour qu'elle suive les versions suivantes.
- **La date d'une correction reportée** est celle où l'utilisateur l'a faite, pas celle de la relance.

## Conséquences
- Le compte « à reprendre » de chaque version baisse à chaque réponse.
- Une voix ou un chapitre non reportés, ou une correction reportée en partie, restent listés comme avant (pas de question au passage) ; « non » vaut aussi pour eux.
- Une réplique remise n'est pas dans les chapitres détectés par le moteur ni dans leurs bornes ; elle appartient au chapitre de la réplique qu'elle suit. Résumés, export et connecteur doivent la lire à part (`restored`) : demandé à Rédaction et à Connecteur.
- La recherche la trouve, et l'ouvre à la réplique qu'elle suit.
- Le « non » ne s'annule pas par Cmd-Z.

## Alternatives écartées
- Laisser la page poster une correction ordinaire pour le « oui » : la correction resterait « à reprendre », et deux pages ouvertes la remettraient deux fois.
- Effacer la ligne du report au « non » : une décision de l'utilisateur ne se lit plus, et le compte de la version change sans trace.
