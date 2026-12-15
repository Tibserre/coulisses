import { useCallback, useEffect, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { Popover } from "@astryxdesign/core/Popover";
import { Switch } from "@astryxdesign/core/Switch";
import { TextInput } from "@astryxdesign/core/TextInput";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  api,
  type ActionInfo,
  type GlossaryEntry,
  type KnownVoices,
  type Language,
  type Person,
  type Project,
  type Session,
  type Space,
  type SpaceAction,
  type SpaceTemplate,
  type TermsAdded,
  type TermsPreview,
  type TermToComplete,
} from "../api.ts";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Folder, Info, Plus, Search, TriangleAlert, Upload } from "lucide-react";
import { LanguageDownloadDialog, LanguagePick, useLanguages } from "../components/Languages.tsx";
import { labelOf, languageReady, languageWord } from "../languages.ts";
import { EditableTitle } from "../components/EditableTitle.tsx";
import { Face } from "../components/AttendeesSheet.tsx";
import { formatDuration, plural } from "../format.ts";
import { formatDay } from "../retention.ts";
import {
  connectorChanges,
  connectorChoice,
  nameMatches,
  sessionHref,
  sessionName,
  type ConnectorChoice,
  type SpacePart,
  unreadVoices,
} from "../library.ts";
import type { MoveSessions } from "../useMoveSessions.tsx";

/** A space (a troupe, a team, a client; ADR 0020): a dashboard of tiles, each the size of
 *  its weight (ADR 0105), and the detail pages its tiles open (people, glossary, projects).
 *  Nothing is deleted here: people and terms are archived, so past sessions keep them. */
export function SpacePage({
  id,
  part,
  projects,
  sessions,
  onMove,
  onChanged,
}: {
  id: number;
  part: SpacePart | null;
  projects: Project[];
  sessions: Session[] | null;
  onMove: MoveSessions;
  onChanged: () => Promise<void>;
}) {
  const [spaces, setSpaces] = useState<Space[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSpaces(await api.spaces());
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const space = spaces?.find((s) => s.id === id) ?? null;
  return (
    <main className="cl-spacepage" data-bento>
      {error && <Banner status="error" title="Action refusée" description={error} isDismissable onDismiss={() => setError(null)} />}
      {spaces && !space && <Banner status="error" title="Espace introuvable" />}
      {space && (
        <SpaceView
          key={space.id}
          space={space}
          part={part}
          projects={projects.filter((p) => p.space_id === space.id && !p.archived)}
          sessions={(sessions ?? []).filter((s) => s.space_id === space.id)}
          onMove={onMove}
          onChanged={async () => {
            await load();
            await onChanged();
          }}
          onError={setError}
        />
      )}
    </main>
  );
}

/** « Nouvel espace » : its name and its starting template (ADR 0020). */
export function NewSpaceForm({ onCreated, onCancel }: { onCreated: (space: Space) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [template, setTemplate] = useState<SpaceTemplate>("impro");
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    try {
      onCreated(await api.createSpace(name, template));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="cl-newspace">
      <TextInput
        label="Nom"
        placeholder="Une troupe, une équipe, un client"
        value={name}
        onChange={setName}
        onEnter={() => void create()}
      />
      <label className="cl-select">
        <span>Modèle de départ</span>
        <select value={template} onChange={(e) => setTemplate(e.target.value as SpaceTemplate)}>
          <option value="impro">Troupe d'impro : Résumé Impro proposé, jeu et personnages</option>
          <option value="reunion">Réunions de travail : compte rendu de réunion proposé</option>
          <option value="vide">Vide : aucun résumé proposé</option>
        </select>
      </label>
      {error && <Banner status="error" title="Refusé" description={error} />}
      <div className="cl-newspace__actions">
        <Button variant="ghost" label="Annuler" onClick={onCancel} />
        <Button variant="primary" label="Créer l'espace" onClick={() => void create()} isDisabled={!name.trim()} />
      </div>
    </div>
  );
}

type Attempt = (action: () => Promise<unknown>) => Promise<boolean>;

interface SpaceData {
  space: Space;
  people: Person[] | null;
  glossary: GlossaryEntry[] | null;
  projects: Project[];
  sessions: Session[];
  attempt: Attempt;
  onMove: MoveSessions;
  reload: () => Promise<void>;
  onChanged: () => Promise<void>;
  onError: (message: string | null) => void;
}

function SpaceView({
  space,
  part,
  projects,
  sessions,
  onMove,
  onChanged,
  onError,
}: {
  space: Space;
  part: SpacePart | null;
  projects: Project[];
  sessions: Session[];
  onMove: MoveSessions;
  onChanged: () => Promise<void>;
  onError: (message: string | null) => void;
}) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [glossary, setGlossary] = useState<GlossaryEntry[] | null>(null);

  const reload = useCallback(async () => {
    const [p, g] = await Promise.all([api.people(space.id), api.glossary(space.id)]);
    setPeople(p);
    setGlossary(g);
  }, [space.id]);
  useEffect(() => {
    void reload().catch((e: Error) => onError(e.message));
  }, [reload, onError]);

  /** Done, then everything read again; refused, said at the top of the page. */
  const attempt: Attempt = async (action) => {
    try {
      await action();
      await reload();
      await onChanged();
      onError(null);
      return true;
    } catch (e) {
      onError((e as Error).message);
      return false;
    }
  };

  const data: SpaceData = { space, people, glossary, projects, sessions, attempt, onMove, reload, onChanged, onError };
  if (part === "personnes") return <PeoplePage {...data} />;
  if (part === "glossaire") return <GlossaryPage {...data} />;
  if (part === "projets") return <ProjectsPage {...data} />;
  return <Dashboard {...data} />;
}

const spaceHref = (space: Space, part?: SpacePart) => `#/espaces/${space.id}${part ? `/${part}` : ""}`;

/** The top of a detail page: back to the space, the page's name, what it counts. */
function DetailHead({ space, title, aside }: { space: Space; title: string; aside: ReactNode }) {
  return (
    <header className="cl-bento__top">
      <div>
        <a className="cl-bento__back" href={spaceHref(space)}>
          <ChevronLeft size={15} strokeWidth={2} aria-hidden />
          {space.name}
        </a>
        <h1 className="cl-bento__title">{title}</h1>
      </div>
      {aside}
    </header>
  );
}

/** A place on the 12 columns (« row / column / span rows / span columns »), and what the
 *  narrower page keeps of it (CSS, container queries): its height in rows, and whether it
 *  takes the whole width once the tiles go on two columns, then one. */
function place(area: string, wide?: boolean) {
  const [, , rows, cols] = area.split("/").map((p) => Number(p.replace("span", "").trim()));
  return {
    style: { gridArea: area, "--rows": rows } as CSSProperties,
    "data-wide": (wide ?? cols >= 8) || undefined,
  };
}

/** One tile of the grid: its name (with the round arrow when it opens a page, a click
 *  anywhere else on it too), its count up right, what it holds. `line`: one row. */
function Tile({
  label,
  count,
  href,
  area,
  info,
  beta = false,
  line = false,
  warm = false,
  className,
  children,
}: {
  label: string;
  count?: number | null;
  href?: string;
  /** Its place on the 12 columns: « row / column / span rows / span columns ». */
  area: string;
  info?: string;
  beta?: boolean;
  line?: boolean;
  warm?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const open = href
    ? (e: MouseEvent) => {
        if (!(e.target as Element).closest("button, a, input, label, select, textarea, [role=dialog]"))
          window.location.hash = href;
      }
    : undefined;
  return (
    <section
      className={`cl-tile ${className ?? ""}`}
      {...place(area)}
      aria-label={label}
      data-line={line || undefined}
      data-warm={warm || undefined}
      data-opens={href ? true : undefined}
      onClick={open}
    >
      <div className="cl-tile__head">
        <span className="cl-tile__label">
          {label}
          {beta && <Badge label="Bêta" />}
          {info && (
            <Tooltip content={info}>
              <span className="cl-tile__info" tabIndex={0} role="img" aria-label={info}>
                <Info size={14} strokeWidth={1.75} aria-hidden />
              </span>
            </Tooltip>
          )}
          {href && (
            <a className="cl-tile__go" href={href} aria-label={`Ouvrir la page ${label}`}>
              <ChevronRight size={14} strokeWidth={2.25} aria-hidden />
            </a>
          )}
        </span>
        {line ? <span className="cl-tile__end">{children}</span> : count != null && <span className="cl-tile__count">{count}</span>}
      </div>
      {!line && children}
    </section>
  );
}

/* ---------- The dashboard ---------- */

function Dashboard(d: SpaceData) {
  const { space, people, glossary, projects, sessions, attempt } = d;
  const present = (people ?? []).filter((p) => !p.archived);
  const terms = (glossary ?? []).filter((e) => !e.archived);
  // Whose voice is known (ADR 0103), only while voices are recognised here.
  const [known, setKnown] = useState<KnownVoices | null>(null);
  // Kept by the tile: the banner is cleared by the next success, whatever it was (P8).
  const [knownError, setKnownError] = useState<string | null>(null);
  useEffect(() => {
    setKnownError(null);
    if (!space.voice_recognition) return setKnown(null);
    let left = false;
    api.knownVoices(space.id).then(
      (k) => !left && setKnown(k),
      (e: Error) => {
        if (left) return;
        setKnown(null);
        setKnownError(`Les voix connues n'ont pas pu être lues : ${e.message}`);
      },
    );
    return () => {
      left = true;
    };
  }, [space.id, space.voice_recognition, people]);
  const voicesTrouble = knownError ?? (known && unreadVoices(known.problems));
  const knownPeople = present.filter((p) => known?.people.includes(p.id));
  return (
    <>
      <header className="cl-bento__top">
        <div>
          <span className="cl-bento__eye">Espace</span>
          <EditableTitle
            title={space.name}
            onSave={async (name) => {
              await api.updateSpace(space.id, { name });
              await d.onChanged();
            }}
          />
        </div>
        <MoreMenu
          label="Autres actions sur l'espace"
          size="sm"
          alignment="end"
          items={[
            {
              label: space.archived ? "Désarchiver l'espace" : "Archiver l'espace",
              onClick: () => void attempt(() => api.updateSpace(space.id, { archived: !space.archived })),
            },
          ]}
        />
      </header>
      <div className="cl-bento" data-fixed>
        <Tile label="Personnes" count={people && present.length} href={spaceHref(space, "personnes")} area="1 / 1 / span 4 / span 5">
          <PeopleFaces space={space} people={present} attempt={attempt} max={11} />
        </Tile>
        <Tile
          label="Voix reconnues"
          beta
          line
          area="5 / 1 / span 1 / span 5"
          info="Activé, Coulisses reconnaît les voix déjà nommées et propose leur nom (« C'est Marie ? ») : c'est toujours vous qui confirmez. Désactivé, les voix ne sont jamais comparées d'une séance à l'autre."
        >
          {knownPeople.length > 0 && (
            <Tooltip content={`Voix connues : ${knownPeople.map((p) => p.name).join(", ")}`}>
              <span
                className="cl-faces"
                tabIndex={0}
                role="img"
                aria-label={`Voix connues : ${knownPeople.map((p) => p.name).join(", ")}`}
              >
                {knownPeople.slice(0, knownPeople.length > 5 ? 4 : 5).map((p) => (
                  <Face key={p.id} person={p} size="md" />
                ))}
                {knownPeople.length > 5 && (
                  <span className="cl-face" data-size="md" data-over aria-hidden>
                    +{knownPeople.length - 4}
                  </span>
                )}
              </span>
            </Tooltip>
          )}
          {voicesTrouble && (
            <Tooltip content={voicesTrouble}>
              <span className="cl-tile__info" tabIndex={0} role="img" aria-label={voicesTrouble}>
                <TriangleAlert size={15} strokeWidth={1.75} aria-hidden />
              </span>
            </Tooltip>
          )}
          <Switch
            label="Voix reconnues"
            isLabelHidden
            value={space.voice_recognition}
            onChange={(on) => void attempt(() => api.updateSpace(space.id, { voice_recognition: on }))}
          />
        </Tile>
        <Tile
          label="Jeu et personnages"
          line
          area="6 / 1 / span 1 / span 5"
          info="Pour les répétitions : pendant l'enregistrement, on dit quand on joue et quand on discute, et les chapitres le reprennent. En nommant les voix, un nom peut être un personnage."
        >
          <Switch
            label="Jeu et personnages"
            isLabelHidden
            value={space.theatre}
            onChange={(on) => void attempt(() => api.updateSpace(space.id, { theatre: on }))}
          />
        </Tile>
        <Tile label="Glossaire" count={glossary && terms.length} href={spaceHref(space, "glossaire")} area="1 / 6 / span 3 / span 4">
          <ul className="cl-chips" aria-label="Termes">
            {terms.slice(0, 5).map((e) => (
              <li key={e.id} className="cl-chip">
                {e.term}
              </li>
            ))}
            {terms.length > 5 && (
              <li>
                <a className="cl-chip" data-more href={spaceHref(space, "glossaire")}>
                  +{terms.length - 5}
                </a>
              </li>
            )}
          </ul>
          <div className="cl-tile__foot">
            <TermsField space={space} reload={d.reload} onError={d.onError} />
          </div>
        </Tile>
        <Tile label="Projets" count={projects.length} href={spaceHref(space, "projets")} area="4 / 6 / span 3 / span 4">
          <ul className="cl-prjlist">
            {projects.map((p) => (
              <li key={p.id}>
                <Folder size={16} strokeWidth={1.75} aria-hidden />
                {p.name}
                <i>{sessions.filter((s) => s.project_id === p.id).length}</i>
              </li>
            ))}
            <li>
              <span className="cl-prjlist__gap" aria-hidden />
              Sans projet
              <i>{sessions.filter((s) => s.project_id === null).length}</i>
            </li>
            <li>
              <AddRow label="Nouveau projet" placeholder="Nom du projet" onAdd={(name) => attempt(() => api.createProject(space.id, name))} />
            </li>
          </ul>
        </Tile>
        <OfferedSummary space={space} onError={d.onError} />
        <SpaceLanguage space={space} attempt={attempt} onError={d.onError} />
        <ConnectorTile space={space} attempt={attempt} />
      </div>
    </>
  );
}

/** The summary offered first in the « Résumé » tab of this space's sessions: its name, in
 *  large. Summaries are made on demand only (ADR 0025): nothing runs on its own. */
function OfferedSummary({ space, onError }: { space: Space; onError: (m: string | null) => void }) {
  const [actions, setActions] = useState<ActionInfo[]>([]);
  const [chosen, setChosen] = useState<SpaceAction[]>([]);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    Promise.all([api.actions(), api.spaceActions(space.id)]).then(
      ([all, mine]) => {
        setActions(all);
        setChosen(mine);
      },
      (e: Error) => onError(e.message),
    );
  }, [space.id, onError]);
  const offered = chosen.find((c) => c.auto_run)?.action_ref ?? null;
  const offer = async (ref: string | null) => {
    setOpen(false);
    try {
      setChosen(await api.setOfferedAction(space.id, ref));
      onError(null);
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const choices: [string | null, string][] = [...actions.map((a): [string, string] => [a.ref, a.name]), [null, "Aucun en particulier"]];
  return (
    <Tile
      label="Résumé proposé"
      warm
      area="1 / 10 / span 2 / span 3"
      info="Celui qui est proposé d'abord dans l'onglet Résumé des séances de cet espace. Aucun résumé ne se fait tout seul : vous le lancez."
    >
      <div className="cl-tile__foot cl-offered">
        <span className="cl-offered__name">{actions.find((a) => a.ref === offered)?.name ?? "Aucun"}</span>
        <Popover
          isOpen={open}
          onOpenChange={setOpen}
          label="Résumé proposé"
          placement="below"
          alignment="end"
          width={260}
          padding={1}
          content={
            <ul className="cl-spacepick" aria-label="Résumé proposé">
              {choices.map(([ref, name]) => (
                <li key={ref ?? ""}>
                  <button
                    type="button"
                    className="cl-spacepick__item"
                    aria-current={ref === offered || undefined}
                    onClick={() => void offer(ref)}
                  >
                    {name}
                    {ref === offered && <Check size={14} strokeWidth={2.25} aria-hidden />}
                  </button>
                </li>
              ))}
            </ul>
          }
        >
          <button type="button" className="cl-offered__pick" aria-label="Changer le résumé proposé">
            <ChevronDown size={16} strokeWidth={2} aria-hidden />
          </button>
        </Popover>
      </div>
    </Tile>
  );
}

/** The language its new sessions take (ADR 0072): changing it touches none of the
 *  sessions there already. One not on this Mac is offered to download, never fetched alone. */
function SpaceLanguage({ space, attempt, onError }: { space: Space; attempt: Attempt; onError: (message: string | null) => void }) {
  const { languages, reload } = useLanguages(onError);
  const [toDownload, setToDownload] = useState<Language | null>(null);
  const label = languages ? labelOf(languages, space.language) : null;
  return (
    <Tile
      label="Langue par défaut"
      line
      area="3 / 10 / span 1 / span 3"
      info="Les nouvelles séances de cet espace sont transcrites dans cette langue. La changer ne touche pas les séances déjà là."
    >
      {languages && (
        <LanguagePick
          languages={languages}
          value={space.language}
          title="Langue par défaut"
          onPick={(l) =>
            // Not here: chosen once its download is started; closed before, nothing changes.
            languageReady(l) ? void attempt(() => api.updateSpace(space.id, { language: l.language })) : setToDownload(l)
          }
        >
          <button type="button" className="cl-tile__value" data-warning={label === null || undefined}>
            {label ?? "Plus prise en charge"}
            <ChevronDown size={15} strokeWidth={2} aria-hidden />
          </button>
        </LanguagePick>
      )}
      <LanguageDownloadDialog
        language={toDownload}
        after={
          toDownload
            ? `L'espace passe en ${languageWord(toDownload.label)} dès le téléchargement lancé. Une séance traitée avant la fin du téléchargement l'attend, sans bloquer les autres.`
            : undefined
        }
        onClose={() => setToDownload(null)}
        onStarted={(started) => {
          void reload();
          const chosen = toDownload;
          if (chosen && started > 0) void attempt(() => api.updateSpace(space.id, { language: chosen.language }));
        }}
      />
    </Tile>
  );
}

const CONNECTOR: [ConnectorChoice, string, string][] = [
  ["closed", "Espace fermé", "Cet espace n'apparaît dans aucune réponse d'un assistant, pas même dans la recherche."],
  [
    "anonymous",
    "Ouvert, sans les noms",
    "Chaque nom connu de l'espace devient « Personne A », « Personne B »…, la même lettre pour la même personne. C'est fait au mieux : un surnom ou un nom mal transcrit passe.",
  ],
  ["named", "Ouvert, avec les noms", "Un assistant lit les séances de l'espace avec leurs noms."],
];

/** What an assistant plugged into Coulisses may read of this space (ADR 0065). */
function ConnectorTile({ space, attempt }: { space: Space; attempt: Attempt }) {
  const chosen = connectorChoice(space);
  return (
    <Tile label="Options du connecteur" area="4 / 10 / span 3 / span 3">
      <div className="cl-opts" role="radiogroup" aria-label="Options du connecteur">
        {CONNECTOR.map(([choice, label, tip]) => (
          <Tooltip key={choice} content={tip} placement="start">
            <label className="cl-opt" data-on={choice === chosen || undefined}>
              <input
                type="radio"
                aria-describedby={`connecteur-${space.id}-${choice}`}
                name={`connecteur-${space.id}`}
                checked={choice === chosen}
                onChange={() => void attempt(() => api.updateSpace(space.id, connectorChanges(choice)))}
              />
              {label}
              <span className="cl-hidden" id={`connecteur-${space.id}-${choice}`}>
                {tip}
              </span>
              {choice === chosen && <Check size={16} strokeWidth={2.25} aria-hidden />}
            </label>
          </Tooltip>
        ))}
      </div>
    </Tile>
  );
}

/* ---------- People ---------- */

/** Faces aligned under their tile's name: « Ajouter » first, `max` at most, then « +k ». */
function PeopleFaces({
  space,
  people,
  attempt,
  max,
  onAdd,
  showRole = false,
  emptyAdd = true,
}: {
  space: Space;
  people: Person[];
  attempt: Attempt;
  max?: number;
  onAdd?: () => void;
  showRole?: boolean;
  emptyAdd?: boolean;
}) {
  const shown = max != null && people.length > max ? people.slice(0, max - 1) : people;
  const rest = people.length - shown.length;
  return (
    <ul className="cl-persons" data-roles={showRole || undefined}>
      {emptyAdd && (
        <li className="cl-person">
          {onAdd ? (
            <button type="button" className="cl-person__face" onClick={onAdd}>
              <span className="cl-face" data-empty aria-hidden>
                <Plus size={18} strokeWidth={1.75} />
              </span>
              <span className="cl-person__name">Ajouter</span>
            </button>
          ) : (
            <a className="cl-person__face" href={`${spaceHref(space, "personnes")}?ajouter`}>
              <span className="cl-face" data-empty aria-hidden>
                <Plus size={18} strokeWidth={1.75} />
              </span>
              <span className="cl-person__name">Ajouter</span>
            </a>
          )}
        </li>
      )}
      {shown.map((p) => (
        <PersonFace key={p.id} space={space} person={p} attempt={attempt} showRole={showRole} />
      ))}
      {rest > 0 && (
        <li className="cl-person">
          <a className="cl-person__face" href={spaceHref(space, "personnes")} aria-label={`Voir les ${people.length} personnes`}>
            <span className="cl-face" data-over aria-hidden>
              +{rest}
            </span>
            <span className="cl-person__name">Voir tout</span>
          </a>
        </li>
      )}
    </ul>
  );
}

/** A face: a click opens its card (name and role changed there, member or guest, archived);
 *  a guest's « + » makes them a member. */
function PersonFace({ space, person, attempt, showRole }: { space: Space; person: Person; attempt: Attempt; showRole: boolean }) {
  const [open, setOpen] = useState(false);
  const guest = person.kind === "guest";
  return (
    <li className="cl-person" data-archived={person.archived || undefined}>
      <Popover
        isOpen={open}
        onOpenChange={setOpen}
        label={person.name}
        placement="below"
        alignment="start"
        width={300}
        padding={3}
        content={<PersonCard person={person} attempt={attempt} onDone={() => setOpen(false)} />}
      >
        <button type="button" className="cl-person__face" aria-label={`${person.name}${guest ? ", invité" : ""}`}>
          <Face person={person} size="lg" />
          <span className="cl-person__name">{person.name}</span>
          {showRole && <small className="cl-person__role">{person.role || " "}</small>}
        </button>
      </Popover>
      {guest && !person.archived && (
        <Tooltip content="Passer membre">
          <button
            type="button"
            className="cl-person__member"
            aria-label={`Passer ${person.name} membre de ${space.name}`}
            onClick={() => void attempt(() => api.updatePerson(person.id, { kind: "member" }))}
          >
            <Plus size={11} strokeWidth={2.25} aria-hidden />
          </button>
        </Tooltip>
      )}
    </li>
  );
}

function PersonCard({ person, attempt, onDone }: { person: Person; attempt: Attempt; onDone: () => void }) {
  const guest = person.kind === "guest";
  return (
    <div className="cl-personcard">
      <InlineField
        className="cl-personcard__name"
        label={`Nom de ${person.name}`}
        value={person.name}
        required
        onSave={(name) => attempt(() => api.updatePerson(person.id, { name }))}
      />
      <InlineField
        label={`Rôle de ${person.name}`}
        value={person.role ?? ""}
        placeholder="Ajouter un rôle"
        onSave={(role) => attempt(() => api.updatePerson(person.id, { role }))}
      />
      <div className="cl-personcard__actions">
        <Button
          size="sm"
          label={guest ? "Passer membre" : "Passer invité"}
          clickAction={async () => {
            await attempt(() => api.updatePerson(person.id, { kind: guest ? "member" : "guest" }));
          }}
        />
        <Button
          size="sm"
          variant="ghost"
          label={person.archived ? "Désarchiver" : "Archiver"}
          clickAction={async () => {
            if (await attempt(() => api.updatePerson(person.id, { archived: !person.archived }))) onDone();
          }}
        />
      </div>
    </div>
  );
}

function PeoplePage(d: SpaceData) {
  const { space, people, attempt } = d;
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    if (window.location.hash.endsWith("?ajouter")) field.current?.focus();
  }, []);
  const found = (people ?? []).filter((p) => nameMatches(p.name, query));
  const members = found.filter((p) => !p.archived && p.kind === "member");
  const guests = found.filter((p) => !p.archived && p.kind === "guest");
  const archived = found.filter((p) => p.archived);
  const typed = query.replace(/\s+/g, " ").trim();
  const add = async () => {
    if (!typed || adding) return;
    setAdding(true);
    if (await attempt(() => api.addPerson(space.id, { name: typed, kind: "member", role: null }))) setQuery("");
    setAdding(false);
  };
  return (
    <>
      <DetailHead
        space={space}
        title="Personnes"
        aside={
          <label className="cl-bento__search">
            <Search size={16} strokeWidth={1.75} aria-hidden />
            <input
              ref={field}
              value={query}
              placeholder="Chercher ou ajouter un nom"
              aria-label="Chercher ou ajouter un nom"
              readOnly={adding}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void add();
                else if (e.key === "Escape") setQuery("");
              }}
            />
          </label>
        }
      />
      <div className="cl-bento">
        <Tile label="Membres" count={people && members.length} area="1 / 1 / span 4 / span 8">
          <PeopleFaces
            space={space}
            people={members}
            attempt={attempt}
            showRole
            onAdd={typed ? () => void add() : () => field.current?.focus()}
          />
        </Tile>
        <Tile label="Invités" count={people && guests.length} area="1 / 9 / span 2 / span 4">
          <PeopleFaces space={space} people={guests} attempt={attempt} showRole emptyAdd={false} />
        </Tile>
        <Tile label="Archivés" count={people && archived.length} area="3 / 9 / span 2 / span 4">
          <PeopleFaces space={space} people={archived} attempt={attempt} showRole emptyAdd={false} />
        </Tile>
      </div>
    </>
  );
}

/* ---------- Glossary ---------- */

/** Terms typed in a row, separated by commas: what they would add shows as they are typed
 *  (the ones already there checked and greyed), Enter adds them, « Annuler » takes them back. */
function TermsField({
  space,
  reload,
  onError,
  preview = false,
}: {
  space: Space;
  reload: () => Promise<void>;
  onError: (message: string | null) => void;
  preview?: boolean;
}) {
  const [text, setText] = useState("");
  const [seen, setSeen] = useState<TermsPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<TermsAdded | null>(null);
  useEffect(() => {
    if (!preview || !text.trim()) {
      setSeen(null);
      return;
    }
    let live = true;
    const wait = window.setTimeout(() => {
      api.previewTerms(space.id, text).then(
        (p) => live && setSeen(p),
        (e: Error) => live && onError(e.message),
      );
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(wait);
    };
  }, [preview, text, space.id, onError]);
  const add = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      setAdded(await api.addTerms(space.id, text));
      setText("");
      await reload();
      onError(null);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cl-terms">
      <label className="cl-terms__field" data-large={preview || undefined}>
        <Plus size={preview ? 17 : 15} strokeWidth={1.75} aria-hidden />
        <input
          value={text}
          readOnly={busy}
          placeholder={preview ? "Ajouter des termes, séparés par des virgules" : "Ajouter des termes"}
          aria-label="Ajouter des termes, séparés par des virgules"
          spellCheck
          lang="fr"
          onChange={(e) => {
            setText(e.target.value);
            setAdded(null);
          }}
          onPaste={(e) => {
            // A one-line field drops a pasted list's line breaks: each line becomes a term.
            const pasted = e.clipboardData.getData("text");
            if (!/[\r\n]/.test(pasted)) return;
            e.preventDefault();
            const el = e.currentTarget;
            const lines = pasted.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(", ");
            setText(el.value.slice(0, el.selectionStart ?? el.value.length) + lines + el.value.slice(el.selectionEnd ?? el.value.length));
            setAdded(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") void add();
            else if (e.key === "Escape") setText("");
          }}
        />
      </label>
      {seen && (seen.to_add.length > 0 || seen.already.length > 0) && (
        <ul className="cl-chips" aria-label="À ajouter">
          {seen.to_add.map((l) => (
            <li key={`+${l.term}`} className="cl-chip">
              {l.term}
            </li>
          ))}
          {seen.already.map((l) => (
            <li key={`=${l.term}`} className="cl-chip" data-already>
              <Check size={12} strokeWidth={2.5} aria-hidden />
              {l.term}
              <span className="cl-hidden">, déjà dans le glossaire</span>
            </li>
          ))}
        </ul>
      )}
      {added && <AddedLine space={space} added={added} reload={reload} onError={onError} onGone={() => setAdded(null)} />}
    </div>
  );
}

/** Terms already there, each with the wrong spellings the list brings it. */
function ToComplete({ terms }: { terms: TermToComplete[] }) {
  return terms.map((t) => (
    <li key={t.id} className="cl-complete">
      <b>{t.term}</b>
      <span className="cl-hidden">, déjà là, gagne </span>
      {t.variants.map((v) => (
        <s key={v} className="cl-chip" data-wrong>
          {v}
        </s>
      ))}
    </li>
  ));
}

/** « 3 termes ajoutés, 1 complété » and « Annuler », which takes them all back at once. */
function AddedLine({
  space,
  added,
  reload,
  onError,
  onGone,
}: {
  space: Space;
  added: TermsAdded;
  reload: () => Promise<void>;
  onError: (message: string | null) => void;
  onGone: () => void;
}) {
  const n = added.entries.length;
  const completed = added.completed.length;
  const said = [
    n > 0 && plural(n, "terme ajouté", "termes ajoutés"),
    completed > 0 && (n ? plural(completed, "complété", "complétés") : plural(completed, "terme complété", "termes complétés")),
    n + completed === 0 && "Rien de nouveau",
    added.already.length > 0 && plural(added.already.length, "déjà là", "déjà là"),
  ];
  return (
    <div className="cl-terms__added" role="status">
      <span>{said.filter(Boolean).join(", ")}</span>
      {n + completed > 0 && (
        <Button
          size="sm"
          variant="ghost"
          label="Annuler"
          clickAction={async () => {
            try {
              await api.undoTerms(space.id, added);
              await reload();
              onGone();
              onError(null);
            } catch (e) {
              onError((e as Error).message);
            }
          }}
        />
      )}
    </div>
  );
}

function GlossaryPage(d: SpaceData) {
  const { space, glossary, attempt } = d;
  const [showArchived, setShowArchived] = useState(false);
  const terms = (glossary ?? []).filter((e) => !e.archived);
  const archived = (glossary ?? []).filter((e) => e.archived);
  return (
    <>
      <DetailHead space={space} title="Glossaire" aside={<span className="cl-bento__count">{glossary ? terms.length : ""}</span>} />
      <div className="cl-bento">
        <div className="cl-bento__column" {...place("1 / 1 / span 6 / span 8", true)}>
          <TermsField space={space} reload={d.reload} onError={d.onError} preview />
          <ul className="cl-termcards" aria-label="Termes">
            {terms.map((e) => (
              <TermCard key={e.id} entry={e} attempt={attempt} />
            ))}
            {showArchived && archived.map((e) => <TermCard key={e.id} entry={e} attempt={attempt} />)}
          </ul>
          {archived.length > 0 && (
            <div>
              <Button
                size="sm"
                variant="ghost"
                label={showArchived ? "Masquer les archivés" : `Voir ${plural(archived.length, "archivé", "archivés")}`}
                onClick={() => setShowArchived(!showArchived)}
              />
            </div>
          )}
        </div>
        <ImportTile space={space} reload={d.reload} onError={d.onError} />
      </div>
    </>
  );
}

function splitVariants(text: string): string[] {
  return text
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

/** A term and its known wrong spellings, struck through under it; a click changes them. */
function TermCard({ entry, attempt }: { entry: GlossaryEntry; attempt: Attempt }) {
  const [open, setOpen] = useState(false);
  return (
    <li data-archived={entry.archived || undefined}>
      <Popover
        isOpen={open}
        onOpenChange={setOpen}
        label={entry.term}
        placement="below"
        alignment="start"
        width={320}
        padding={3}
        content={
          <div className="cl-personcard">
            <InlineField
              className="cl-personcard__name"
              label={`Terme ${entry.term}`}
              value={entry.term}
              required
              onSave={(term) => attempt(() => api.updateEntry(entry.id, { term }))}
            />
            <InlineField
              label={`Graphies fautives de ${entry.term}`}
              value={entry.variants.join(", ")}
              placeholder="Ajouter des graphies fautives"
              onSave={(variants) => attempt(() => api.updateEntry(entry.id, { variants: splitVariants(variants) }))}
            />
            <div className="cl-personcard__actions">
              <Button
                size="sm"
                variant="ghost"
                label={entry.archived ? "Désarchiver" : "Archiver"}
                clickAction={async () => {
                  if (await attempt(() => api.updateEntry(entry.id, { archived: !entry.archived }))) setOpen(false);
                }}
              />
            </div>
          </div>
        }
      >
        <button type="button" className="cl-termcard">
          <b>{entry.term}</b>
          {entry.variants.length > 0 && (
            <span className="cl-chips">
              {entry.variants.map((v) => (
                <s key={v} className="cl-chip" data-wrong>
                  {v}
                </s>
              ))}
            </span>
          )}
        </button>
      </Popover>
    </li>
  );
}

function importLabel({ to_add, to_complete }: TermsPreview): string {
  if (to_add.length && to_complete.length) return "Ajouter et compléter";
  const [verb, n] = to_complete.length ? ["Compléter", to_complete.length] : ["Ajouter", to_add.length];
  return n === 1 ? `${verb} le terme` : `${verb} les ${n} termes`;
}

/** « Importer une liste »: an Excel (.xlsx, its first sheet) or CSV file dropped or chosen, what it would add shown before adding
 *  (the lines it cannot read with their number, what is missing and what they hold). */
function ImportTile({ space, reload, onError }: { space: Space; reload: () => Promise<void>; onError: (m: string | null) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [seen, setSeen] = useState<TermsPreview | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<TermsAdded | null>(null);
  const read = async (f: File) => {
    setAdded(null);
    try {
      setSeen(await api.previewImport(space.id, f));
      setFile(f);
      onError(null);
    } catch (e) {
      onError((e as Error).message);
    }
  };
  const close = () => {
    setFile(null);
    setSeen(null);
  };
  return (
    <Tile label="Importer une liste" area="1 / 9 / span 3 / span 4">
      <div
        className="cl-drop"
        data-over={over || undefined}
        onDragOver={(e: DragEvent) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e: DragEvent) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files[0];
          if (f) void read(f);
        }}
      >
        <Upload size={22} strokeWidth={1.75} aria-hidden />
        <span>
          Déposer un fichier Excel ou CSV
          <br />
          ou{" "}
          <button type="button" className="cl-drop__pick" onClick={() => picker.current?.click()}>
            en choisir un
          </button>
        </span>
        <input
          ref={picker}
          type="file"
          accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void read(f);
          }}
        />
      </div>
      <p className="cl-drop__model">
        Modèle :{" "}
        <a href="/api/glossaire/modele.xlsx" download>
          Excel
        </a>
        {" · "}
        <a href="/api/glossaire/modele.csv" download>
          CSV
        </a>
      </p>
      {added && <AddedLine space={space} added={added} reload={reload} onError={onError} onGone={() => setAdded(null)} />}
      <Dialog isOpen={seen !== null} onOpenChange={(o) => !o && close()} width={560}>
        <DialogHeader title={file?.name ?? "Importer une liste"} onOpenChange={() => close()} />
        {seen && (
          <div className="cl-dialog-body cl-import">
            <p className="cl-import__sum">
              {seen.to_add.length > 0 || seen.to_complete.length === 0
                ? plural(seen.to_add.length, "terme à ajouter", "termes à ajouter")
                : plural(seen.to_complete.length, "terme à compléter", "termes à compléter")}
              {seen.to_add.length > 0 && seen.to_complete.length > 0 && `, ${seen.to_complete.length} à compléter`}
              {seen.already.length > 0 && `, ${plural(seen.already.length, "déjà là", "déjà là")}`}
              {seen.unreadable.length > 0 && `, ${plural(seen.unreadable.length, "ligne illisible", "lignes illisibles")}`}
            </p>
            {seen.to_add.length > 0 && (
              <ul className="cl-chips">
                {seen.to_add.map((l) => (
                  <li key={`${l.line}-${l.term}`} className="cl-chip">
                    {l.term}
                  </li>
                ))}
              </ul>
            )}
            {seen.to_complete.length > 0 && (
              <ul className="cl-import__complete" aria-label="À compléter">
                <ToComplete terms={seen.to_complete} />
              </ul>
            )}
            {seen.unreadable.length > 0 && (
              <table className="cl-import__bad">
                <thead>
                  <tr>
                    <th scope="col">Ligne</th>
                    <th scope="col">Ce qui manque</th>
                    <th scope="col">Contenu</th>
                  </tr>
                </thead>
                <tbody>
                  {seen.unreadable.map((u) => (
                    <tr key={u.line}>
                      <td>{u.line}</td>
                      <td>{u.missing}</td>
                      <td>{u.content}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="cl-newspace__actions">
              <Button variant="ghost" label="Annuler" onClick={close} />
              <Button
                variant="primary"
                label={importLabel(seen)}
                isDisabled={seen.to_add.length + seen.to_complete.length === 0 || busy}
                clickAction={async () => {
                  if (!file) return;
                  setBusy(true);
                  try {
                    setAdded(await api.importTerms(space.id, file));
                    close();
                    await reload();
                    onError(null);
                  } catch (e) {
                    onError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </div>
          </div>
        )}
      </Dialog>
    </Tile>
  );
}

/* ---------- Projects ---------- */

const DRAG_TYPE = "application/x-coulisses-seances";

/** One project per tile on the left, its sessions on the right: checked, then « Déplacer
 *  vers… », or dragged onto a project. */
function ProjectsPage(d: SpaceData) {
  const { space, projects, sessions, attempt, onMove } = d;
  const [shown, setShown] = useState<number | null>(projects[0]?.id ?? null);
  const [checked, setChecked] = useState<string[]>([]);
  const [menu, setMenu] = useState(false);
  const [dropOn, setDropOn] = useState<number | null | undefined>(undefined);
  const list = sessions.filter((s) => s.project_id === shown).sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
  const name = projects.find((p) => p.id === shown)?.name ?? "Sans projet";
  const move = async (ids: string[], to: number | null) => {
    setMenu(false);
    if (await attempt(() => onMove(ids, to))) setChecked([]);
  };
  const moveToNew = async (ids: string[], projectName: string) => {
    const ok = await attempt(async () => {
      const made = await api.createProject(space.id, projectName);
      await onMove(ids, made.id, projectName);
    });
    if (ok) setChecked([]);
    // Made, but the move refused: the new project shows all the same, so it is not made twice.
    else await d.onChanged();
    return ok;
  };
  const show = (id: number | null) => {
    setShown(id);
    setChecked([]);
  };
  const dropProps = (id: number | null) => ({
    "data-drop": dropOn === id || undefined,
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE) || id === shown) return;
      e.preventDefault();
      setDropOn(id);
    },
    onDragLeave: () => setDropOn(undefined),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      setDropOn(undefined);
      const ids = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as string[];
      void move(ids, id);
    },
  });
  const count = (id: number | null) => sessions.filter((s) => s.project_id === id).length;
  return (
    <>
      <DetailHead space={space} title="Projets" aside={<span className="cl-bento__count">{projects.length}</span>} />
      <div className="cl-bento">
        <div className="cl-bento__column" {...place("1 / 1 / span 6 / span 4", true)}>
          {[...projects.map((p): [number | null, string] => [p.id, p.name]), [null, "Sans projet"] as [null, string]].map(([id, label]) => (
            <button
              key={id ?? "none"}
              type="button"
              className="cl-pjtile"
              aria-pressed={id === shown}
              onClick={() => show(id)}
              {...dropProps(id)}
            >
              {id !== null ? <Folder size={18} strokeWidth={1.75} aria-hidden /> : <span className="cl-prjlist__gap" aria-hidden />}
              <b>{label}</b>
              <span className="cl-tile__count">{count(id)}</span>
            </button>
          ))}
          <div className="cl-pjtile" data-new>
            <AddRow label="Nouveau projet" placeholder="Nom du projet" onAdd={(n) => attempt(() => api.createProject(space.id, n))} />
          </div>
        </div>
        <section className="cl-tile" {...place("1 / 5 / span 6 / span 8")} aria-label={`Les séances de ${name}`}>
          <div className="cl-tile__head">
            <span className="cl-tile__label">{name}</span>
            {checked.length > 0 ? (
              <span className="cl-tile__end">
                {plural(checked.length, "séance", "séances")}
                <Popover
                  isOpen={menu}
                  onOpenChange={setMenu}
                  label="Déplacer vers"
                  placement="below"
                  alignment="end"
                  width={240}
                  padding={1}
                  content={
                    <ul className="cl-spacepick" aria-label="Déplacer vers">
                      {[...projects.map((p): [number | null, string] => [p.id, p.name]), [null, "Sans projet"] as [null, string]]
                        .filter(([id]) => id !== shown)
                        .map(([id, label]) => (
                          <li key={id ?? "none"}>
                            <button type="button" className="cl-spacepick__item" onClick={() => void move(checked, id)}>
                              {id !== null ? <Folder size={16} strokeWidth={1.75} aria-hidden /> : <span className="cl-prjlist__gap" aria-hidden />}
                              {label}
                            </button>
                          </li>
                        ))}
                      {projects.length > 0 && <li className="cl-who__rule" aria-hidden />}
                      <li>
                        <AddRow label="Nouveau projet" placeholder="Nom du projet" onAdd={(n) => moveToNew(checked, n)} />
                      </li>
                    </ul>
                  }
                >
                  <button type="button" className="cl-move">
                    Déplacer vers…
                  </button>
                </Popover>
              </span>
            ) : (
              <span className="cl-tile__count">{list.length}</span>
            )}
          </div>
          <ul className="cl-srows">
            {list.map((s) => {
              const on = checked.includes(s.id);
              return (
                <li
                  key={s.id}
                  className="cl-srow"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(on ? checked : [s.id]));
                    e.dataTransfer.effectAllowed = "move";
                  }}
                >
                  <input
                    type="checkbox"
                    className="cl-srow__check"
                    checked={on}
                    aria-label={sessionName(s)}
                    onChange={() => setChecked(on ? checked.filter((c) => c !== s.id) : [...checked, s.id])}
                  />
                  <a className="cl-srow__name" href={sessionHref(s.id)}>
                    {sessionName(s)}
                  </a>
                  <span className="cl-srow__day">{formatDay(s.recorded_at)}</span>
                  <span className="cl-srow__length">{s.duration_s != null ? formatDuration(s.duration_s) : ""}</span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </>
  );
}

/* ---------- Typed in place ---------- */

/** A value typed into in place, like a document (no box until hovered): Enter or leaving it
 *  saves, Escape gives back what was there; a name left empty gives it back too. A refused
 *  value stays typed and marked as not saved (the refusal said at the top of the page),
 *  until it is saved or given back. */
function InlineField({
  value,
  label,
  placeholder,
  required = false,
  className,
  onSave,
}: {
  value: string;
  label: string;
  placeholder?: string;
  /** Left empty, it gives back what was there (a name), else it is cleared (a role). */
  required?: boolean;
  className?: string;
  onSave: (value: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(value);
  const [refused, setRefused] = useState(false);
  const cancel = useRef(false);
  useEffect(() => {
    setDraft(value);
    setRefused(false);
  }, [value]);
  return (
    <input
      className={`cl-inline ${className ?? ""}`}
      aria-label={label}
      aria-invalid={refused || undefined}
      title={refused ? "Pas enregistré : Échap rend ce qui était là." : undefined}
      value={draft}
      placeholder={placeholder}
      spellCheck
      lang="fr"
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          cancel.current = true;
          e.currentTarget.blur();
        }
      }}
      onBlur={() => {
        const typed = draft.replace(/\s+/g, " ").trim();
        if (cancel.current || typed === value || (required && !typed)) {
          cancel.current = false;
          setDraft(value);
          setRefused(false);
          return;
        }
        void onSave(typed).then((done) => setRefused(!done));
      }}
    />
  );
}

/** The row that adds one more: « + label », then a name typed in place (Enter adds and
 *  stays open for the next one, Escape or leaving it empty closes it). */
function AddRow({ label, placeholder, onAdd }: { label: string; placeholder: string; onAdd: (name: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  if (!open)
    return (
      <button type="button" className="cl-people__add" onClick={() => setOpen(true)}>
        <Plus size={16} strokeWidth={1.75} aria-hidden />
        {label}
      </button>
    );
  return (
    <div className="cl-people__add" data-open>
      <Plus size={16} strokeWidth={1.75} aria-hidden />
      <input
        className="cl-inline"
        aria-label={label}
        placeholder={placeholder}
        value={name}
        readOnly={adding}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        onKeyDown={async (e) => {
          if (e.key === "Escape") {
            setName("");
            setOpen(false);
          } else if (e.key === "Enter" && name.trim() && !adding) {
            setAdding(true);
            if (await onAdd(name.trim())) setName("");
            setAdding(false);
          }
        }}
        onBlur={() => {
          if (!name.trim()) setOpen(false);
        }}
      />
    </div>
  );
}
