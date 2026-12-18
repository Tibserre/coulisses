# Glossaire du domaine

Vocabulaire unique du projet. **Interface, docs et prompts** utilisent le terme français ; **le code** utilise l'identifiant anglais, sans exception ni synonyme.

| Français | Code | Définition |
|---|---|---|
| Espace | `space` | Ce qui regroupe des séances et les gens qui y participent : une troupe d'impro, une équipe, un client (ADR 0020). Possède des membres, des invités, un glossaire, des projets, des réglages. Étanche : une personne n'appartient qu'à un espace. |
| Modèle de départ | `space_template` | Pré-remplissage des réglages d'un espace à sa création (« Troupe d'impro », « Réunions de travail », « Vide »). Pas un type : tout reste modifiable ensuite. |
| Reconnaissance des voix | `voice_recognition` | Réglage d'un espace : reconnaître une personne d'une séance à l'autre par sa voix. Désactivé par défaut. |
| Jeu et personnages | `theatre` | Réglage d'un espace, sous « Théâtre » : la bascule Jeu ⇄ Discussion de l'enregistrement, le genre des chapitres, les personnages joués au nommage des voix. Éteint par défaut, y compris pour les espaces d'avant, sauf pour un nouvel espace créé avec le modèle de départ « Troupe d'impro » ; une séance déjà faite garde ce qu'elle a (ADR 0091). |
| Accessible au connecteur | `connector_access` | Réglage d'un espace : ses séances peuvent être lues par le connecteur des assistants. Fermé par défaut ; fermé, l'espace n'apparaît dans aucune réponse du connecteur (ADR 0065). |
| Transmettre les noms | `connector_names` | Réglage d'un espace : le connecteur rend les noms tels quels. Fermé par défaut : chaque nom connu de l'espace devient « Personne A », « Personne B »…, au mieux (ADR 0065). |
| Connecteur | `connector` | Ce qui laisse un assistant (Claude Desktop, Claude Code, un client MCP local) lire Coulisses sans le piloter : le pont `coulisses-mcp` et les routes `/api/connecteur/…`. Coupé par défaut, ouvert dans les Réglages (ADR 0065). |
| Journal des accès | `connector_access_log` | Chaque lecture réussie du connecteur : date, outil, séance, avec ou sans les noms. Jamais purgé ; sans le texte cherché (ADR 0065). |
| Langue d'une séance | `language` | La langue parlée, que le moteur transcrit et aligne (code ISO 639-1, « fr » par défaut) : celle d'un espace pour ses nouvelles séances, celle d'une séance pour son traitement, celle d'une version d'après la provenance (ADR 0072). |
| Attente du modèle | `waits_for_models` | Un traitement en file qui attend ce qui manque à la chaîne pour sa langue (modèles, outils de calcul) au lieu d'échouer ; la séance le dit (`processing_waits_for`) (ADR 0072, 0080). |
| Membre | `member` | Personne d'un espace, avec un rôle libre (« coach », « comédienne », « cheffe de projet »). |
| Invité | `guest` | Personne extérieure présente à une ou plusieurs séances d'un espace. |
| Personne | `person` | Membre ou invité. Ce à quoi un locuteur est rattaché. |
| Projet | `project` | Regroupe des séances d'un espace (un spectacle pour une troupe). Une séance appartient à un projet de son espace, ou à aucun ; un projet s'archive, ses séances y restent. |
| Dossier d'export | `export_folder` | Dossier du Mac choisi une fois, où « Exporter » écrit le fichier d'une séance, sauf « Ailleurs… » (ADR 0030, 0098). |
| Index de recherche | `search_index` | Cache plein texte des transcriptions corrigées, notes, résumés et titres ; reconstruit à la demande, jamais une source de vérité. |
| Séance | `session` | Un enregistrement (répétition, atelier, réunion), de 1 h à 2 h. Unité de traitement. Appartient à un espace. |
| Présents | `attendees` | Personnes présentes à une séance. Leur nombre donne le minimum de locuteurs. |
| Source audio | `audio_source` | Un fichier audio original d'une séance (capté ou importé). Une seule est traitée en V1 ; chaque micro ajouté en ajoute une (`mic2`, `mic3`…, ADR 0031, 0033), le son de l'ordinateur aussi (`system`, ADR 0032). |
| Son de l'ordinateur | `system_audio` | Tout ce que le Mac joue pendant une réunion en ligne ou hybride, enregistré avec le micro, sur son horloge (source `system`, ADR 0032). |
| Mix | `mix` | La piste que le moteur traite quand une séance a le son de l'ordinateur : le micro plus ce son, baissés d'un seul gain (`sources/mix.wav`, puis `mix.flac` une fois l'enregistrement fini, ADR 0046). Un audio dérivé, refait depuis les sources. |
| Mix d'écoute | `listening_mix` | Ce que la page d'une séance fait entendre quand elle a le son de l'ordinateur : le mix, micro baissé quand personne n'y parle (`sources/listening.wav`, puis `listening.m4a`, du FLAC dans un MP4 ; `listening.flac` avant l'ADR 0073 ; ADR 0037, 0046, 0074). Le moteur ne l'entend pas. |
| Écoute | `heard` | Ce que la page d'une séance fait entendre : le mix d'écoute, ou la piste elle-même (la copie d'écoute de la v0.38.2 tant qu'elle existe ; `lossless.heard_path`, ADR 0074). |
| Onde de la séance | `waveform` | Les niveaux du son d'écoute, une crête toutes les 50 ms, mesurés par ffmpeg sur le fichier entendu, jamais tirés des répliques (`sessions/<id>/onde.json`) ; refaite quand ce son change, mesurée avant la purge et gardée après (choix de l'utilisateur). |
| Copie d'écoute | `listening_copy` | La copie en MP4 que la v0.38.2 faisait d'une piste entendue telle quelle (`sources/listening-copy.m4a`, ADR 0073) : entendue tant que la piste est en FLAC brut, supprimée une fois la piste dans un MP4 (ADR 0074). Plus jamais faite. |
| Source de référence | `reference_source` | La source audio qui sert de base de temps quand une séance en a plusieurs. |
| Micro principal | `reference_source` (captée) | Le micro choisi en premier à l'enregistrement : la source de référence, celle qui est traitée (ADR 0033). |
| Micro ajouté | `mic2`, `mic3`… | Un micro de plus enregistrant en même temps, choisi dans la liste des micros (« + » ou le chevron à côté du micro) ; gardé, pas encore traité (ADR 0031, 0033, 0067). |
| Audio dérivé | `derived_audio` | Audio produit par une étape (rééchantillonné, déréverbéré, mixé). Purgé avec l'original. |
| Alerte d'enregistrement | `recording_alert` | Ce qu'un enregistrement en cours demande à l'utilisateur : personne ne parle depuis un moment, ou il dure depuis longtemps (ADR 0054). Une question, jamais un arrêt. |
| Rappel d'enregistrement | `reminders` | Réglage : après combien de silence, et toutes les combien de temps, un enregistrement en cours le rappelle (ADR 0054). |
| Marqueur | `marker` | Repère horodaté posé à la main : `scene`, `discussion`, `key_moment`. |
| Annotation | `timed_note` | Texte libre de l'utilisateur, horodaté, pris pendant l'enregistrement (touche N), à l'heure de sa première lettre (ADR 0056). |
| Note | `note` | Texte libre de l'utilisateur, écrit après la séance et rattaché à elle ; lue par chaque génération. Le bouton « Nouvelle note » commence, lui, une séance (choix de l'utilisateur, ADR 0056). |
| Phase | `phase` | Intervalle de la séance de type `scene`, `discussion` ou `other`. Détectée puis corrigeable. Dans l'interface : « chapitre », de type « Jeu », « Discussion » ou « Autre » (ADR 0024). |
| Étape | `stage` | Un maillon du traitement : `prepare`, `dereverb`, `transcribe`, `align`, `diarize`, `attribute`, `segment_phases`, `title`, `summarize`. |
| Exécution | `run` | Une exécution d'une étape sur une séance, avec ses entrées, sa sortie, sa provenance, son statut. Immuable une fois terminée. |
| Exécution active | `active_run` | Pour une séance et une étape, l'exécution affichée et utilisée en aval. Les exécutions d'une version deviennent actives ensemble. |
| Version (du traitement) | `version` | Une exécution « qui a dit quoi » réussie, avec les exécutions dont elle vient. Chaque version a ses propres corrections ; une seule est affichée. |
| Relance | `rerun` | Refaire le traitement depuis la version affichée, pour en faire une nouvelle : tout (`all`), le texte (la transcription) ou les voix (la séparation des voix). |
| Statut d'exécution | `run_status` | `queued`, `running`, `succeeded`, `failed`, `stale` (périmée : l'exécution affichée d'une étape qu'une relance refait ; état calculé, le statut enregistré d'une exécution finie ne change jamais). |
| Tâche | `job` | Travail mis en file pour une séance (une chaîne à lancer, une étape à relancer, une génération). Produit une ou plusieurs exécutions. La file survit à un redémarrage. |
| Rédaction | `writing` | Ce qu'un modèle de langage écrit pour une séance : son titre, ses chapitres, ses résumés. Chacune a son modèle, choisi dans les Réglages (ADR 0039). Pas une tâche (`job`) : une rédaction demandée devient une tâche en file. |
| Capacité | `capability` | Ce qu'un moteur déclare savoir faire (ex. horodatage mesuré au mot, nombre minimal de locuteurs, glossaire). |
| Moteur | `engine` | Implémentation interchangeable d'une étape (ex. un modèle de transcription donné). Dans l'interface, « moteur » désigne un profil (`profile`), précis ou rapide (ADR 0100). |
| Référence de modèle | `model_ref` | Dépôt et révision épinglée d'un modèle, choisis par un profil, jamais par un moteur. |
| Profil | `profile` | Choix d'un moteur + réglages pour chaque étape. Défini par le moteur, qui en publie deux : précis (par défaut) et rapide (ADR 0100). L'interface l'appelle « moteur ». |
| Provenance | `provenance` | Moteur, version, modèle, réglages, durée, mémoire max, date d'une exécution. |
| Temps de traitement | `processing_times` | Ce que chaque exécution du moteur a coûté (durée, mémoire), avec ce qu'elle a fait tourner et la description du Mac, relu dans les provenances ; exporté par l'utilisateur, sans rien d'une séance (ADR 0095). |
| Geste demandé | `requested_step` | Ce que l'état du moteur demande à l'utilisateur sur ce Mac : télécharger un modèle, installer un environnement, supprimer un modèle remplacé ou un ancien environnement (ADR 0049). |
| Mise à jour qui attend une action | `update_notice` | Un ou plusieurs gestes demandés pour une même raison (un modèle remplacé, ce qui manque au traitement, d'anciens environnements), montrés ensemble au lancement avec deux sorties (ADR 0049). Gardée pour de bon (« Garder l'ancien modèle », « La garder ») : `dismissed`. |
| Locuteur | `speaker` | Voix distincte trouvée par la diarisation dans une séance (« Locuteur 3 »). Pas encore une personne. Dans l'interface, on dit « voix » pour le désigner (« Nommer cette voix », « Une nouvelle voix »). |
| Rattachement | `speaker_assignment` | Lien d'un locuteur vers une personne, ou vers un personnage joué par une personne. |
| Personnage | `character` | Rôle joué pendant une scène. Un locuteur peut être « personnage joué par Marie ». |
| Empreinte vocale | `speaker_embedding` | Vecteur caractérisant la voix d'un locuteur. Conservée après purge. |
| Profil vocal | `voice_profile` | La voix d'une personne de l'espace, faite des empreintes des voix nommées d'après elle. Recalculé à chaque fois, jamais stocké (ADR 0057). |
| Voix reconnue | `voice_proposal` | Proposition « C'est Marie ? » pour une voix sans nom proche du profil vocal d'une personne. Jamais appliquée sans l'utilisateur ; la refuser est une correction (`reject_voice_match`). |
| Réplique remise | `restore_turn` | Réplique que la nouvelle version n'a pas, remise par l'utilisateur au « oui » de « Remettre cette réplique ? » : son texte, son heure et sa voix de la version précédente, sans temps de mot (ADR 0097). S'annule comme une correction. |
| Transcription (sortie) | `transcript` | Sortie de `transcribe` ou `align` : les mots d'une séance, horodatés si mesurés. |
| Diarisation (sortie) | `diarization` | Sortie de `diarize` : les segments de locuteurs et la liste des locuteurs. |
| Mot | `word` | Unité du transcript : texte, début et fin (mesurés, ou absents avant alignement), confiance de la transcription (`asr_confidence`), locuteur. |
| Segment de locuteur | `speaker_segment` | Intervalle où un locuteur parle, produit par la diarisation. Une seule voix à la fois dans les deux moteurs de l’app (moteur v2.0.0, ADR 0108 du moteur) ; une voix peut n'avoir aucun segment. |
| Tranche | `chunk` | Portion d'audio transcrite d'un seul tenant ; bornes = positions de coupe. À ne pas confondre avec un segment de locuteur. |
| Vérification du type | `review` | Un chapitre détecté relu seul par le LLM pour dire s'il est joué ou non (ADR 0045). À ne pas confondre avec la relecture, où l'utilisateur corrige les chapitres. |
| Partie | `section` | Portion de la transcription lue en un appel au LLM quand une rédaction ne lit pas la séance d'un coup : les chapitres, par parties de même durée (ADR 0044) ; un résumé trop long pour la fenêtre du modèle (ADR 0022). À ne pas confondre avec une tranche. |
| Part horodatée | `timed_share` | Part des mots d'un transcript qui portent un temps mesuré (ADR 0011). |
| Locuteur principal | `speaker` (d'un mot attribué) | Locuteur qui couvre le plus longtemps un mot ; les autres locuteurs actifs sont gardés (`speakers`). |
| Mot incertain | `uncertain` | Mot rattaché à un locuteur par une règle, pas par le recouvrement de son temps avec la diarisation : mot dans un blanc rattaché au segment le plus proche (moins de 0,5 s), ou mot sans temps rattaché à ses voisins. Voir ADR 0011. |
| Tour bien attribué | `turns_correct` | Mesure du banc : tour de référence (≥ 1 s) dont la majorité des mots va à la bonne personne. |
| Tour de parole | `turn` | Suite de mots consécutifs du même locuteur. Unité d'affichage. |
| Référence de mesure | `annotation` | Ce qu'une personne a entendu sur une fenêtre d'une séance (texte et personne par tour, cochés « vérifié »), pour mesurer le moteur (`coulisses-banc juger`). Distincte des corrections : elle ne modifie aucun résultat et ne sert qu'à la mesure. |
| Correction | `edit` | Modification utilisateur (texte, locuteur, phase). Stockée à part des sorties de moteurs. Dans le code de l'interface : `EditRequest` (ce qu'on demande), `EditInfo` (l'historique). |
| Vue corrigée | `corrected_view` | Sortie de l'exécution active avec les corrections appliquées. Ce qu'affiche l'app et ce que lisent les résumés. |
| Report des corrections | `edit_carryover` | Réapplication des corrections de la version remplacée sur la nouvelle, par le temps mesuré (ADR 0028). Ce qui n'a pas pu être reporté est listé avec sa raison. |
| Glossaire | `glossary` | Termes d'un espace : prénoms, jargon, formats, exercices, personnages récurrents, sigles. |
| Action | `action` | Modèle de résumé : nom, description, prompt. Ex. « Résumé Impro ». Fournie (fichier de l'application, clé = nom du fichier) ou à soi (en base, clé `perso-<id>`). Une action fournie modifiée garde sa clé ; sa version modifiée est en base (`based_on`), l'original reste restaurable. |
| Assemblage | `prompt_assembly` | Construction du prompt complet dans l'ordre fixe de la spec §7.9. Seul chemin vers le LLM. |
| Génération | `generation` | Un résultat d'action sur une séance, avec le prompt complet envoyé et la provenance. |
| Conservation | `retention` | Politique de durée de vie de l'audio. |
| Purge | `purge` | Suppression de tout l'audio d'une séance à échéance. Le texte reste. |
| Suppression | `deletion` | Suppression manuelle et confirmée : de l'audio seul, ou de la séance entière, texte compris. Distincte de la purge. |
| Journal des suppressions | `deletion_log` | Trace de chaque purge et de chaque suppression : quand, quoi, quelle séance. Il dit aussi chaque passage en FLAC (des WAV supprimés une fois prouvés identiques, ADR 0046). |
| Gardé en FLAC | `lossless` | Une piste enregistrée par l'app, gardée sans perte en FLAC une fois l'enregistrement fini : les mêmes échantillons, deux fois moins de place (ADR 0046). |
| Audio gardé | `keep_audio` | Option d'une séance : son audio n'est jamais purgé (ADR 0029). Remplace « épinglée ». |
| Préavis | `notice` | Délai entre l'annonce d'une purge et la purge elle-même : 7 jours, le premier des deux rappels de purge (ADR 0083). |
| Rappel de purge | `reminder_days` | Chacun des deux avertissements fixes avant une purge, 7 puis 3 jours avant (ADR 0083). Distinct des rappels d'enregistrement (`reminders`, ADR 0054). |
| Annonce de purge | `purge_announcement` | Avertissement (bandeau, notification macOS) qu'une purge aura lieu ; le préavis court à partir de lui. |
| Avis de purge | `purge_alert` | La notification macOS d'une annonce ou d'un rappel de purge : le service la donne, l'app du Dock la montre une seule fois (ADR 0029). |
| Prolonger | `extend` | Garder l'audio d'une séance une durée de conservation entière à partir d'aujourd'hui. |
| Banc d'essai | `bench` | Outillage de mesure des moteurs sur mes données (`evaluation.md`). |
| Campagne | `campaign` | Une série de tests du banc : des systèmes × les fichiers d'un jeu de test, avec son rapport. |
| Système | `system` | Dans une campagne, une combinaison testée : moteur de transcription, modèle, réglages, et alignement si besoin. |
| Classement | `leaderboard` | Tous les systèmes mesurés sur un même jeu de test, du meilleur au moins bon (règles : `evaluation.md`). |
| Étape reprise | `reused run` | Étape identique déjà calculée, réutilisée au lieu d'être recalculée ; signalée par un fichier `.reprise.json`. |
| Corpus | `corpus` | Enregistrements publics téléchargés pour le banc (tri préalable), convertis en jeu de test. |
| Jeu de test | `dataset` | Fichiers audio et leurs références. Type : vérification (synthétique), public (tri préalable), personnel (vos séances). |
| Extrait annoté | `reference_excerpt` | 10–15 min annotées à la main (qui parle quand, phases). Vérité terrain du banc. |
