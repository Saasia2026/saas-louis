"use client";

import {
  ArrowLeft,
  Box,
  BrickWall,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Cylinder,
  Loader2,
  Move3d,
  MoveRight,
  PersonStanding,
  Play,
  Plug,
  Plus,
  Rotate3d,
  Scale3d,
  Square,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { Dropdown } from "@/app/dropdown";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { ModelFamily, ModelField } from "@/lib/model-rules";
import type { CreationView } from "../../create/actions";
import { Result } from "../../create/creator";
import { ModelLogo } from "../../create/model-logo";
import { ACCEPT, useCreation, type MediaField } from "../../create/use-creation";
import cs from "../../create/creator.module.css";
import { BlockingEngine, type Mode, type Phase, type View } from "./engine";
import { canFilm } from "./record";
import {
  COLORS,
  defaultBlocking,
  KINDS,
  loadBlocking,
  MAX_SECONDS,
  MIN_SECONDS,
  newId,
  place,
  POSES,
  RATIOS,
  saveBlocking,
  type Blocking,
  type Item,
  type Kind,
} from "./scene";
import s from "./blocking.module.css";

const KIND_ICONS: Record<Kind, LucideIcon> = {
  person: PersonStanding,
  box: Box,
  sphere: Circle,
  cylinder: Cylinder,
  wall: BrickWall,
};
const MODES: { id: Mode; icon: LucideIcon }[] = [
  { id: "translate", icon: Move3d },
  { id: "rotate", icon: Rotate3d },
  { id: "scale", icon: Scale3d },
];
// Réglés d'après la maquette : jamais montrés.
const AUTO_FIELDS = ["duration", "aspect_ratio"];

export function BlockingStudio({
  families,
  initial,
  userId,
  credits,
}: {
  families: ModelFamily[];
  initial: CreationView[];
  userId: string;
  credits: number;
}) {
  const { t } = useI18n();
  const b = t.blocking;
  const c = t.create;

  // Page rendue dans le navigateur seulement (voir blocking-client.tsx) : la
  // maquette gardée se relit dès le départ.
  const [blocking, setBlocking] = useState<Blocking>(loadBlocking);
  const [selected, setSelected] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>("a");
  const [view, setView] = useState<View>("free");
  const [mode, setMode] = useState<Mode>("translate");
  const [playing, setPlaying] = useState(false);
  const [filming, setFilming] = useState<number | null>(null);
  const [filmError, setFilmError] = useState<string | null>(null);
  const [clip, setClip] = useState<{ file: File; url: string } | null>(null);
  const [step, setStep] = useState<"scene" | "render">("scene");
  const [tab, setTab] = useState<"scene" | "results">("scene");

  const mount = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const engine = useRef<BlockingEngine | null>(null);
  const phaseRef = useRef(phase);
  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  // Écrit la place d'une forme (ou de la caméra) au début ou à la fin ; la
  // première retouche de la fin part de la place du début.
  const callbacks = useRef({
    onSelect: (id: string | null) => setSelected(id),
    onMoved: (id: string, p: Item["a"]) =>
      setBlocking((cur) => ({
        ...cur,
        items: cur.items.map((i) => (i.id !== id ? i : phaseRef.current === "a" ? { ...i, a: p } : { ...i, b: p })),
      })),
    onCamera: (p: Blocking["cam"]["a"]) =>
      setBlocking((cur) => ({ ...cur, cam: phaseRef.current === "a" ? { ...cur.cam, a: p } : { ...cur.cam, b: p } })),
  });

  // Taille de la zone du viewport : en vue caméra, le cadre prend le format
  // du plan, le plus grand possible.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [rw, rh] = blocking.ratio.split(":").map(Number);
  const shotBox =
    box.w / box.h > rw / rh
      ? { width: Math.floor((box.h * rw) / rh), height: box.h }
      : { width: box.w, height: Math.floor((box.w * rh) / rw) };

  useEffect(() => {
    if (!mount.current) return;
    const e = new BlockingEngine(mount.current, callbacks.current);
    engine.current = e;
    return () => {
      e.dispose();
      engine.current = null;
    };
  }, []);

  useEffect(() => {
    engine.current?.set(blocking, phase);
    saveBlocking(blocking);
  }, [blocking, phase]);
  useEffect(() => engine.current?.select(selected), [selected, blocking]);
  useEffect(() => engine.current?.setMode(mode), [mode]);
  useEffect(() => engine.current?.setView(view), [view]);

  const item = blocking.items.find((i) => i.id === selected) ?? null;

  function update(id: string, patch: Partial<Item>) {
    setBlocking((cur) => ({ ...cur, items: cur.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  }

  function add(kind: Kind) {
    const n = blocking.items.length;
    const x = ((n % 5) - 2) * 1.2;
    const next: Item = {
      id: newId(),
      kind,
      color: kind === "person" ? COLORS[2 + (blocking.items.filter((i) => i.kind === "person").length % 4)] : COLORS[0],
      pose: "stand",
      a: place([x, 0, kind === "wall" ? -3 : 0]),
      b: null,
    };
    setBlocking((cur) => ({ ...cur, items: [...cur.items, next] }));
    setSelected(next.id);
  }

  function duplicate(source: Item) {
    const shift = (p: Item["a"]) => ({ ...p, p: [p.p[0] + 1, p.p[1], p.p[2]] as Item["a"]["p"] });
    const next = { ...source, id: newId(), a: shift(source.a), b: source.b ? shift(source.b) : null };
    setBlocking((cur) => ({ ...cur, items: [...cur.items, next] }));
    setSelected(next.id);
  }

  function removeItem(id: string) {
    setBlocking((cur) => ({ ...cur, items: cur.items.filter((i) => i.id !== id) }));
    setSelected(null);
  }

  // Suppr ou retour arrière : retire la forme choisie (hors champs de saisie).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (!selected || /INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable) return;
      if (e.key === "Delete" || e.key === "Backspace") removeItem(selected);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  const names = useMemo(() => {
    const count: Partial<Record<Kind, number>> = {};
    return new Map(
      blocking.items.map((i) => {
        count[i.kind] = (count[i.kind] ?? 0) + 1;
        return [i.id, `${b.kinds[i.kind]} ${count[i.kind]}`];
      }),
    );
  }, [blocking.items, b.kinds]);

  function togglePlay() {
    const e = engine.current;
    if (!e) return;
    if (playing) return e.stop();
    setPlaying(true);
    e.play(() => setPlaying(false));
  }

  // Rendu : la maquette filmée part dans le champ vidéo du modèle choisi.
  const creation = useCreation({ families, initial, userId });
  const { family, model, params, setParams, media, uploading, addFiles, removeFile } = creation;
  const videoField = model?.fields.find(
    (f): f is MediaField => f.kind === "media" && f.media === "video" && Boolean(f.required),
  );
  const imageField = model?.fields.find((f): f is MediaField => f.kind === "media" && f.media === "image");

  async function shoot() {
    const e = engine.current;
    if (!e || filming !== null) return;
    setFilmError(null);
    if (!(await canFilm(blocking.ratio))) return setFilmError(b.unsupported);
    setFilming(0);
    setPlaying(false);
    try {
      const file = await e.film((share) => setFilming(Math.round(share * 100)));
      if (clip) URL.revokeObjectURL(clip.url);
      if (videoField && media[videoField.key]?.length) removeFile(videoField.key, 0);
      setClip({ file, url: URL.createObjectURL(file) });
      setStep("render");
      if (!params.prompt?.trim()) setParams((p) => ({ ...p, prompt: b.promptStart }));
    } catch {
      setFilmError(b.filmFailed);
    } finally {
      setFilming(null);
    }
  }

  // La maquette filmée suit le modèle choisi (les champs vidéo n'ont pas le
  // même nom d'un modèle à l'autre).
  const videoKey = videoField?.key;
  const hasVideo = videoKey ? Boolean(media[videoKey]?.length) : false;
  const uploadingVideo = videoKey ? Boolean(uploading[videoKey]) : false;
  useEffect(() => {
    if (clip && videoField && !hasVideo && !uploadingVideo) void addFiles(videoField, [clip.file]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clip, videoKey, hasVideo]);

  // Durée et format du modèle : ceux de la maquette.
  useEffect(() => {
    if (!model) return;
    setParams((p) => {
      const next = { ...p };
      for (const f of model.fields) {
        if (f.key === "duration" && f.kind === "int")
          next.duration = String(Math.min(f.max, Math.max(f.min, blocking.seconds)));
        if (f.key === "aspect_ratio" && f.kind === "enum" && f.options.includes(blocking.ratio))
          next.aspect_ratio = blocking.ratio;
      }
      return next;
    });
  }, [model, blocking.seconds, blocking.ratio, setParams]);

  const label = (key: string) => (c.fields as Record<string, string>)[key] ?? key.replace(/_/g, " ");
  const settings = (model?.fields ?? []).filter(
    (f) => (f.kind === "enum" || f.kind === "int") && !AUTO_FIELDS.includes(f.key),
  );
  const toggles = (model?.fields ?? []).filter((f): f is Extract<ModelField, { kind: "bool" }> => f.kind === "bool");

  const generate = () => creation.generate(() => setTab("results"));

  return (
    <div className={cs.page}>
      <aside className={cs.aside}>
        <div className={cs.panel}>
          <div className={cs.modeTabs}>
            <Link href="/dashboard/video" className={cs.mode}>
              {c.titles.video}
            </Link>
            <Link href="/dashboard/video/edit" className={cs.mode}>
              {c.titles["video-edit"]}
            </Link>
            <Link href="/dashboard/video/room" className={cs.mode}>
              {t.room.title}
            </Link>
            <span className={cs.modeOn}>{b.title}</span>
          </div>

          {step === "scene" ? (
            <>
              {/* La scène se construit en parlant à son Claude ou ChatGPT,
                  branché par le connecteur (voir /dashboard/connect). */}
              <Link href="/dashboard/connect" className={s.ai}>
                <Plug size={18} className={s.aiIcon} />
                <span className={s.aiBody}>
                  <span className={s.aiTitle}>{b.aiTitle}</span>
                  <span className={s.aiText}>{b.aiText}</span>
                </span>
                <ChevronRight size={16} className={s.aiArrow} />
              </Link>

              <div className={cs.block}>
                <div className={cs.blockHead}>
                  <span>{b.add}</span>
                </div>
                <div className={s.addGrid}>
                  {KINDS.map((k) => {
                    const Icon = KIND_ICONS[k];
                    return (
                      <button key={k} type="button" className={s.addBtn} onClick={() => add(k)}>
                        <Icon size={18} />
                        <span>{b.kinds[k]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className={cs.block}>
                <div className={cs.blockHead}>
                  <span>{b.items}</span>
                </div>
                {blocking.items.length === 0 ? (
                  <p className={s.muted}>{b.noItems}</p>
                ) : (
                  <ul className={s.list}>
                    {blocking.items.map((i) => {
                      const Icon = KIND_ICONS[i.kind];
                      return (
                        <li key={i.id}>
                          <button
                            type="button"
                            className={i.id === selected ? s.rowOn : s.row}
                            onClick={() => setSelected(i.id === selected ? null : i.id)}
                          >
                            <span className={s.dot} style={{ background: i.color }} />
                            <Icon size={15} />
                            <span className={s.rowName}>{names.get(i.id)}</span>
                            {i.b && <MoveRight size={14} className={s.moves} />}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {item && (
                <div className={s.props}>
                  <div className={s.propHead}>{names.get(item.id)}</div>
                  <div className={s.propRow}>
                    <span className={s.propLabel}>{b.color}</span>
                    <div className={s.swatches}>
                      {COLORS.map((col) => (
                        <button
                          key={col}
                          type="button"
                          aria-label={col}
                          className={col === item.color ? s.swatchOn : s.swatch}
                          style={{ background: col }}
                          onClick={() => update(item.id, { color: col })}
                        />
                      ))}
                    </div>
                  </div>
                  {item.kind === "person" && (
                    <div className={s.propCol}>
                      <span className={s.propLabel}>{b.pose}</span>
                      <div className={s.pills}>
                        {POSES.map((p) => (
                          <button
                            key={p}
                            type="button"
                            className={p === item.pose ? s.pillOn : s.pill}
                            onClick={() => update(item.id, { pose: p })}
                          >
                            {b.poses[p]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className={s.actions}>
                    {item.b && (
                      <button type="button" className={s.action} onClick={() => update(item.id, { b: null })}>
                        <Square size={13} />
                        {b.still}
                      </button>
                    )}
                    <button type="button" className={s.action} onClick={() => duplicate(item)}>
                      <Copy size={13} />
                      {b.duplicate}
                    </button>
                    <button type="button" className={s.action} onClick={() => removeItem(item.id)}>
                      <Trash2 size={13} />
                      {b.remove}
                    </button>
                  </div>
                </div>
              )}

              <div className={cs.block}>
                <div className={cs.blockHead}>
                  <span>{b.shot}</span>
                </div>
                <div className={s.shotRow}>
                  <div className={s.pills}>
                    {RATIOS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        className={r === blocking.ratio ? s.pillOn : s.pill}
                        onClick={() => setBlocking((cur) => ({ ...cur, ratio: r }))}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  <Dropdown
                    className={s.duration}
                    label={b.duration}
                    value={String(blocking.seconds)}
                    options={Array.from({ length: MAX_SECONDS - MIN_SECONDS + 1 }, (_, i) => {
                      const n = String(MIN_SECONDS + i);
                      return { value: n, label: fmt(c.seconds, { n }) };
                    })}
                    onChange={(v) => setBlocking((cur) => ({ ...cur, seconds: Number(v) }))}
                  >
                    {() => (
                      <>
                        <span>{fmt(c.seconds, { n: String(blocking.seconds) })}</span>
                        <ChevronDown size={14} />
                      </>
                    )}
                  </Dropdown>
                </div>
                {blocking.cam.b && (
                  <button
                    type="button"
                    className={s.action}
                    onClick={() => setBlocking((cur) => ({ ...cur, cam: { ...cur.cam, b: null } }))}
                  >
                    <Square size={13} />
                    {b.camStill}
                  </button>
                )}
              </div>

              {filmError && <p className={cs.error}>{filmError}</p>}

              <button
                type="button"
                className={`btn-accent ${cs.generate}`}
                disabled={filming !== null || blocking.items.length === 0}
                onClick={() => void shoot()}
              >
                {filming !== null ? <Loader2 size={16} className={cs.spin} /> : null}
                <span>{filming !== null ? fmt(b.filming, { n: String(filming) }) : b.film}</span>
              </button>
              <button
                type="button"
                className={s.reset}
                onClick={() => {
                  if (!window.confirm(b.resetConfirm)) return;
                  setBlocking(defaultBlocking());
                  setSelected(null);
                  setPhase("a");
                }}
              >
                {b.reset}
              </button>
            </>
          ) : (
            <>
              <button type="button" className={s.back} onClick={() => setStep("scene")}>
                <ArrowLeft size={15} />
                {b.back}
              </button>

              {clip && (
                <div className={cs.block}>
                  <div className={cs.blockHead}>
                    <span>{b.clip}</span>
                    {uploadingVideo && <Loader2 size={14} className={cs.spin} />}
                  </div>
                  <video className={s.clip} src={clip.url} muted autoPlay loop playsInline />
                </div>
              )}

              <div className={cs.block}>
                <div className={cs.blockHead}>
                  <span>{b.model}</span>
                </div>
                <div className={s.models}>
                  {families.map((f) => (
                    <button
                      key={f.family}
                      type="button"
                      className={f.family === family?.family ? s.modelOn : s.model}
                      onClick={() => creation.selectModel(f.variants[0])}
                    >
                      <ModelLogo family={f} size={18} />
                      <span>{f.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {imageField && (
                <div className={cs.block}>
                  <div className={cs.blockHead}>
                    <span>{b.photos}</span>
                    <span className={cs.optional}>{c.optional}</span>
                    <span className={cs.count}>
                      {media[imageField.key]?.length ?? 0}/{imageField.max}
                    </span>
                  </div>
                  <div className={cs.thumbs}>
                    {(media[imageField.key] ?? []).map((u, i) => (
                      <div key={u.path} className={cs.thumb}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={u.url} alt="" />
                        <button
                          type="button"
                          className={cs.remove}
                          aria-label={c.remove}
                          onClick={() => removeFile(imageField.key, i)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    ))}
                    {(media[imageField.key]?.length ?? 0) < imageField.max && (
                      <label className={media[imageField.key]?.length ? cs.addTile : cs.drop}>
                        <input
                          type="file"
                          accept={ACCEPT.image}
                          multiple
                          hidden
                          onChange={(e) => {
                            void addFiles(imageField, e.target.files);
                            e.target.value = "";
                          }}
                        />
                        {uploading[imageField.key] ? <Loader2 size={18} className={cs.spin} /> : <Plus size={18} />}
                        <span>{uploading[imageField.key] ? c.uploading : c.add}</span>
                      </label>
                    )}
                  </div>
                </div>
              )}

              <div className={cs.block}>
                <div className={cs.blockHead}>
                  <span>{label("prompt")}</span>
                </div>
                <textarea
                  className={cs.prompt}
                  value={params.prompt ?? ""}
                  placeholder={b.placeholder}
                  maxLength={5000}
                  onChange={(e) => setParams((p) => ({ ...p, prompt: e.target.value }))}
                />
              </div>

              {settings.length > 0 && (
                <div className={cs.settings}>
                  {settings.map((f) => {
                    const options =
                      f.kind === "enum"
                        ? f.options
                        : f.kind === "int"
                          ? Array.from({ length: Math.min(30, f.max - f.min + 1) }, (_, i) => String(f.min + i))
                          : [];
                    const value = params[f.key] ?? "";
                    return (
                      <Dropdown
                        key={f.key}
                        className={cs.setting}
                        label={label(f.key)}
                        value={value}
                        options={options.map((o) => ({ value: o, label: o }))}
                        onChange={(v) => setParams((p) => ({ ...p, [f.key]: v }))}
                      >
                        {() => (
                          <>
                            <span className={cs.settingLabel}>{label(f.key)}</span>
                            <span className={cs.settingValue}>{value || "—"}</span>
                            <ChevronDown size={14} className={cs.caret} />
                          </>
                        )}
                      </Dropdown>
                    );
                  })}
                </div>
              )}

              {toggles.map((f) => (
                <label key={f.key} className={cs.toggle}>
                  <span>{label(f.key)}</span>
                  <input
                    type="checkbox"
                    checked={params[f.key] === "true"}
                    onChange={(e) => setParams((p) => ({ ...p, [f.key]: String(e.target.checked) }))}
                  />
                  <span className={cs.switch} aria-hidden />
                </label>
              ))}

              {creation.error && (
                <p className={cs.error}>
                  {creation.error.text}{" "}
                  {creation.error.topUp && (
                    <Link href="/dashboard/credits" className={cs.errorLink}>
                      {t.shell.nav.credits}
                    </Link>
                  )}
                </p>
              )}

              <button
                type="button"
                className={`btn-accent ${cs.generate}`}
                disabled={creation.pending || creation.busyUpload || creation.missing}
                onClick={generate}
              >
                {creation.pending ? <Loader2 size={16} className={cs.spin} /> : null}
                <span>{c.generate}</span>
                {!creation.empty && <span className={cs.cost}>{creation.cost} cr</span>}
              </button>
              <p className={cs.balance}>{credits} cr</p>
            </>
          )}
        </div>
      </aside>

      <section className={`${cs.canvas} ${s.canvas}`}>
        <div className={s.head}>
          <div className={cs.tabs}>
            <button type="button" className={tab === "scene" ? cs.tabOn : cs.tab} onClick={() => setTab("scene")}>
              {b.tabs.scene}
            </button>
            <button type="button" className={tab === "results" ? cs.tabOn : cs.tab} onClick={() => setTab("results")}>
              {b.tabs.results}
              {creation.items.length > 0 && <span className={s.tabCount}>{creation.items.length}</span>}
            </button>
          </div>
          {tab === "scene" && (
            <div className={s.tools}>
              <div className={s.segment}>
                <button type="button" className={phase === "a" ? s.segOn : s.seg} onClick={() => setPhase("a")}>
                  {b.start}
                </button>
                <button type="button" className={phase === "b" ? s.segOn : s.seg} onClick={() => setPhase("b")}>
                  {b.end}
                </button>
              </div>
              <div className={s.segment}>
                <button type="button" className={view === "free" ? s.segOn : s.seg} onClick={() => setView("free")}>
                  {b.freeView}
                </button>
                <button type="button" className={view === "shot" ? s.segOn : s.seg} onClick={() => setView("shot")}>
                  {b.shotView}
                </button>
              </div>
              <button type="button" className={s.play} onClick={togglePlay} disabled={filming !== null}>
                {playing ? <Square size={14} /> : <Play size={14} />}
                {playing ? b.stop : b.play}
              </button>
            </div>
          )}
        </div>

        <div ref={stage} className={s.stage} hidden={tab !== "scene"}>
          <div
            ref={mount}
            className={view === "shot" || playing ? s.frameShot : s.frameFree}
            style={view === "shot" || playing ? shotBox : undefined}
          />
          {item && !playing && (
            <div className={s.gizmo}>
              {MODES.map(({ id, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  title={b[id === "translate" ? "move" : id]}
                  aria-label={b[id === "translate" ? "move" : id]}
                  className={mode === id ? s.gizmoOn : s.gizmoBtn}
                  onClick={() => setMode(id)}
                >
                  <Icon size={16} />
                </button>
              ))}
            </div>
          )}
          <p className={s.hint}>{view === "shot" ? b.camHint : b.phaseHint}</p>
        </div>

        {tab === "results" &&
          (creation.items.length === 0 ? (
            <p className={cs.empty}>{b.noResults}</p>
          ) : (
            <div className={cs.grid}>
              {creation.items.map((x) => (
                <Result key={x.id} item={x} name={creation.nameOf(x)} onDelete={() => creation.remove(x.id)} />
              ))}
            </div>
          ))}
      </section>
    </div>
  );
}
