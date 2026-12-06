"use client";

import {
  ArchiveRestore,
  ArrowDownUp,
  Check,
  ChevronLeft,
  FolderInput,
  House,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { CreationView } from "./actions";
import {
  createFolder,
  createProject,
  deleteFolder,
  deleteProject,
  listProjectData,
  moveCreations,
  purgeCreations,
  renameProject,
  trashCreations,
  updateFolder,
  type FolderColor,
  type FolderView,
  type ProjectData,
} from "./projects-actions";
import type { Creation } from "./use-creation";
import p from "./project-board.module.css";

// Projets du Cinema Studio, sur le modèle de l'outil de référence : à
// gauche, l'accueil et la liste des projets ; dans un projet, « Tous les
// rendus », les dossiers de couleur et la corbeille. Les rendus se rangent
// en les glissant sur un dossier ou par « Ranger dans… ». Sans la migration
// des projets, rien de tout ça ne s'affiche.

export type BoardView = { project: string | null; folder: string | null; trash: boolean };

const HOME: BoardView = { project: null, folder: null, trash: false };
const DRAG = "application/x-owarde-creation";
const COLORS: Record<FolderColor, string> = {
  blue: "#7dd3fc",
  green: "#bef264",
  violet: "#c4b5fd",
  pink: "#f9a8d4",
  orange: "#fdba74",
  yellow: "#fde047",
};
const OPEN_KEY = "owarde:cinema-projects";

export function useProjectBoard(studio: Creation) {
  const { items, setItems } = studio;
  const [data, setData] = useState<ProjectData>({ ready: false, projects: [], folders: [] });
  const [view, setView] = useState<BoardView>(HOME);

  useEffect(() => {
    let live = true;
    void listProjectData().then((d) => live && setData(d));
    return () => {
      live = false;
    };
  }, []);

  const inProject = (i: CreationView) => (view.project ? i.projectId === view.project : true);
  const visible = items.filter((i) =>
    view.trash ? Boolean(i.trashedAt) && inProject(i) : !i.trashedAt && inProject(i) && (!view.folder || i.folderId === view.folder),
  );
  const count = (filter: (i: CreationView) => boolean) => items.filter((i) => !i.trashedAt && filter(i)).length;
  const trashCount = items.filter((i) => i.trashedAt && inProject(i)).length;

  const patch = (ids: string[], change: Partial<CreationView>) =>
    setItems((list) => list.map((i) => (ids.includes(i.id) ? { ...i, ...change } : i)));

  async function move(ids: string[], projectId: string | null, folderId: string | null) {
    const before = items;
    patch(ids, { projectId, folderId, trashedAt: null });
    const ok = await moveCreations(ids, projectId, folderId);
    if (ok && before.some((i) => ids.includes(i.id) && i.trashedAt)) await trashCreations(ids, false);
    if (!ok) setItems(before);
  }

  async function trash(ids: string[]) {
    const running = new Set(items.filter((i) => i.status === "pending" || i.status === "processing").map((i) => i.id));
    const list = ids.filter((id) => !running.has(id));
    if (!list.length) return;
    patch(list, { trashedAt: new Date().toISOString() });
    if (!(await trashCreations(list, true))) patch(list, { trashedAt: null });
  }

  async function restore(ids: string[]) {
    patch(ids, { trashedAt: null });
    if (!(await trashCreations(ids, false))) patch(ids, { trashedAt: new Date().toISOString() });
  }

  async function purge(ids: string[]) {
    const gone = await purgeCreations(ids);
    setItems((list) => list.filter((i) => !gone.includes(i.id)));
  }

  // Supprimer un rendu : à la corbeille si les projets sont en place, sinon
  // effacé comme avant.
  function remove(item: CreationView) {
    if (data.ready) void trash([item.id]);
    else void studio.remove(item.id);
  }

  async function addProject(name: string) {
    const created = await createProject(name);
    if (!created) return null;
    setData((d) => ({ ...d, projects: [created, ...d.projects] }));
    setView({ project: created.id, folder: null, trash: false });
    return created;
  }

  async function renameProjectTo(id: string, name: string) {
    setData((d) => ({ ...d, projects: d.projects.map((x) => (x.id === id ? { ...x, name } : x)) }));
    await renameProject(id, name);
  }

  async function removeProject(id: string) {
    if (!(await deleteProject(id))) return;
    setData((d) => ({ ...d, projects: d.projects.filter((x) => x.id !== id), folders: d.folders.filter((f) => f.projectId !== id) }));
    setItems((list) => list.map((i) => (i.projectId === id ? { ...i, projectId: null, folderId: null } : i)));
    setView(HOME);
  }

  async function addFolder(projectId: string, name: string) {
    const used = new Set(data.folders.filter((f) => f.projectId === projectId).map((f) => f.color));
    const color = (Object.keys(COLORS) as FolderColor[]).find((c) => !used.has(c)) ?? "blue";
    const created = await createFolder(projectId, name, color);
    if (created) setData((d) => ({ ...d, folders: [...d.folders, created] }));
  }

  async function editFolder(id: string, change: { name?: string; color?: FolderColor }) {
    setData((d) => ({ ...d, folders: d.folders.map((f) => (f.id === id ? { ...f, ...change } : f)) }));
    await updateFolder(id, change);
  }

  async function removeFolder(id: string) {
    if (!(await deleteFolder(id))) return;
    setData((d) => ({ ...d, folders: d.folders.filter((f) => f.id !== id) }));
    setItems((list) => list.map((i) => (i.folderId === id ? { ...i, folderId: null } : i)));
    if (view.folder === id) setView((v) => ({ ...v, folder: null }));
  }

  const placement = data.ready && !view.trash ? { projectId: view.project, folderId: view.folder } : undefined;

  return {
    data,
    view,
    setView,
    visible,
    count,
    trashCount,
    placement,
    move,
    trash,
    restore,
    purge,
    remove,
    addProject,
    renameProjectTo,
    removeProject,
    addFolder,
    editFolder,
    removeFolder,
  };
}

export type Board = ReturnType<typeof useProjectBoard>;

// Mise en page : le panneau à gauche (sur ordinateur), la page à droite.
// Sur téléphone, le panneau s'ouvre en tiroir depuis le bouton « Projets ».
export function BoardLayout({ board, children }: { board: Board; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  const [drawer, setDrawer] = useState(false);

  useEffect(() => {
    // Préférence gardée d'une visite à l'autre (lue après le premier rendu).
    if (localStorage.getItem(OPEN_KEY) === "closed") setOpen(false); // eslint-disable-line react-hooks/set-state-in-effect
  }, []);

  if (!board.data.ready) return <>{children}</>;

  const toggle = (next: boolean) => {
    setOpen(next);
    localStorage.setItem(OPEN_KEY, next ? "open" : "closed");
  };
  const show = () => (window.matchMedia("(min-width: 1024px)").matches ? toggle(true) : setDrawer(true));

  return (
    <div className={`${p.layout} ${open ? "" : p.collapsed}`}>
      <aside className={p.aside}>
        <Panel board={board} onHide={() => toggle(false)} />
      </aside>
      <div className={p.main}>
        <BoardHeader board={board} onShow={show} />
        {children}
      </div>
      {drawer &&
        createPortal(
          <div className={p.scrim} onClick={() => setDrawer(false)}>
            <div className={p.drawer} onClick={(e) => e.stopPropagation()}>
              <Panel board={board} onHide={() => setDrawer(false)} onPicked={() => setDrawer(false)} drawer />
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

// Au-dessus des rendus : bouton « Projets » (téléphone, ou panneau masqué)
// et où l'on se trouve.
function BoardHeader({ board, onShow }: { board: Board; onShow: () => void }) {
  const { t } = useI18n();
  const k = t.projects;
  const { view, data } = board;
  const project = data.projects.find((x) => x.id === view.project);
  const folder = data.folders.find((f) => f.id === view.folder);
  const where = [project?.name, folder?.name, view.trash ? k.trash : null].filter(Boolean);
  const purgeable = view.trash ? board.visible.map((i) => i.id) : [];

  return (
    <div className={`${p.header} ${where.length ? p.headerOn : ""}`}>
      <button type="button" className={p.showBtn} onClick={onShow}>
        <PanelLeftOpen size={15} />
        {k.show}
      </button>
      {where.length > 0 && (
        <p className={p.crumbs}>
          {where.map((w, i) => (
            <span key={i}>{w}</span>
          ))}
        </p>
      )}
      {view.trash && purgeable.length > 0 && (
        <ConfirmButton
          className={p.emptyTrash}
          label={k.emptyTrash}
          question={fmt(k.emptyTrashConfirm, { n: purgeable.length })}
          confirm={k.deleteForever}
          onConfirm={() => board.purge(purgeable)}
        />
      )}
    </div>
  );
}

function Panel({
  board,
  onHide,
  onPicked,
  drawer,
}: {
  board: Board;
  onHide: () => void;
  onPicked?: () => void;
  drawer?: boolean;
}) {
  const { t } = useI18n();
  const k = t.projects;
  const { view, data } = board;
  const project = data.projects.find((x) => x.id === view.project);
  const go = (next: BoardView) => {
    board.setView(next);
    onPicked?.();
  };

  return (
    <nav className={p.panel} aria-label={k.title}>
      <div className={p.panelTop}>
        {project ? (
          <button type="button" className={p.back} onClick={() => board.setView(HOME)}>
            <ChevronLeft size={16} />
            {k.back}
          </button>
        ) : (
          <span className={p.panelTitle}>{t.create.titles.cinema}</span>
        )}
        <button type="button" className={p.iconBtn} title={drawer ? k.close : k.hide} aria-label={drawer ? k.close : k.hide} onClick={onHide}>
          {drawer ? <X size={16} /> : <PanelLeftClose size={16} />}
        </button>
      </div>

      {project ? <ProjectSide board={board} go={go} /> : <HomeSide board={board} go={go} />}

      <div className={p.foot}>
        <Row
          icon={<Trash2 size={16} />}
          label={k.trash}
          count={board.trashCount}
          active={view.trash}
          onClick={() => go({ project: view.project, folder: null, trash: true })}
          onDropIds={(ids) => board.trash(ids)}
        />
      </div>
    </nav>
  );
}

function HomeSide({ board, go }: { board: Board; go: (v: BoardView) => void }) {
  const { t } = useI18n();
  const k = t.projects;
  const { view, data } = board;
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [byName, setByName] = useState(false);
  const [creating, setCreating] = useState(false);

  const list = data.projects
    .filter((x) => x.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => (byName ? a.name.localeCompare(b.name) : b.updatedAt.localeCompare(a.updatedAt)));

  return (
    <div className={p.scroll}>
      <Row
        icon={<House size={16} />}
        label={k.home}
        count={board.count(() => true)}
        active={!view.trash}
        onClick={() => go(HOME)}
        onDropIds={(ids) => board.move(ids, null, null)}
      />

      <div className={p.section}>
        <span>{k.title}</span>
        <div className={p.sectionTools}>
          <button
            type="button"
            className={`${p.iconBtn} ${searching ? p.iconOn : ""}`}
            title={k.search}
            aria-label={k.search}
            onClick={() => {
              setSearching((v) => !v);
              setQuery("");
            }}
          >
            <Search size={14} />
          </button>
          <button
            type="button"
            className={p.iconBtn}
            title={byName ? k.sortName : k.sortRecent}
            aria-label={byName ? k.sortName : k.sortRecent}
            onClick={() => setByName((v) => !v)}
          >
            <ArrowDownUp size={14} />
          </button>
        </div>
      </div>
      {searching && (
        <input
          className={p.search}
          autoFocus
          value={query}
          placeholder={k.search}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && (setSearching(false), setQuery(""))}
        />
      )}

      {creating ? (
        <NameField
          placeholder={k.untitled}
          icon={<Sparkles size={15} />}
          onDone={async (name) => {
            setCreating(false);
            await board.addProject(name || k.untitled);
          }}
          onCancel={() => setCreating(false)}
        />
      ) : (
        <Row icon={<Plus size={16} />} label={k.newProject} muted onClick={() => setCreating(true)} />
      )}

      {list.map((x) => (
        <Row
          key={x.id}
          icon={<ProjectMark name={x.name} />}
          label={x.name}
          count={board.count((i) => i.projectId === x.id)}
          onClick={() => go({ project: x.id, folder: null, trash: false })}
          onDropIds={(ids) => board.move(ids, x.id, null)}
        />
      ))}
      {query && list.length === 0 && <p className={p.note}>{k.noMatch}</p>}
    </div>
  );
}

function ProjectSide({ board, go }: { board: Board; go: (v: BoardView) => void }) {
  const { t } = useI18n();
  const k = t.projects;
  const { view, data } = board;
  const project = data.projects.find((x) => x.id === view.project)!;
  const folders = data.folders.filter((f) => f.projectId === project.id);
  const [renaming, setRenaming] = useState(false);
  const [adding, setAdding] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);

  return (
    <div className={p.scroll}>
      <div className={p.projectHead}>
        <ProjectMark name={project.name} big />
        {renaming ? (
          <NameField
            initial={project.name}
            onDone={async (name) => {
              setRenaming(false);
              if (name && name !== project.name) await board.renameProjectTo(project.id, name);
            }}
            onCancel={() => setRenaming(false)}
            bare
          />
        ) : (
          <span className={p.projectName}>{project.name}</span>
        )}
        <button
          ref={menuBtn}
          type="button"
          className={p.iconBtn}
          title={k.options}
          aria-label={k.options}
          aria-expanded={menu}
          onClick={() => setMenu((v) => !v)}
        >
          <MoreHorizontal size={16} />
        </button>
        {menu && (
          <Popover anchor={menuBtn} onClose={() => setMenu(false)}>
            {(close) => (
              <ItemMenu
                onRename={() => {
                  close();
                  setRenaming(true);
                }}
                question={fmt(k.deleteProjectConfirm, { name: project.name })}
                onDelete={() => {
                  close();
                  void board.removeProject(project.id);
                }}
              />
            )}
          </Popover>
        )}
      </div>

      <div className={p.section}>
        <span>{k.folders}</span>
      </div>
      <Row
        icon={<Sparkles size={16} />}
        label={k.allAssets}
        count={board.count((i) => i.projectId === project.id)}
        active={!view.folder && !view.trash}
        onClick={() => go({ project: project.id, folder: null, trash: false })}
        onDropIds={(ids) => board.move(ids, project.id, null)}
      />
      {adding ? (
        <NameField
          placeholder={k.folderName}
          icon={<FolderMark color="blue" />}
          onDone={async (name) => {
            setAdding(false);
            await board.addFolder(project.id, name || k.newFolder);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <Row icon={<Plus size={16} />} label={k.addFolder} muted onClick={() => setAdding(true)} />
      )}
      {folders.map((f) => (
        <FolderRow key={f.id} folder={f} board={board} go={go} />
      ))}
    </div>
  );
}

function FolderRow({ folder, board, go }: { folder: FolderView; board: Board; go: (v: BoardView) => void }) {
  const { t } = useI18n();
  const k = t.projects;
  const [renaming, setRenaming] = useState(false);
  const [menu, setMenu] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);

  if (renaming)
    return (
      <NameField
        initial={folder.name}
        icon={<FolderMark color={folder.color} />}
        onDone={async (name) => {
          setRenaming(false);
          if (name && name !== folder.name) await board.editFolder(folder.id, { name });
        }}
        onCancel={() => setRenaming(false)}
      />
    );

  return (
    <div className={p.withMenu}>
      <Row
        icon={<FolderMark color={folder.color} />}
        label={folder.name}
        count={board.count((i) => i.folderId === folder.id)}
        active={board.view.folder === folder.id && !board.view.trash}
        onClick={() => go({ project: folder.projectId, folder: folder.id, trash: false })}
        onDropIds={(ids) => board.move(ids, folder.projectId, folder.id)}
      />
      <button
        ref={btn}
        type="button"
        className={`${p.iconBtn} ${p.rowMenu} ${menu ? p.iconOn : ""}`}
        title={k.options}
        aria-label={k.options}
        aria-expanded={menu}
        onClick={() => setMenu((v) => !v)}
      >
        <MoreHorizontal size={15} />
      </button>
      {menu && (
        <Popover anchor={btn} onClose={() => setMenu(false)}>
          {(close) => (
            <ItemMenu
              onRename={() => {
                close();
                setRenaming(true);
              }}
              colors={{
                value: folder.color,
                onPick: (color) => void board.editFolder(folder.id, { color }),
              }}
              question={k.deleteFolderConfirm}
              onDelete={() => {
                close();
                void board.removeFolder(folder.id);
              }}
            />
          )}
        </Popover>
      )}
    </div>
  );
}

// Une ligne du panneau ; on peut y déposer des rendus glissés.
function Row({
  icon,
  label,
  count,
  active,
  muted,
  onClick,
  onDropIds,
}: {
  icon: ReactNode;
  label: string;
  count?: number;
  active?: boolean;
  muted?: boolean;
  onClick: () => void;
  onDropIds?: (ids: string[]) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      className={`${p.row} ${active ? p.rowOn : ""} ${muted ? p.rowMuted : ""} ${over ? p.rowDrop : ""}`}
      aria-current={active ? "true" : undefined}
      onClick={onClick}
      onDragOver={
        onDropIds
          ? (e) => {
              if (!e.dataTransfer.types.includes(DRAG)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              setOver(true);
            }
          : undefined
      }
      onDragLeave={() => setOver(false)}
      onDrop={
        onDropIds
          ? (e) => {
              const id = e.dataTransfer.getData(DRAG);
              setOver(false);
              if (id) {
                e.preventDefault();
                onDropIds([id]);
              }
            }
          : undefined
      }
    >
      <span className={p.rowIcon}>{icon}</span>
      <span className={p.rowLabel}>{label}</span>
      {count !== undefined && count > 0 && <span className={p.rowCount}>{count}</span>}
    </button>
  );
}

function NameField({
  initial = "",
  placeholder,
  icon,
  bare,
  onDone,
  onCancel,
}: {
  initial?: string;
  placeholder?: string;
  icon?: ReactNode;
  bare?: boolean;
  onDone: (name: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onDone(value.replace(/\s+/g, " ").trim());
    else onCancel();
  };
  return (
    <label className={bare ? p.nameBare : p.nameRow}>
      {icon && <span className={p.rowIcon}>{icon}</span>}
      <input
        autoFocus
        value={value}
        placeholder={placeholder}
        maxLength={80}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") finish(true);
          if (e.key === "Escape") finish(false);
        }}
      />
    </label>
  );
}

function ItemMenu({
  onRename,
  onDelete,
  question,
  colors,
}: {
  onRename: () => void;
  onDelete: () => void;
  question: string;
  colors?: { value: FolderColor; onPick: (c: FolderColor) => void };
}) {
  const { t } = useI18n();
  const k = t.projects;
  const [confirming, setConfirming] = useState(false);
  if (confirming)
    return (
      <div className={p.confirm}>
        <p>{question}</p>
        <div>
          <button type="button" className={p.menuItem} onClick={() => setConfirming(false)}>
            {k.cancel}
          </button>
          <button type="button" className={`${p.menuItem} ${p.danger}`} onClick={onDelete}>
            {k.delete}
          </button>
        </div>
      </div>
    );
  return (
    <>
      <button type="button" className={p.menuItem} onClick={onRename}>
        {k.rename}
      </button>
      {colors && (
        <div className={p.swatches} role="group" aria-label={k.color}>
          {(Object.keys(COLORS) as FolderColor[]).map((c) => (
            <button
              key={c}
              type="button"
              aria-label={c}
              aria-pressed={colors.value === c}
              className={p.swatch}
              style={{ "--c": COLORS[c] } as CSSProperties}
              onClick={() => colors.onPick(c)}
            >
              {colors.value === c && <Check size={11} />}
            </button>
          ))}
        </div>
      )}
      <button type="button" className={`${p.menuItem} ${p.danger}`} onClick={() => setConfirming(true)}>
        {k.delete}
      </button>
    </>
  );
}

function ConfirmButton({
  className,
  label,
  question,
  confirm,
  onConfirm,
}: {
  className: string;
  label: string;
  question: string;
  confirm: string;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} type="button" className={className} onClick={() => setOpen((v) => !v)}>
        {label}
      </button>
      {open && (
        <Popover anchor={btn} onClose={() => setOpen(false)} align="right">
          {(close) => (
            <div className={p.confirm}>
              <p>{question}</p>
              <div>
                <button type="button" className={p.menuItem} onClick={close}>
                  {t.projects.cancel}
                </button>
                <button
                  type="button"
                  className={`${p.menuItem} ${p.danger}`}
                  onClick={() => {
                    close();
                    onConfirm();
                  }}
                >
                  {confirm}
                </button>
              </div>
            </div>
          )}
        </Popover>
      )}
    </>
  );
}

// Petit menu posé sous son bouton, hors de la page (jamais rogné).
function Popover({
  anchor,
  onClose,
  align = "left",
  children,
}: {
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  align?: "left" | "right";
  children: (close: () => void) => ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden" });

  useLayoutEffect(() => {
    const r = anchor.current?.getBoundingClientRect();
    const el = box.current;
    if (!r || !el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.min(Math.max(8, align === "right" ? r.right - w : r.left), window.innerWidth - w - 8);
    const below = r.bottom + 6 + h < window.innerHeight - 8;
    setPos({ left, top: below ? r.bottom + 6 : Math.max(8, r.top - 6 - h) });
  }, [anchor, align]);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!box.current?.contains(target) && !anchor.current?.contains(target)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("pointerdown", down);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", onClose);
    };
  }, [anchor, onClose]);

  return createPortal(
    <div ref={box} className={p.popover} style={pos} role="menu">
      {children(onClose)}
    </div>,
    document.body,
  );
}

// Actions ajoutées à la carte d'un rendu : « Ranger dans… », ou, dans la
// corbeille, restaurer et effacer pour de bon.
export function CardActions({ board, item }: { board: Board; item: CreationView }) {
  const { t } = useI18n();
  const k = t.projects;
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  if (!board.data.ready) return null;

  if (item.trashedAt)
    return (
      <>
        <button type="button" title={k.restore} aria-label={k.restore} onClick={() => board.restore([item.id])}>
          <ArchiveRestore size={14} />
        </button>
        <button type="button" title={k.deleteForever} aria-label={k.deleteForever} onClick={() => board.purge([item.id])}>
          <X size={14} />
        </button>
      </>
    );

  const { projects, folders } = board.data;
  const pick = (projectId: string | null, folderId: string | null) => {
    setOpen(false);
    void board.move([item.id], projectId, folderId);
  };
  return (
    <>
      <button ref={btn} type="button" title={k.moveTo} aria-label={k.moveTo} aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <FolderInput size={14} />
      </button>
      {open && (
        <Popover anchor={btn} onClose={() => setOpen(false)} align="right">
          {() => (
            <div className={p.moveList}>
              <span className={p.menuLabel}>{k.moveTo}</span>
              {projects.map((x) => {
                const here = item.projectId === x.id;
                return (
                  <div key={x.id}>
                    <button type="button" className={p.menuItem} onClick={() => pick(x.id, null)}>
                      <ProjectMark name={x.name} />
                      <span>{x.name}</span>
                      {here && !item.folderId && <Check size={13} className={p.menuCheck} />}
                    </button>
                    {folders
                      .filter((f) => f.projectId === x.id)
                      .map((f) => (
                        <button key={f.id} type="button" className={`${p.menuItem} ${p.menuSub}`} onClick={() => pick(x.id, f.id)}>
                          <FolderMark color={f.color} />
                          <span>{f.name}</span>
                          {item.folderId === f.id && <Check size={13} className={p.menuCheck} />}
                        </button>
                      ))}
                  </div>
                );
              })}
              {item.projectId && (
                <button type="button" className={p.menuItem} onClick={() => pick(null, null)}>
                  <House size={14} />
                  <span>{k.noProject}</span>
                </button>
              )}
              <button
                type="button"
                className={`${p.menuItem} ${p.danger}`}
                onClick={() => {
                  setOpen(false);
                  void board.trash([item.id]);
                }}
              >
                <Trash2 size={14} />
                <span>{k.toTrash}</span>
              </button>
            </div>
          )}
        </Popover>
      )}
    </>
  );
}

// Glisser une carte : seulement depuis son pied (la vidéo garde ses
// commandes).
export function dragProps(item: CreationView, board: Board) {
  if (!board.data.ready) return {};
  return {
    draggable: true,
    className: p.handle,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG, item.id);
      e.dataTransfer.effectAllowed = "move";
    },
  };
}

function ProjectMark({ name, big }: { name: string; big?: boolean }) {
  return <span className={big ? p.markBig : p.mark}>{(name.trim()[0] ?? "·").toUpperCase()}</span>;
}

function FolderMark({ color }: { color: FolderColor }) {
  return (
    <svg viewBox="0 0 20 16" className={p.folder} aria-hidden style={{ color: COLORS[color] }}>
      <path d="M1 3a2 2 0 0 1 2-2h4.2l2 2H17a2 2 0 0 1 2 2v1H1z" fill="currentColor" opacity="0.55" />
      <path d="M1 5.5h18V13a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z" fill="currentColor" />
    </svg>
  );
}
