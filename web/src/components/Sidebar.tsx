import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { MoreMenu } from "@astryxdesign/core/MoreMenu";
import { Popover } from "@astryxdesign/core/Popover";
import { Tooltip } from "@astryxdesign/core/Tooltip";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  EllipsisVertical,
  FileUp,
  FolderPlus,
  House,
  ListChecks,
  Mic,
  Plus,
  Settings,
} from "lucide-react";
import { api, type Person, type Session } from "../api.ts";
import {
  onLibraryChanged,
  sessionDot,
  sessionHref,
  sessionName,
  visibleSessions,
  type ProjectNode,
  type Sending,
  type SpaceNode,
} from "../library.ts";
import { Face } from "./AttendeesSheet.tsx";
import { SessionMenu } from "./SessionMenu.tsx";

const FOLDED_KEY = "coulisses.repli";
const DRAG_TYPE = "application/x-coulisses-seance";

function readFolded(): Set<string> {
  try {
    return new Set(
      JSON.parse(window.localStorage.getItem(FOLDED_KEY) ?? "[]") as string[],
    );
  } catch {
    return new Set(); // storage blocked or unreadable: everything open
  }
}

/** The side column (ADR 0106): one space at a time, the one looked at. Its name heads it
 *  (the list of the others behind it), its faces open its page; then its projects as
 *  groups, « Sans projet », « Ajouter », and three round buttons at the bottom. A session
 *  is dragged onto a project (or « Sans projet ») to move it. Folding is remembered. */
export function Sidebar({
  node,
  spaces,
  recordingId,
  stepsLeft = 0,
  current,
  onShowSpace,
  onNewSession,
  onImport,
  sending = null,
  onNewSpace,
  onChanged,
  onError,
}: {
  /** The space shown; null before any exists. */
  node: SpaceNode | null;
  /** Every space, archived ones too: the list behind the name. */
  spaces: SpaceNode[];
  recordingId: string | null;
  /** Steps an update asks on this Mac, not dismissed (ADR 0049): a dot on « Réglages ». */
  stepsLeft?: number;
  /** What the main pane shows: a session, or a space's page. */
  current: { sessionId: string | null; spaceId: number | null; page: string };
  onShowSpace: (spaceId: number) => void;
  onNewSession: (spaceId: number, projectId: number | null) => void;
  /** A file being sent: said under the head of the space it goes to. */
  sending?: Sending | null;
  /** « Importer un fichier… »: the Finder's window; the file is sent there at once. */
  onImport: (spaceId: number, projectId: number | null) => void;
  onNewSpace: () => void;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [folded, setFolded] = useState<Set<string>>(readFolded);
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<number | null>(null);

  const toggle = (key: string) =>
    setFolded((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      try {
        window.localStorage.setItem(FOLDED_KEY, JSON.stringify([...next]));
      } catch {
        // Storage blocked: folded for this page only.
      }
      return next;
    });

  const act = async (action: () => Promise<unknown>) => {
    try {
      await action();
      await onChanged();
    } catch (e) {
      onError((e as Error).message);
    }
  };

  const move = (e: DragEvent, spaceId: number, projectId: number | null) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    if (!raw) return;
    const { id, space } = JSON.parse(raw) as { id: string; space: number };
    if (space !== spaceId)
      return onError("Une séance reste dans son espace : on la range dans un de ses projets.");
    void act(() => api.setSessionProject(id, projectId));
  };

  const space = node?.space ?? null;
  return (
    <nav className="cl-sidebar" aria-label="Espace et séances">
      {node && space ? (
        <>
          <SpaceHead
            node={node}
            spaces={spaces}
            onShowSpace={onShowSpace}
            onNewSpace={onNewSpace}
            onUnarchive={(id) => void act(() => api.updateSpace(id, { archived: false }))}
          />
          {sending?.spaceId === space.id && (
            <div
              className="cl-tree__row cl-tree__sending"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(sending.fraction * 100)}
              aria-label={`Envoi de « ${sending.name} »`}
            >
              <span className="cl-tree__ring" aria-hidden />
              <span className="cl-tree__label">{sending.name.replace(/\.[^.]+$/, "")}</span>
              <span className="cl-tree__percent" aria-hidden>
                {Math.round(sending.fraction * 100)} %
              </span>
            </div>
          )}
          <div className="cl-groups">
            {node.projects.map((p) => (
              <ProjectGroup
                key={p.project.id}
                node={p}
                spaceNode={node}
                folded={folded}
                toggle={toggle}
                renaming={renaming === p.project.id}
                onRename={(name) => {
                  setRenaming(null);
                  if (name && name !== p.project.name) void act(() => api.updateProject(p.project.id, { name }));
                }}
                menu={[
                  { label: "Nouvelle note dans ce projet", onClick: () => onNewSession(space.id, p.project.id) },
                  { label: "Importer un fichier dans ce projet…", onClick: () => onImport(space.id, p.project.id) },
                  { label: "Renommer", onClick: () => setRenaming(p.project.id) },
                  {
                    label: "Archiver le projet",
                    onClick: () => void act(() => api.updateProject(p.project.id, { archived: true })),
                  },
                ]}
                onDrop={(e) => move(e, space.id, p.project.id)}
                recordingId={recordingId}
                currentId={current.sessionId}
                act={act}
                onError={onError}
              />
            ))}
            {node.loose.length > 0 && (
              <Group
                label="Sans projet"
                count={node.loose.length}
                open={!folded.has(`n:${space.id}`)}
                onToggle={() => toggle(`n:${space.id}`)}
                onDrop={(e) => move(e, space.id, null)}
              >
                <SessionRows
                  sessions={node.loose}
                  spaceNode={node}
                  recordingId={recordingId}
                  currentId={current.sessionId}
                  act={act}
                  onError={onError}
                />
              </Group>
            )}
            {node.projects.length === 0 && node.loose.length === 0 && !creating && (
              <p className="cl-tree__empty">Aucune séance</p>
            )}
            {creating ? (
              <InlineName
                placeholder="Nom du projet"
                onDone={(name) => {
                  setCreating(false);
                  if (name) void act(() => api.createProject(space.id, name));
                }}
              />
            ) : (
              !space.archived && (
                <AddMenu
                  onRecord={() => onNewSession(space.id, null)}
                  onImport={() => onImport(space.id, null)}
                  onProject={() => setCreating(true)}
                />
              )
            )}
          </div>
        </>
      ) : (
        <button type="button" className="cl-add" onClick={onNewSpace}>
          <Plus size={15} strokeWidth={2} aria-hidden />
          Nouvel espace
        </button>
      )}
      <div className="cl-sidebar__bottom">
        <RoundLink href="#/" label="Accueil" on={current.page === "home"}>
          <House size={18} strokeWidth={1.75} aria-hidden />
        </RoundLink>
        <RoundLink href="#/actions" label="Actions de résumé" on={current.page === "actions"}>
          <ListChecks size={18} strokeWidth={1.75} aria-hidden />
        </RoundLink>
        <RoundLink
          href="#/reglages"
          label={stepsLeft > 0 ? "Réglages : une mise à jour demande un geste sur ce Mac" : "Réglages"}
          on={current.page === "settings"}
        >
          <Settings size={18} strokeWidth={1.75} aria-hidden />
          {stepsLeft > 0 && <span className="cl-tree__dot cl-sidebar__dot" data-dot="steps" aria-hidden />}
        </RoundLink>
      </div>
    </nav>
  );
}

function RoundLink({ href, label, on, children }: { href: string; label: string; on: boolean; children: ReactNode }) {
  return (
    <Tooltip content={label} placement="above">
      <a className="cl-round" href={href} aria-label={label} aria-current={on ? "page" : undefined}>
        {children}
      </a>
    </Tooltip>
  );
}

/** The head, a white tile: the space's name (the list of spaces behind it), then its faces,
 *  whose row says « Page de l'espace » when pointed at and opens it. */
function SpaceHead({
  node,
  spaces,
  onShowSpace,
  onNewSpace,
  onUnarchive,
}: {
  node: SpaceNode;
  spaces: SpaceNode[];
  onShowSpace: (id: number) => void;
  onNewSpace: () => void;
  onUnarchive: (id: number) => void;
}) {
  const space = node.space;
  const [open, setOpen] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [people, setPeople] = useState<Person[]>([]);
  const name = useRef<HTMLElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = name.current;
    if (el) setCut(el.scrollHeight > el.clientHeight + 1);
  }, [space.name]);
  useEffect(() => {
    let live = true;
    // Faces left empty if they cannot be read; the page of the space says why.
    const load = () =>
      api.people(space.id).then(
        (p) => live && setPeople(p.filter((x) => !x.archived)),
        (e: unknown) => {
          console.error("Faces of the space unreadable", e);
          if (live) setPeople([]);
        },
      );
    void load();
    const off = onLibraryChanged(() => void load());
    return () => {
      live = false;
      off();
    };
  }, [space.id]);
  const openSpaces = spaces.filter((s) => !s.space.archived);
  const archived = spaces.filter((s) => s.space.archived);
  const pick = (id: number) => {
    setOpen(false);
    onShowSpace(id);
  };
  const faces = people.slice(0, people.length > 4 ? 3 : 4);
  const title = (
    <b ref={name} className="cl-spacehead__name">
      {space.name}
    </b>
  );
  return (
    <div className="cl-spacehead" data-archived={space.archived || undefined}>
      <Popover
        isOpen={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) setShowArchived(false);
        }}
        label="Changer d'espace"
        placement="below"
        alignment="start"
        width={256}
        padding={1}
        content={
          <ul className="cl-spacepick" aria-label="Changer d'espace">
            <li>
              <a className="cl-spacepick__item" href={`#/espaces/${space.id}`} onClick={() => setOpen(false)}>
                Page de l'espace
                <ChevronRight size={14} strokeWidth={2} aria-hidden />
              </a>
            </li>
            <li className="cl-who__rule" aria-hidden />
            {openSpaces.map((s) => (
              <li key={s.space.id}>
                <button
                  type="button"
                  className="cl-spacepick__item"
                  aria-current={s.space.id === space.id || undefined}
                  onClick={() => pick(s.space.id)}
                >
                  {s.space.name}
                  {s.space.id === space.id && <Check size={15} strokeWidth={2.25} aria-hidden />}
                </button>
              </li>
            ))}
            <li className="cl-who__rule" aria-hidden />
            <li>
              <button
                type="button"
                className="cl-spacepick__item"
                onClick={() => {
                  setOpen(false);
                  onNewSpace();
                }}
              >
                <Plus size={16} strokeWidth={1.75} aria-hidden />
                Nouvel espace
              </button>
            </li>
            {archived.length > 0 && (
              <li>
                <button
                  type="button"
                  className="cl-spacepick__item"
                  aria-expanded={showArchived}
                  onClick={() => setShowArchived(!showArchived)}
                >
                  <span className="cl-spacepick__gap" aria-hidden />
                  Espaces archivés
                  <span className="cl-spacepick__count">
                    {archived.length}
                    {showArchived ? <ChevronDown size={14} strokeWidth={2} aria-hidden /> : <ChevronRight size={14} strokeWidth={2} aria-hidden />}
                  </span>
                </button>
              </li>
            )}
            {showArchived &&
              archived.map((s) => (
                <li key={s.space.id} className="cl-spacepick__archived">
                  <button
                    type="button"
                    className="cl-spacepick__item"
                    aria-current={s.space.id === space.id || undefined}
                    onClick={() => pick(s.space.id)}
                  >
                    {s.space.name}
                  </button>
                  <button
                    type="button"
                    className="cl-spacepick__unarchive"
                    onClick={() => {
                      setOpen(false);
                      onUnarchive(s.space.id);
                    }}
                  >
                    Désarchiver
                  </button>
                </li>
              ))}
          </ul>
        }
      >
        <button type="button" className="cl-spacehead__switch" aria-label={`${space.name}, changer d'espace`}>
          {cut ? <Tooltip content={space.name}>{title}</Tooltip> : title}
          <span className="cl-spacehead__updown" aria-hidden>
            <ChevronsUpDown size={16} strokeWidth={1.75} />
          </span>
        </button>
      </Popover>
      <hr />
      <a className="cl-spacehead__page" href={`#/espaces/${space.id}`} aria-label={`Ouvrir la page de ${space.name}`}>
        <span className="cl-faces">
          {faces.map((p) => (
            <Face key={p.id} person={p} />
          ))}
          {people.length > faces.length && (
            <span className="cl-face" data-over>
              +{people.length - faces.length}
            </span>
          )}
        </span>
        <span className="cl-spacehead__go">
          Page de l'espace
          <ChevronRight size={15} strokeWidth={2} aria-hidden />
        </span>
      </a>
    </div>
  );
}

/** « Ajouter », under the projects: record, import, a new project. */
function AddMenu({ onRecord, onImport, onProject }: { onRecord: () => void; onImport: () => void; onProject: () => void }) {
  const [open, setOpen] = useState(false);
  const item = (label: string, icon: ReactNode, run: () => void) => (
    <li>
      <button
        type="button"
        className="cl-spacepick__item"
        onClick={() => {
          setOpen(false);
          run();
        }}
      >
        {icon}
        {label}
      </button>
    </li>
  );
  return (
    <Popover
      isOpen={open}
      onOpenChange={setOpen}
      label="Ajouter"
      placement="below"
      alignment="start"
      width={240}
      padding={1}
      content={
        <ul className="cl-spacepick" aria-label="Ajouter">
          {item("Lancer un enregistrement", <Mic size={16} strokeWidth={1.75} aria-hidden />, onRecord)}
          {item("Importer un fichier…", <FileUp size={16} strokeWidth={1.75} aria-hidden />, onImport)}
          {item("Nouveau projet", <FolderPlus size={16} strokeWidth={1.75} aria-hidden />, onProject)}
        </ul>
      }
    >
      <button type="button" className="cl-add">
        <Plus size={15} strokeWidth={2} aria-hidden />
        Ajouter
      </button>
    </Popover>
  );
}

/** A group's title: chevron, name, count; a click folds it. A session dropped on it goes
 *  there (the whole title lights up, never one edge). */
function Group({
  label,
  count,
  open,
  onToggle,
  onDrop,
  actions,
  children,
}: {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  onDrop?: (e: DragEvent) => void;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const [over, setOver] = useState(false);
  return (
    <div className="cl-group">
      <div
        className="cl-group__title"
        data-drop={over || undefined}
        onDragOver={
          onDrop
            ? (e) => {
                if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
                e.preventDefault();
                setOver(true);
              }
            : undefined
        }
        onDragLeave={() => setOver(false)}
        onDrop={
          onDrop
            ? (e) => {
                setOver(false);
                onDrop(e);
              }
            : undefined
        }
      >
        <button type="button" className="cl-group__toggle" onClick={onToggle} aria-expanded={open}>
          {open ? <ChevronDown size={14} strokeWidth={2} aria-hidden /> : <ChevronRight size={14} strokeWidth={2} aria-hidden />}
          <span className="cl-tree__label">{label}</span>
          <span className="cl-group__count">{count}</span>
        </button>
        {actions && <span className="cl-tree__actions">{actions}</span>}
      </div>
      {open && count > 0 && <ul className="cl-group__list">{children}</ul>}
    </div>
  );
}

function ProjectGroup({
  node,
  spaceNode,
  folded,
  toggle,
  renaming,
  onRename,
  menu,
  onDrop,
  recordingId,
  currentId,
  act,
  onError,
}: {
  node: ProjectNode;
  spaceNode: SpaceNode;
  folded: Set<string>;
  toggle: (key: string) => void;
  renaming: boolean;
  onRename: (name: string | null) => void;
  menu: { label: string; onClick: () => void }[];
  onDrop: (e: DragEvent) => void;
  recordingId: string | null;
  currentId: string | null;
  act: (action: () => Promise<unknown>) => Promise<void>;
  onError: (message: string) => void;
}) {
  const key = `p:${node.project.id}`;
  if (renaming) return <InlineName initial={node.project.name} placeholder="Nom du projet" onDone={onRename} />;
  return (
    <Group
      label={node.project.name}
      count={node.sessions.length}
      open={!folded.has(key)}
      onToggle={() => toggle(key)}
      onDrop={onDrop}
      actions={
        <MoreMenu
          label={`Options de ${node.project.name}`}
          icon={<EllipsisVertical size={15} strokeWidth={2} />}
          size="sm"
          alignment="end"
          items={menu}
        />
      }
    >
      <SessionRows
        sessions={node.sessions}
        spaceNode={spaceNode}
        recordingId={recordingId}
        currentId={currentId}
        act={act}
        onError={onError}
      />
    </Group>
  );
}

/** At first, the latest sessions of a group; the others on demand (none hidden). The one
 *  open or recording is always among those shown. */
const SHOWN_SESSIONS = 5;

function SessionRows({
  sessions,
  spaceNode,
  recordingId,
  currentId,
  act,
  onError,
}: {
  sessions: Session[];
  spaceNode: SpaceNode;
  recordingId: string | null;
  currentId: string | null;
  act: (action: () => Promise<unknown>) => Promise<void>;
  onError: (message: string) => void;
}) {
  const [all, setAll] = useState(false);
  const pinned = (s: Session) => s.id === currentId || sessionDot(s, recordingId, s.id) !== null;
  const shown = all ? sessions : visibleSessions(sessions, SHOWN_SESSIONS, pinned);
  const more = sessions.length - shown.length;
  return (
    <>
      {shown.map((s) => (
        <SessionRow
          key={s.id}
          session={s}
          spaceNode={spaceNode}
          recordingId={recordingId}
          currentId={currentId}
          act={act}
          onError={onError}
        />
      ))}
      {(more > 0 || all) && sessions.length > SHOWN_SESSIONS && (
        <li>
          <button type="button" className="cl-tree__more" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Moins" : more === 1 ? "L'autre" : `Les ${more} autres`}
            {all ? <ChevronDown size={13} strokeWidth={2} aria-hidden style={{ rotate: "180deg" }} /> : <ChevronDown size={13} strokeWidth={2} aria-hidden />}
          </button>
        </li>
      )}
    </>
  );
}

const DOT_LABEL = {
  recording: "En cours d'enregistrement",
  processing: "En traitement",
  failed: "Traitement en échec",
} as const;

/** A session: its title alone. Pointed at, three dots: put it in a project, keep its audio,
 *  delete it (asked first, saying what is lost, as on the page of the session). */
function SessionRow({
  session,
  spaceNode,
  recordingId,
  currentId,
  act,
  onError,
}: {
  session: Session;
  spaceNode: SpaceNode;
  recordingId: string | null;
  currentId: string | null;
  act: (action: () => Promise<unknown>) => Promise<void>;
  onError: (message: string) => void;
}) {
  const dot = sessionDot(session, recordingId, session.id);
  const recording = session.id === recordingId;
  const places: [number | null, string][] = [
    ...spaceNode.projects.map((p): [number, string] => [p.project.id, p.project.name]),
    [null, "Sans projet"],
  ];
  const others = places.filter(([id]) => id !== session.project_id);
  return (
    <li className="cl-srowside">
      <a
        className="cl-tree__session"
        href={recording ? "#/enregistrement" : sessionHref(session.id)}
        aria-current={session.id === currentId ? "page" : undefined}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ id: session.id, space: session.space_id }));
          e.dataTransfer.effectAllowed = "move";
        }}
      >
        <span className="cl-tree__label">{sessionName(session)}</span>
        {dot && <span className="cl-tree__dot" data-dot={dot} title={DOT_LABEL[dot]} aria-label={DOT_LABEL[dot]} />}
      </a>
      {!recording && (
        <span className="cl-tree__actions">
          <SessionMenu
            session={session}
            brief
            label={`Options de ${sessionName(session)}`}
            icon={<EllipsisVertical size={15} strokeWidth={2} />}
            lead={
              others.length
                ? [
                    {
                      label: "Ranger dans un projet",
                      items: others.map(([id, label]) => ({
                        label,
                        onClick: () => void act(() => api.setSessionProject(session.id, id)),
                      })),
                    },
                  ]
                : []
            }
            onChanged={() => void act(async () => undefined)}
            onError={onError}
            onIncomplete={onError}
          />
        </span>
      )}
    </li>
  );
}

/** A name typed in place (a new project, a renamed one): Enter keeps it, Escape or leaving
 *  it empty gives up. */
function InlineName({
  initial = "",
  placeholder,
  onDone,
}: {
  initial?: string;
  placeholder: string;
  onDone: (name: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (name: string | null) => {
    if (done.current) return; // Enter, then the blur of the field going away
    done.current = true;
    onDone(name);
  };
  return (
    <input
      className="cl-tree__input"
      autoFocus
      value={value}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => finish(value.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(value.trim() || null);
        else if (e.key === "Escape") finish(null);
      }}
    />
  );
}
