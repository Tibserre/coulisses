# Développer Coulisses

Ce dépôt contient **l'application**. Le traitement de l'audio (transcription, alignement, diarisation, attribution) est fait par **le moteur**, dépôt `coulisses-moteur`, utilisé par version (`vX.Y.Z`) et par son contrat.

- Produit : [`produit/spec-v1.md`](produit/spec-v1.md)
- Plan et état : [`produit/plan-v1.md`](produit/plan-v1.md)
- Décisions : [`decisions/`](decisions/README.md)
- Direction artistique : [`produit/direction-artistique.md`](produit/direction-artistique.md)
- Versions : [`CHANGELOG.md`](../CHANGELOG.md), numérotées à la publication, jamais à la fusion (ADR 0064).

## Lancer

Une fois, après un clonage :

```bash
uv sync
cd web && npm install && npm run build
```

Le moteur (étiquette dans `pyproject.toml`) a besoin de ses modèles et de ses environnements (DiariZen ; torch, pour la transcription, l'alignement et le filet pyannote) : `uv run coulisses-models installer-environnement diarizen` et `… torch`, puis `uv run coulisses-models telecharger <clé>` pour chaque modèle (`uv run coulisses-models catalogue`).

```bash
uv run coulisses-app
```

Le service écoute sur `http://127.0.0.1:8765` et ouvre l'interface. Les séances vont dans `~/Coulisses/Données`. Ctrl-C arrête le service ; un traitement en cours reprend au lancement suivant.

**Pour développer** (ADR 0040), jamais sur les vraies séances :

```bash
uv run coulisses-app --dev
```

Le service écoute alors sur le port 8766, sur `~/Coulisses/Données-dev` (ou le dossier donné par `COULISSES_DATA_DIR`), et refuse le dossier des données réelles. `scripts/installer-lanceur.sh --dev` installe l'app « Coulisses (dév) », icône graphite, qui le lance depuis le dépôt ; elle vit à côté de Coulisses sans partager ni service, ni données, ni permissions.

Chaque tâche a son worktree (`.claude/worktrees/…`), avec son propre `.venv` et son propre `web/node_modules` (environ 350 Mo). Après une fusion dans `main`, `scripts/nettoyer-worktrees.sh` dit ce qu'il retirerait : les worktrees sur une branche dont tout est dans `main`, sans modification, sans fichier ignoré à garder et sans processus en cours, puis les branches fusionnées. Un worktree détaché est toujours gardé : il peut être le dossier d'un rôle (un abandonné se retire à la main, `git worktree remove`). `scripts/nettoyer-worktrees.sh --retirer` le fait.

Pendant le développement de l'interface : `cd web && npm run dev` (port 5173, l'API passe par le service de dév ; `COULISSES_PORT` en vise un autre).

## Construire l'app à donner

Pour les amis (ADR 0040, 0041) : une `Coulisses.app` autonome, avec son Python, l'app, le moteur, l'interface, ffmpeg, ffprobe, uv et le modèle pyannote community-1, copié depuis `~/Coulisses/Modèles` après vérification de chaque fichier (`[modele_livre]` de `scripts/construction.toml`). La première fois, `--telecharger` va chercher l'archive de ffmpeg et le Python autonome (versions et empreintes dans `scripts/construction.toml`) ; ensuite, rien ne passe plus par le réseau.

```bash
uv run python scripts/construire.py --telecharger
scripts/essai-paquet.sh dist/Coulisses.app
```

L'essai lance le service de l'app comme son lanceur, réseau coupé et sans Homebrew, sur un dossier temporaire, et traite une séance synthétique avec les vrais modèles.

## Publier une version

Depuis `main` à jour, dans `~/Coulisses/App`, en quatre temps (ADR 0040, 0064) :

```bash
uv run python scripts/publier.py --numeroter         # calcule la version, l'écrit, commite et pose l'étiquette
uv run python scripts/publier.py vX.Y.Z              # prépare tout ici, n'envoie rien
uv run python scripts/publier.py vX.Y.Z --envoyer    # cette préparation, en pré-version
uv run python scripts/publier.py vX.Y.Z --confirmer  # les amis la reçoivent
```

Numéroter tire la version suivante des commits depuis la dernière étiquette (`feat` : mineure ; `fix`, `perf` : corrective ; `!` : majeure) et l'écrit dans les fichiers de `release.toml` et dans `CHANGELOG.md` ; on réécrit ensuite les notes pour les utilisateurs. Préparer passe tous les tests de l'étiquette, construit et signe l'app (en même temps que les tests Python, chaque étape dans son journal), l'essaie, vérifie qu'elle garde l'exigence désignée et ouvre la base de la version publiée avant, puis fait le DMG, sa signature EdDSA, les notes (tirées de `CHANGELOG.md`) et l'appcast signé, dont la fenêtre de mise à jour montre les notes de chaque version sautée depuis celle installée, dans `~/Coulisses/Publications/vX.Y.Z`. La toute première publication se prépare avec `--premiere` (il n'y a encore rien à comparer). La pré-version n'a pas d'appcast : vous l'installez et vous en servez ; confirmer vérifie que son DMG est celui préparé, puis publie l'appcast. Enfin, `git push origin main` et l'étiquette. Le dépôt doit être public pour que les apps des amis le lisent.

## Tests

```bash
uv run pytest                 # service, avec les faux moteurs du moteur (secondes)
uv run pytest -m slow         # la vraie chaîne sur un enregistrement synthétique (≈ 1 min)
uv run ruff check . && uv run pyright
cd web && npm test && npm run typecheck && npm run lint
```

Après un clonage : `git config core.hooksPath .githooks` active les garde-fous (données de séance hors de git, messages de commit, section « Non publié » de `CHANGELOG.md` réécrite à chaque fusion).
