<div align="center">

# Coulisses

**Enregistrez votre répétition ou votre réunion.<br>Coulisses vous dit qui a dit quoi, mot pour mot, et en tire le compte rendu.**

Tout se passe sur votre Mac. Rien n'en sort, pas même le son.

[**Télécharger pour Mac**](https://github.com/Tibserre/coulisses/releases/latest) · Apple Silicon, macOS 14.4 ou plus récent · Gratuit et open source

</div>

![Une séance relue : chaque réplique attribuée à sa voix, les chapitres, le lecteur](docs/captures/transcript.png)

## Pourquoi Coulisses

Après une répétition d'impro ou une réunion d'équipe, on se souvient mal de qui a proposé quoi, de ce qu'on a décidé, des scènes qui ont marché. Les outils de transcription habituels envoient le son sur un serveur, demandent un compte, et confondent les voix dès qu'on est plusieurs autour d'une table.

Coulisses fait une seule chose, et la fait bien : **le débrief d'une séance enregistrée.**

- 🎙️ **Un geste pour commencer.** « Nouvelle note », et l'enregistrement démarre. Ou glissez un fichier audio ou vidéo sur la fenêtre.
- 🗣️ **Qui parle, et quand.** Chaque phrase est transcrite, attribuée à sa voix et calée sur l'enregistrement, même quand on se coupe la parole.
- ✍️ **Le compte rendu, rédigé pour vous.** Un titre, des chapitres et un résumé, en français, par un modèle de langage qui tourne sur votre Mac.
- 🔒 **Vos séances restent chez vous.** Pas de compte, pas de cloud, pas de télémétrie. Le traitement marche même sans Internet.

## Comment ça marche

**1. Enregistrez.** Le micro du Mac, un iPhone posé sur la table, et le son de l'ordinateur pour une visio (Zoom, Teams, Meet…). Vous pouvez aussi importer un enregistrement existant. Pendant la séance, notez un moment d'un geste : l'annotation se cale sur le bon instant.

**2. Laissez Coulisses écouter.** À l'arrêt, le traitement démarre en tâche de fond : une heure de séance demande quelques minutes de calcul. Vous pouvez fermer la fenêtre, et l'écran dit combien de temps il reste.

**3. Relisez.** Cliquez une réplique pour l'entendre. Donnez un nom à chaque voix. Corrigez un mot comme dans un document, d'un double-clic. Vos corrections ne se perdent jamais, même si vous refaites le traitement.

**4. Partagez le compte rendu.** Un résumé de répétition, un compte rendu de réunion, ou un message court à coller dans le groupe de la troupe. Exportez en Word, PDF ou Markdown.

![Le résumé d'une répétition, rédigé sur le Mac](docs/captures/resume.png)

## Pour une troupe, une équipe, un client

Chaque **espace** a ses personnes, ses projets, son glossaire et sa langue. Une troupe range ses séances par spectacle. Une équipe range les siennes par projet. Les espaces sont étanches entre eux.

![La page d'un espace : personnes, glossaire, projets, réglages](docs/captures/espace.png)

- **Glossaire.** Les prénoms, le jargon, les noms d'exercices : Coulisses les écrit correctement dès la transcription.
- **Jeu et personnages.** Pour les répétitions : on marque quand on joue et quand on discute, et chaque voix peut jouer un personnage.
- **Voix reconnues** (bêta). D'une séance à l'autre, Coulisses propose le nom d'une voix qu'il connaît déjà. Il ne nomme jamais personne sans votre accord.
- **Six langues.** Français, anglais, allemand, espagnol, italien et portugais. Le compte rendu est toujours rédigé en français.
- **Recherche.** ⌘K retrouve une phrase dans toutes vos séances et vous amène à l'instant où elle a été dite.

## Installer

1. Téléchargez le DMG de la [dernière version](https://github.com/Tibserre/coulisses/releases/latest) et glissez Coulisses dans Applications.
2. Au premier lancement, macOS bloque l'app, qui n'est pas notarisée. Ouvrez-la depuis Réglages Système › Confidentialité et sécurité › « Ouvrir quand même ».
3. Coulisses vous guide. Il montre ce qu'il faut télécharger pour écouter vos séances (quelques Go, une seule fois). Vous choisissez les langues, et il s'en occupe.
4. Pour les titres, chapitres et résumés, installez [Ollama](https://ollama.com). C'est facultatif : sans lui, vous avez déjà le texte et qui a dit quoi.

Les mises à jour arrivent d'elles-mêmes si vous l'acceptez, et ne s'installent jamais sans un clic de votre part.

<details>
<summary><strong>Si macOS refuse d'ouvrir Coulisses</strong> (Mac géré par une entreprise)</summary>

Sur un Mac géré, macOS peut refuser d'ouvrir Coulisses sans proposer « Ouvrir quand même ». Installez-la alors depuis le Terminal :

```bash
curl -fsSL https://raw.githubusercontent.com/Tibserre/coulisses/main/installer.sh | sh
```

Le script télécharge la dernière version, vérifie qu'elle est bien signée par Coulisses, puis l'installe. Il ne demande aucun mot de passe, et une ancienne version part à la Corbeille.

Cette méthode passe outre le contrôle de macOS (Gatekeeper). Sur un Mac géré, assurez-vous d'en avoir le droit. Le [script](installer.sh) est court : vous pouvez le lire avant de le lancer.

</details>

## Vos données

- **Rien ne quitte votre Mac.** L'app ne fait aucun appel réseau pendant qu'elle travaille. Les seules exceptions, toujours à votre demande : télécharger un modèle, chercher une mise à jour.
- **Tout est chez vous**, dans le dossier `~/Coulisses`. L'audio, les textes, vos corrections.
- **L'audio se libère, le texte reste.** Vous choisissez combien de temps garder le son. Le texte et les comptes rendus restent lisibles pour toujours.
- **Rien ne disparaît en silence.** Une erreur s'affiche avec ce qu'il faut faire. Une suppression se demande et se voit.

## Sous le capot

Pour les curieux, voici ce qui se passe entre le micro et le compte rendu.

### Le traitement d'une séance

```
             ┌─ transcription ── alignement des mots ─┐
  audio ─────┤                                        ├─ qui a dit quoi ─ chapitres, titre, résumé
             └─ qui parle quand (diarisation) ────────┘
```

| Étape | Ce qu'elle fait | Avec quoi |
|---|---|---|
| Transcription | L'audio devient du texte, aidé par le glossaire de l'espace | Cohere Transcribe 2, en 8 bits, sur MLX |
| Alignement | Chaque mot reçoit son temps exact, mesuré sur l'audio | wav2vec2 (CTC), un aligneur par langue |
| Diarisation | Repère combien de voix parlent, et quand | DiariZen pour le moteur précis, pyannote community-1 pour le rapide |
| Attribution | Réunit les deux : chaque mot reçoit sa voix | Chevauchement temporel, une seule voix à la fois quand on se coupe la parole |
| Rédaction | Chapitres, titre, résumés | Un modèle de langage local par [Ollama](https://ollama.com), au choix |

Transcription et diarisation tournent **en parallèle**. Deux moteurs sont proposés : le **précis** (environ 6 minutes de calcul par heure d'audio sur un Mac récent) et le **rapide** (environ 3 minutes), qui convient bien aux visios. Coulisses apprend le temps réel de chaque moteur sur votre Mac.

![Réglages › Transcription : les deux moteurs et ce qui est installé sur ce Mac](docs/captures/reglages.png)

### Les principes qui ne se négocient pas

- **Des temps mesurés, jamais inventés.** Chaque horodatage vient de l'audio. Un mot sans temps mesuré reste sans temps.
- **Mieux vaut trop de voix que pas assez.** Le nombre de présents est un minimum. Deux voix confondues sont pires que deux voix à réunir d'un clic.
- **Rejouable.** Un traitement terminé ne change plus. En refaire un crée une nouvelle version, et vos corrections y sont reportées.
- **Transparent.** Chaque résultat garde sa provenance : le moteur, sa version, les modèles, les réglages, la durée et la mémoire.

### Ce qu'on peut brancher

- **Vos assistants, en lecture seule.** Un connecteur [MCP](https://modelcontextprotocol.io) permet à Claude Desktop, Claude Code ou un autre client local de chercher et de lire vos séances. Il est coupé par défaut et s'ouvre espace par espace, avec ou sans les noms des personnes (remplacés par « Personne A », « Personne B »…). Chaque lecture est inscrite dans un journal.
- **Vos propres résumés.** Les actions de résumé sont modifiables, et vous pouvez en créer : un nom, une consigne, et Coulisses s'occupe du reste (contexte de la séance, langue, découpage des longues séances).
- **Le modèle de langage de votre choix**, parmi ceux installés dans Ollama, réglable pour chaque type de rédaction.
- **Plusieurs micros à la fois**, dont un iPhone par Continuité, sur la même horloge. Chaque piste est gardée sans perte, en FLAC.

### La pile technique

- **Application** : un service Python 3.12 ([FastAPI](https://fastapi.tiangolo.com)), une interface React 19 + TypeScript (Vite, [Astryx](https://www.npmjs.com/package/@astryxdesign/core)), un lanceur natif macOS en Swift, les mises à jour par [Sparkle](https://sparkle-project.org).
- **Moteur** : un dépôt à part, `coulisses-moteur`, utilisé par version étiquetée et par un contrat publié (schémas JSON). Chaque étape tourne dans son propre processus, et les modèles s'exécutent sur la puce Apple (MLX, Metal).
- **Données** : SQLite, et des fichiers lisibles sur le disque. Aucun serveur.

Les auteurs des modèles utilisés sont cités dans Réglages › Avancé.

## Contribuer

Architecture, lancement depuis les sources, tests, construction de l'app et publication : [`docs/developper.md`](docs/developper.md). Les décisions de conception sont expliquées dans [`docs/decisions/`](docs/decisions/README.md), et le produit dans [`docs/produit/spec-v1.md`](docs/produit/spec-v1.md).

Coulisses est distribué sous [licence MIT](LICENSE).
