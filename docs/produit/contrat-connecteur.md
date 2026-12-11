# Contrat du connecteur (ADR 0065)

Les routes du service pour le connecteur des assistants : celles que lit le pont `coulisses-mcp`, et celles des Réglages et des espaces. Le service applique toutes les règles (connecteur ouvert, espaces accessibles, noms masqués) ; le pont ne filtre rien lui-même. Les noms de champs JSON sont en anglais, comme le reste de l'API ; les messages, en français.

## 1. Ce que lit le pont : `/api/connecteur/…`

Toutes en **GET**. Le pont n'envoie rien d'autre ; aucune route de ce préfixe n'accepte autre chose, HEAD compris (405, coupé ou non : ce refus ne dit rien). Les identifiants suivent le glossaire (`phases` pour les chapitres, `timed_notes` pour les annotations, `note` pour la note d'après séance, `generations` pour les résumés) ; les outils du pont les présentent à l'assistant avec les mots de l'interface.

### Erreurs communes
| Cas | Code | `detail` |
|---|---|---|
| Requête venue d'une page web (en-tête `Origin`, ou `Sec-Fetch-Site` autre que `none`) | 403 | « Le connecteur ne se lit que par son pont. » |
| Connecteur coupé (Réglages) | 403 | « Le connecteur de Coulisses est coupé. Ouvrez-le dans Coulisses › Réglages › Connecteur. » |
| Séance inconnue, ou dans un espace fermé au connecteur | 404 | « Séance introuvable, ou dans un espace fermé au connecteur. » (les deux cas ne se distinguent pas) |
| Résumé inconnu de cette séance | 404 | « Résumé introuvable. » |
| Transcript pas encore prêt, traitement échoué (dit comme tel : attendre n’y changerait rien) ou fichiers illisibles ; résumé échoué ou pas fini | 409 | la raison, en français |
| La séance a changé pendant une lecture par morceaux | 409 | « La séance a changé depuis le début de la lecture (corrections, version, chapitres) : reprenez au début. » |
| Les résultats ont changé entre deux pages d'une recherche | 409 | « La recherche a changé depuis la page précédente : relancez-la. » |
| Paramètre invalide (type compris : « « nombre » doit être un nombre entier. » ; `apres` qui n'est pas un `next` ; `depuis` négatif) | 422 | la raison, en français |

Le connecteur coupé est vérifié **avant tout autre contrôle** (404, 409, 422, types des paramètres compris) : coupé, tout répond 403. Aucune réponse ne nomme un espace fermé, ne compte ses séances ni ne cite son texte ; `more` et `next` ne tiennent compte que des espaces accessibles.

### Masquage des noms
Dans un espace dont l'option **Transmettre les noms** est fermée, chaque nom connu de l'espace devient « Personne A », « Personne B »… : présents, voix nommées, personnes de l'espace (membres et invités, archivés compris), noms propres de son glossaire et leurs variantes. Une lettre par personne (ou par terme), **la même dans toutes les séances de l'espace** (choix de l'utilisateur, 2026-11-09 : la ré-identification en est plus facile, l'utilisateur l'accepte). L'ordre : celui de création des personnes et des termes de l'espace, archivés compris (jamais l'ordre alphabétique, qui dirait quelque chose des noms) ; une personne ou un terme ajouté prend la lettre suivante et ne change aucune des autres. Seuls les termes qui commencent par une majuscule sont masqués : un terme dont on change la majuscule entre ou sort de l'ordre, et décale les lettres qui le suivent. Seules les voix nommées librement dans une séance, inconnues de l'espace, prennent les lettres d'après, dans leur ordre d'apparition dans le transcript : celles-là ne valent que pour la séance. Un **personnage** joué (« Jeu et personnages », ADR 0091) est un rôle, pas une personne : il reste lisible, seul son interprète est masqué (« Le roi (joué par Personne A) » ; choix de l'utilisateur, 2026-11-26). Un personnage qui porte un nom connu de l'espace est masqué comme lui. Le masquage vaut **partout**, dans tout texte rendu : titre, nom de l'espace et du projet, présents, voix, chapitres, annotations, note, résumés, transcript, extraits de recherche. Il est fait au mieux (mots entiers, accents et casse ignorés) : un surnom, un diminutif ou une faute de transcription passe. Chaque réponse qui porte du texte d'une séance dit `names_shared` (vrai : rien n'est masqué).

### Provenance
Le transcript d'une séance porte la provenance de sa version affichée :
```json
{"engine_version": "1.13.2", "profile": "chaine-retenue", "models": {"transcribe": "…", "align": "…", "diarize": "…"}, "processed_at": "2026-10-12T19:31:10Z", "duration_s": 534.2, "corrections": 12}
```
Telle que la donne le moteur (`read_provenance`) : version, profil, modèles par étape, date de fin, durée totale des étapes ; `corrections` : le nombre de corrections de l'utilisateur appliquées. Un résumé porte la sienne (modèle de rédaction, date, version du transcript résumé, version du moteur).

### `GET /api/connecteur/espaces` — outil `lister_espaces`
Sans paramètre. Les espaces accessibles, leurs projets (ceux sans séance compris) et le nombre de séances de chacun, noms masqués comme partout ailleurs, à ceci près que seuls les noms connus de l'espace y sont masqués (une voix nommée librement ne l'est que dans les séances où elle parle) :
```json
{
  "spaces": [
    {
      "name": "Troupe",
      "names_shared": false,
      "archived": false,
      "sessions": 42,
      "projects": [{"name": "Spectacle de juin", "archived": false, "sessions": 30}]
    }
  ]
}
```
Dans leur ordre de création, les archivés après les autres (jamais l'ordre alphabétique). Les séances hors projet sont le reste de `sessions`. Elle est notée au journal par une entrée sans séance (choix de l'utilisateur, 2026-11-09).

### `GET /api/connecteur/seances` — outil `lister_seances`
Paramètres : `espace` (son nom tel que l'assistant le voit, masqué compris, dans la séance ou dans `lister_espaces` ; facultatif), `projet` (de même, facultatif), `depuis`, `jusqu_a` (dates `AAAA-MM-JJ`, facultatives, sur la date d'enregistrement), `limite` (1 à 100, 30 par défaut), `apres` (le `next` d'une réponse précédente).
```json
{
  "sessions": [
    {
      "id": "20261012-201500-a1b2",
      "title": "Répétition du 12 octobre",
      "recorded_at": "2026-10-12T18:15:00Z",
      "duration_s": 5412.0,
      "space": "Troupe",
      "project": "Spectacle de juin",
      "names_shared": false,
      "transcript_ready": true,
      "generations": [{"id": 41, "action": "Résumé Impro", "created_at": "2026-10-12T19:40:02Z"}]
    }
  ],
  "next": "2026-10-05T18:10:00Z|20261005-201000-c3d4"
}
```
Du plus récent au plus ancien, seulement les espaces accessibles ; `espace` qui désigne un espace fermé ou inconnu donne une liste vide, sans le distinguer. `next` : opaque, à passer en `apres` pour la suite (les séances d'avant la dernière rendue, par date puis id : une séance supprimée n'interrompt pas la lecture et aucune n'est rendue deux fois ; une séance dont la date est corrigée pendant la lecture peut changer de place) ; `null` s'il n'y a plus rien. `title` : `null` pour une séance sans titre ; `project` : `null` hors projet. `generations` : la version affichée de chaque résumé ; un résumé échoué, pas fini ou illisible répond 409 à sa lecture, avec la raison.

### `GET /api/connecteur/recherche` — outil `chercher`
Paramètres : `q` (1 à 200 caractères), `espace`, `projet`, `depuis`, `jusqu_a` (comme pour la liste), `limite` (1 à 30 séances, 10 par défaut), `apres` (le `next` d'une réponse précédente, avec les mêmes `q` et filtres). La recherche plein texte de Coulisses (§7.11), dans les seuls espaces accessibles, sur le texte **tel que l'assistant le verrait** : un nom masqué ne trouve rien dans cet espace, et les extraits sont masqués.
```json
{
  "query": "échauffement",
  "sessions": [
    {
      "id": "20261012-201500-a1b2",
      "title": "Répétition du 12 octobre",
      "recorded_at": "2026-10-12T18:15:00Z",
      "space": "Troupe",
      "names_shared": false,
      "hits": [
        {"kind": "turn", "ref": "57", "at_s": 312.4, "excerpt": "… on reprend l'«échauffement» avec Personne B …"}
      ],
      "more_hits": true
    }
  ],
  "next": "10.7c1e93a0",
  "problems": []
}
```
Les séances, de la plus pertinente à la moins pertinente ; `next` : opaque, à passer en `apres` pour les séances suivantes, `null` s'il n'y en a plus ; il fige le classement de la première page : si les résultats ont changé depuis (séance supprimée, corrigée, espace fermé), 409 « relancez-la », jamais une séance sautée ou rendue deux fois en silence. Dans une séance, 5 passages au plus ; `more_hits` : il y en a d'autres, à lire par `lire_transcript`. `kind` : `title`, `turn` (`ref` : l'indice de la réplique), `timed_note` (`ref` : l'id de l'annotation), `note` (la note d'après séance, `ref` vide), `generation` (`ref` : l'id du résumé). Les mots trouvés sont entre « et ». `problems` : les séances des espaces accessibles qui n'ont pas pu être lues pour la recherche (fichiers illisibles), dites, titres masqués comme le reste. `at_s` : le temps mesuré de la réplique ou de l'annotation (P2), `null` pour un titre, une note, un résumé ou une réplique sans temps mesuré.

### `GET /api/connecteur/seances/{id}` — outil `lire_seance`
```json
{
  "id": "20261012-201500-a1b2",
  "title": "Répétition du 12 octobre",
  "recorded_at": "2026-10-12T18:15:00Z",
  "duration_s": 5412.0,
  "space": "Troupe",
  "project": "Spectacle de juin",
  "names_shared": false,
  "attendees": ["Personne A", "Personne B", "Personne C"],
  "unnamed_attendees": 1,
  "speakers": [{"name": "Personne A", "seconds": 1820.5, "turns": 212}],
  "phases": [{"number": 1, "title": "Échauffement", "start_s": 0.0, "end_s": 610.2, "first_turn": 0, "last_turn": 48}],
  "timed_notes": [{"id": 3, "at_s": 1204.0, "text": "Revoir l'entrée de Personne C"}],
  "note": "…",
  "transcript": {"ready": true, "turns": 734, "words": 18245},
  "generations": [{"id": 41, "action": "Résumé Impro", "created_at": "2026-10-12T19:40:02Z"}],
  "provenance": {"engine_version": "1.13.2", "profile": "chaine-retenue", "models": {"…": "…"}, "processed_at": "…", "duration_s": 534.2, "corrections": 12}
}
```
`speakers` : les voix de la version affichée, nommées ou non (« Locuteur 3 », le mot de l'app ; « Locuteur inconnu » pour les répliques sans voix, qui portent `speaker: null` dans le transcript), avec leur nombre de répliques et leur temps de parole, somme des seules durées mesurées (P2). `phases` : vide si les chapitres ne sont pas faits. `timed_notes` : les annotations, `at_s` mesuré (P2) ; `note` : la note d'après séance, ou `null`. `transcript.turns` : les répliques du moteur et les répliques remises (ADR 0097) ; `transcript.words` et `speakers` ne comptent que les répliques du moteur. `provenance` : `null` si la séance n'est pas traitée.

### `GET /api/connecteur/seances/{id}/transcript` — outil `lire_transcript`
Le transcript corrigé (version affichée, corrections appliquées), par morceaux. Paramètres :
- `chapitre` (facultatif) : un numéro de chapitre (de 1) ; la lecture reste dans ce chapitre ;
- `depuis` (indice de réplique ; par défaut, le début de la séance ou du chapitre) et `nombre` (1 à 500, 200 par défaut) ; `depuis` seul part de n'importe quelle réplique, comme le `ref` d'un passage rendu par `chercher` ;
- `vue` : la `view` du morceau précédent, pour lire la suite ; donnée, elle garantit que la suite vient du même transcript ; sans elle, rien ne le garantit ;
- `voix` (facultatif) : une voix telle que l'assistant la voit (« Personne A », un nom transmis, un personnage ou qui le joue), accents et casse ignorés ; seules ses répliques sont lues, `total_turns` et `next` comptent dans celles-là. Une voix absente de la séance : 422.
```json
{
  "session_id": "20261012-201500-a1b2",
  "names_shared": false,
  "phase": null,
  "view": "r-20261012-a9f3.e12.p7",
  "turns": [
    {"index": 0, "speaker": "Personne A", "start_s": 1.2, "end_s": 6.8, "text": "Bon, on commence ?", "restored": false},
    {"index": null, "speaker": "Personne B", "start_s": 7.0, "end_s": 9.1, "text": "Attends, je reprends.", "restored": true}
  ],
  "total_turns": 734,
  "next": 200,
  "provenance": {"engine_version": "1.13.2", "profile": "chaine-retenue", "models": {"…": "…"}, "processed_at": "…", "duration_s": 534.2, "corrections": 12}
}
```
`next` : l'indice à passer en `depuis` (avec `vue`, et les mêmes `chapitre` et `voix`) pour la suite ; `null` s'il n'y a plus rien, dans la séance, le chapitre ou les répliques demandés. Un morceau s'arrête entre deux répliques et ne dépasse jamais `nombre` : un long chapitre se lit en plusieurs. `view` désigne ce qui est lu (version affichée, corrections, chapitres) : si `vue` est donnée et ne correspond plus, 409 (« reprenez au début »), jamais une réplique sautée ou lue deux fois en silence. `phase` : le chapitre lu (`number`, `title`), ou `null`. `start_s` et `end_s` sont mesurés ou `null` (P2). `speaker` : `null` pour une réplique sans voix. Chapitre inconnu : 422.

**Répliques remises** (ADR 0097) : une réplique que l'utilisateur a remise (« Remettre cette réplique ? ») est lue avec `restored: true` et `index: null` (elle n'a pas d'indice du moteur). Elle suit la réplique d'avant elle (celle d'indice `after` dans la vue), ou ouvre la séance si elle vient avant la première ; elle appartient au chapitre de cette réplique, se filtre par `voix` comme les autres et se masque de même. Pour `depuis` et `next`, elle porte l'indice de la réplique qu'elle suit (la première de la séance, si elle l'ouvre) : un morceau ne sépare jamais une réplique des répliques remises qui lui sont rattachées, quitte à dépasser `nombre` pour les garder ensemble. `total_turns` les compte. `chercher` la trouve comme une réplique (`kind: turn`), avec pour `ref` l'indice de la réplique qu'elle suit (0 si elle ouvre la séance) : lire depuis ce `ref` la rend.

### `GET /api/connecteur/seances/{id}/resumes/{resume}` — outil `lire_resume`
La version affichée d'un résumé (en Markdown, masqué si besoin), avec sa provenance.
```json
{
  "session_id": "20261012-201500-a1b2",
  "id": 41,
  "action": "Résumé Impro",
  "names_shared": false,
  "markdown": "## Ce qui a marché\n…",
  "provenance": {"model": "…", "created_at": "2026-10-12T19:40:02Z", "transcript_version": "…", "engine_version": "1.13.2"}
}
```
Un résumé dont la rédaction a échoué ou n'est pas finie : 409, avec la raison.

## 2. Réglages : `/api/reglages/connecteur`

Lus par la page de Coulisses, pas par le pont ; ils répondent que le connecteur soit ouvert ou coupé.

### `GET /api/reglages/connecteur`, `PUT /api/reglages/connecteur`
`PUT` prend `{"open": true}` ou `{"open": false}` ; les deux répondent :
```json
{
  "open": false,
  "launcher": "/Users/…/Coulisses/Connecteur/coulisses-mcp",
  "launcher_ready": true,
  "launcher_problem": null,
  "claude_code_command": "claude mcp add coulisses -- /Users/…/Coulisses/Connecteur/coulisses-mcp",
  "mcpb": "/Users/…/Coulisses/Connecteur/Coulisses.mcpb",
  "spaces": [{"id": 1, "name": "Troupe", "connector_access": true, "connector_names": false, "archived": false}]
}
```
Coupé par défaut (réglage `connector_open` de `app_setting`). `launcher` : le lanceur fixe (`coulisses-mcp`, ou `coulisses-mcp-dev` pour Coulisses (dév)), écrit par l'app du Dock ; `launcher_ready` : il existe et s'exécute ; sinon `launcher_problem` dit ce que voit le service (« Le lanceur n'a pas encore été écrit : ouvrez Coulisses depuis le Dock. », ou « Le lanceur n'est pas exécutable. Rouvrez Coulisses depuis le Dock. »), `null` quand il est prêt. Il ne contient jamais de chemin ni de nom brut : il se montre tel quel hors mode développeur (ADR 0051). `mcpb` : l'extension pour Claude Desktop, `null` tant qu'elle n'existe pas. `spaces` : les espaces et leurs deux options, pour un résumé dans l'onglet ; les archivés après les autres (`archived`) : un espace archivé resté accessible est lu comme les autres, ses séances existant toujours. Le nom du serveur est `coulisses` (`coulisses-dev` pour Coulisses (dév)).

### `POST /api/reglages/connecteur/extension/ouvrir`
Ouvre l'extension pour Claude Desktop (`mcpb`) par son application par défaut. Aucun paramètre : seulement le fichier que le service connaît. Comme tout POST, elle passe le contrôle d'`Origin` de l'ADR 0043.
| Cas | Code | `detail` |
|---|---|---|
| Ouverte | 204 | — |
| `mcpb` absent | 404 | « L'extension pour Claude Desktop n'est pas encore là. » |
| `open` échoue | 422 | « Claude Desktop n'a pas pu ouvrir l'extension : est-il installé ? » |

### `GET /api/reglages/connecteur/journal`
Paramètres : `limite` (1 à 200, 50 par défaut), `avant` (un `id` : les entrées plus anciennes).
```json
{
  "entries": [
    {"id": 812, "at": "2026-10-29T14:02:11Z", "tool": "lire_transcript", "session_id": "20261012-201500-a1b2", "session_title": "Répétition du 12 octobre", "session_recorded_at": "2026-10-12T18:15:00Z", "session_deleted": false, "names_shared": false}
  ],
  "next": 790
}
```
Du plus récent au plus ancien, jamais purgé. Une entrée par lecture : `tool` vaut `lister_espaces`, `chercher`, `lister_seances`, `lire_seance`, `lire_resume` ou `lire_transcript`. Une recherche ou une liste note une entrée par séance rendue, ou une seule entrée sans séance si elle n'en rend aucune ; `lister_espaces`, une entrée sans séance. `names_shared` : `null` pour une entrée sans séance (rien n'a été transmis). `session_title` : le titre actuel, vrai (c'est l'utilisateur qui lit) ; `null` pour une séance supprimée depuis ou sans titre (`session_deleted` le dit). `session_recorded_at` : sa date d'enregistrement, pour nommer une séance sans titre (« Séance du 29 octobre ») ; `null` pour une séance supprimée depuis. Le texte de la recherche n'est pas noté. Seules les réponses 200 sont notées : une lecture refusée (403, 404, 409, 422) n'a rien transmis.

## 3. Les deux options d'un espace

`Space` (`GET /api/espaces`, …) gagne `connector_access` et `connector_names` (faux par défaut). `PATCH /api/espaces/{id}` les accepte, comme les autres champs : `{"connector_access": true}`, `{"connector_names": true}`. Fermer l'accès vaut aussitôt pour la lecture suivante.

## 4. Le pont et l'app du Dock

- Chaque outil du pont se déclare en lecture seule, sur ce Mac seulement (annotations MCP `readOnlyHint: true`, `openWorldHint: false`).
- Le pont lit `GET /api/etat` pour savoir si le service répond. S'il ne répond pas, il ouvre l'app par son identifiant, en arrière-plan : `open -g -b <identifiant> --args --connecteur`. L'identifiant est celui que lui passe le lanceur fixe (`coulisses-mcp [--dev] --identifiant <identifiant de l'app qui l'a écrit>`) : l'app publiée (`io.github.tibserre.coulisses`) n'a pas celui de l'app installée depuis le dépôt. Sans l'option : `local.coulisses.app` (Coulisses (dév) : `local.coulisses.app.dev`). `--dev` donne le port 8766 et le nom `coulisses-dev`. L'app ouverte avec `--connecteur` n'ouvre aucune fenêtre (pas même celle des gestes demandés au lancement, ADR 0049). Le pont attend le service 60 s au plus, puis dit en français qu'il n'a pas pu l'ouvrir.
- Si, en cours de route, le service répond avec un autre `app_build` que celui du premier appel (une mise à jour par Sparkle), ou que l'app du pont a disparu, le pont répond à l'appel en cours par une erreur (« Coulisses vient d'être mis à jour ou relancé : redemandez. »), jamais par un silence, puis s'arrête (code de sortie 0) : le client le relance.
- Avant d'appeler le service, le pont refuse un argument manquant ou mal formé ; un id de séance qui n'est pas un id (`/`, `..`) répond comme une séance introuvable. Mais si le connecteur est coupé, c'est ce refus qu'il dit d'abord.
