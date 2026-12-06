"use client";

import {
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  FastForward,
  Loader2,
  Move,
  Pause,
  Play,
  Plus,
  Scissors,
  Trash2,
  UserRound,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Dropdown } from "@/app/dropdown";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import {
  extendInput,
  extensionPart,
  formatTime,
  replacePieces,
  roomTool,
  ROOM_TOOLS,
  segmentLimits,
  stripTiles,
  type Piece,
  type RoomEdit,
  type RoomToolId,
} from "@/lib/edit-room-rules";
import { cleanParams, modelCredits, type CatalogModel } from "@/lib/model-rules";
import { createClient } from "@/lib/supabase/client";
import { checkCreations, type CreationView } from "../../create/actions";
import { uploadSwapFile } from "../../generate/swap-input";
import { exportRoom, renameRoom, setRoomCuts, startRoomEdit, updateRoomEdit, type RoomView } from "./room-actions";
import s from "./room.module.css";

const ICONS: Record<RoomToolId, LucideIcon> = { swap: UserRound, scene: Wand2, motion: Move, extend: FastForward };
const IMAGE_TYPES = "image/jpeg,image/png,image/webp";
const EXTEND_CHOICES = ["4", "5", "6", "8", "10", "12", "15"];
const ZOOMS = [1, 2, 4, 8, 16];
const STRIP_H = 56;
const LANE_H = 34;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
// Temps au dixième : 00:04.2
const clock = (t: number) => `${formatTime(t)}.${Math.floor((Math.max(0, t) % 1) * 10)}`;

// Les quatre outils, en cartes. Sans montage ouvert, ils ne font que
// présenter ce que la page sait faire.
export function ToolCards({
  value,
  onPick,
  disabled,
}: {
  value?: RoomToolId;
  onPick?: (id: RoomToolId) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className={s.toolGrid}>
      {ROOM_TOOLS.map((tool) => {
        const Icon = ICONS[tool.id];
        return (
          <button
            key={tool.id}
            type="button"
            className={value === tool.id ? s.toolOn : s.toolCard}
            aria-pressed={value === tool.id}
            disabled={disabled}
            onClick={() => onPick?.(tool.id)}
          >
            <span className={s.toolIcon}>
              <Icon size={17} />
            </span>
            <span className={s.toolTitle}>{t.room.tools[tool.id].title}</span>
            <span className={s.toolText}>{t.room.tools[tool.id].text}</span>
          </button>
        );
      })}
    </div>
  );
}

export function RoomEditor({
  room,
  models,
  credits,
  userId,
  modeTabs,
  tabs,
  onRenamed,
}: {
  room: RoomView;
  models: CatalogModel[];
  credits: number;
  userId: string;
  modeTabs: ReactNode;
  tabs: ReactNode;
  onRenamed: (name: string) => void;
}) {
  const { t } = useI18n();
  const r = t.room;
  const c = t.create;
  const router = useRouter();
  const S = room.seconds;

  // Outil, modèle, réglages et consigne.
  const [tool, setTool] = useState<RoomToolId>("swap");
  const toolDef = roomTool(tool) ?? ROOM_TOOLS[0];
  const [picked, setPicked] = useState<Partial<Record<RoomToolId, string>>>({});
  const model =
    models.find((m) => m.id === (picked[tool] ?? toolDef.models[0])) ?? models.find((m) => toolDef.models.includes(m.id));
  const [settings, setSettings] = useState<Record<string, string>>({ resolution: "720p", mode: "pro", duration: "5" });
  const [prompts, setPrompts] = useState<Partial<Record<RoomToolId, string>>>({});
  const prompt = prompts[tool] ?? "";
  const [photo, setPhoto] = useState<{ path: string; url: string } | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState<{ text: string; topUp?: boolean } | null>(null);
  const [pending, startTransition] = useTransition();

  // Timeline et lecture.
  const [cuts, setCuts] = useState(room.cuts);
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null);
  const [edits, setEdits] = useState(room.edits);
  const [creations, setCreations] = useState(() => new Map(room.creations.map((x) => [x.id, x])));
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [mode, setMode] = useState<"final" | "original">("final");
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [name, setName] = useState(room.name);
  const [exporting, setExporting] = useState<"idle" | "busy" | "failed">("idle");
  const [exportUrl, setExportUrl] = useState<string | null>(null);

  const statusOf = (e: RoomEdit): CreationView["status"] => creations.get(e.creationId)?.status ?? "processing";
  const urlOf = (e: RoomEdit) => creations.get(e.creationId)?.urls[0];
  const isReady = (e: RoomEdit) => statusOf(e) === "ready" && Boolean(urlOf(e));

  // Montage final : passages remplacés et suite à la fin.
  const replaceReady = edits.filter((e) => e.visible && roomTool(e.tool)?.kind === "replace" && isReady(e));
  const pieces = replacePieces(S, replaceReady);
  const extEdit = [...edits].reverse().find((e) => e.tool === "extend" && e.visible && statusOf(e) !== "failed");
  const extReady = extEdit && isReady(extEdit) ? extEdit : undefined;
  const extDuration = extReady ? durations[extReady.id] : undefined;
  const extPart = extReady && extDuration ? extensionPart(extDuration, extReady) : null;
  const extLen = extEdit ? (extPart?.length ?? extEdit.seconds ?? 5) : 0;
  const total = S + extLen;
  const playEnd = mode === "final" && extPart ? S + extPart.length : S;

  // Passage envoyé au modèle.
  const limits = model ? segmentLimits(model.id) : { min: 2, max: 15 };
  const passage =
    toolDef.kind === "extend"
      ? extendInput(S)
      : selection
        ? { start: selection.start, end: Math.min(selection.end, selection.start + limits.max) }
        : null;
  const passageLen = passage ? passage.end - passage.start : 0;
  const clamped = toolDef.kind !== "extend" && selection !== null && selection.end - selection.start > limits.max + 0.01;
  const tooShort = toolDef.kind !== "extend" && passage !== null && passageLen < limits.min - 0.01;

  const params = model
    ? cleanParams(model, {
        ...settings,
        prompt: "-",
        generate_audio: toolDef.kind === "extend" ? "true" : "false",
        keep_original_sound: "yes",
        character_orientation: "video",
      })
    : {};
  const cost = model && passage ? modelCredits(model, params, { inputSeconds: passageLen, hasVideoInput: true }) : 0;
  const needPhoto = toolDef.image === "required" && !photo;
  const needPrompt = toolDef.prompt === "required" && !prompt.trim();
  const canGenerate = Boolean(model && passage && !tooShort && !needPhoto && !needPrompt && !photoBusy && !pending);

  function generate() {
    if (!canGenerate || !model || !passage) return;
    setError(null);
    startTransition(async () => {
      const res = await startRoomEdit({
        roomId: room.id,
        tool,
        model: model.id,
        start: passage.start,
        end: passage.end,
        prompt,
        imagePath: toolDef.image !== "none" ? photo?.path : undefined,
        settings,
      });
      if (!res.ok) {
        const text =
          res.error === "credits"
            ? fmt(c.errors.credits, { n: res.need ?? cost })
            : res.error === "too_long"
              ? r.errors.segment_long
              : res.error === "too_short"
                ? r.errors.segment_short
                : c.errors[res.error];
        setError({ text, topUp: res.error === "credits" });
        return;
      }
      setEdits((list) => [...list, res.edit]);
      setCreations((m) => new Map(m).set(res.creation.id, res.creation));
      setExportUrl(null);
      router.refresh(); // solde à jour dans l'en-tête
    });
  }

  // Suivi des modifications en cours, toutes les 5 s.
  const runningKey = edits
    .filter((e) => statusOf(e) === "pending" || statusOf(e) === "processing")
    .map((e) => e.creationId)
    .join(",");
  useEffect(() => {
    if (!runningKey) return;
    const timer = setInterval(async () => {
      const fresh = await checkCreations(runningKey.split(","));
      if (!fresh.length) return;
      setCreations((m) => {
        const next = new Map(m);
        for (const f of fresh) next.set(f.id, f);
        return next;
      });
      if (fresh.some((f) => f.status === "failed")) router.refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [runningKey, router]);

  async function addPhoto(file: File | undefined) {
    if (!file) return;
    setPhotoBusy(true);
    setError(null);
    const path = await uploadSwapFile(createClient(), userId, file);
    setPhotoBusy(false);
    if (!path) return setError({ text: c.errors.upload });
    setPhoto({ path, url: URL.createObjectURL(file) });
  }

  // Coupes : enregistrées un instant après le dernier changement.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  function changeCuts(next: number[]) {
    const clean = [...new Set(next.map((x) => Math.round(x * 100) / 100))]
      .filter((x) => x > 0.1 && x < S - 0.1)
      .sort((a, b) => a - b);
    setCuts(clean);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void setRoomCuts(room.id, clean), 600);
  }
  function cutHere() {
    if (time <= 0.1 || time >= S - 0.1 || cuts.some((x) => Math.abs(x - time) < 0.1)) return;
    changeCuts([...cuts, time]);
  }
  function pickShot(at: number) {
    if (at >= S) return;
    const bounds = [0, ...cuts, S];
    const i = Math.max(0, bounds.findIndex((b) => b > at) - 1);
    setSelection({ start: bounds[i], end: bounds[i + 1] });
    seek(bounds[i]);
  }

  async function toggleEdit(e: RoomEdit) {
    setEdits((list) => list.map((x) => (x.id === e.id ? { ...x, visible: !x.visible } : x)));
    setExportUrl(null);
    await updateRoomEdit(room.id, e.id, { visible: !e.visible });
  }
  async function removeEdit(e: RoomEdit) {
    setEdits((list) => list.filter((x) => x.id !== e.id));
    setExportUrl(null);
    await updateRoomEdit(room.id, e.id, { remove: true });
  }
  function focusEdit(e: RoomEdit) {
    setMode("final");
    if (roomTool(e.tool)?.kind === "extend") {
      seek(S);
      return;
    }
    setSelection({ start: e.start, end: e.end });
    seek(e.start);
  }

  async function rename() {
    const clean = name.replace(/\s+/g, " ").trim();
    if (clean === room.name) return;
    if (await renameRoom(room.id, clean)) onRenamed(clean);
  }

  async function doExport() {
    setExporting("busy");
    const res = await exportRoom(room.id);
    if (!res.ok) return setExporting("failed");
    setExporting("idle");
    setExportUrl(res.url);
    const a = document.createElement("a");
    a.href = res.url;
    a.click();
  }

  // ——— Lecture : la vidéo d'origine donne l'horloge, chaque rendu prêt se
  // pose par-dessus sur son passage ; la suite prend le relais à la fin.
  const mainRef = useRef<HTMLVideoElement>(null);
  const layers = useRef(new Map<string, HTMLVideoElement>());
  const phase = useRef<"source" | "ext">("source");
  const [active, setActive] = useState<string | null>(null);
  const engine = useRef<{ pieces: Piece[]; extId: string | null; extPart: typeof extPart; mode: typeof mode }>({
    pieces: [],
    extId: null,
    extPart: null,
    mode: "final",
  });
  useLayoutEffect(() => {
    engine.current = { pieces, extId: extPart && extReady ? extReady.id : null, extPart, mode };
  });

  function syncLayers(at: number, play: boolean) {
    const { pieces: list, extId, extPart: part, mode: m } = engine.current;
    let want: string | null = null;
    let local = 0;
    if (m === "final") {
      if (at >= S - 0.001 && extId && part) {
        want = extId;
        local = part.offset + Math.min(at - S, part.length);
      } else {
        const p = list.find((x) => x.src === "edit" && at >= x.from && at < x.to);
        if (p && p.src === "edit") {
          want = p.editId;
          local = p.offset + (at - p.from);
        }
      }
    }
    for (const [id, el] of layers.current) {
      if (id !== want) {
        if (!el.paused) el.pause();
        continue;
      }
      el.muted = id !== extId;
      const target = Math.min(local, Number.isFinite(el.duration) ? Math.max(0, el.duration - 0.05) : local);
      if (Math.abs(el.currentTime - target) > (play ? 0.25 : 0.04)) el.currentTime = target;
      if (play && el.paused && target < (el.duration || Infinity) - 0.06) void el.play().catch(() => {});
      if (!play && !el.paused) el.pause();
    }
    setActive((cur) => (cur === want ? cur : want));
  }

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const main = mainRef.current;
      if (!main) return;
      const { extId, extPart: part, mode: m } = engine.current;
      let at: number;
      if (phase.current === "source") {
        at = main.currentTime;
        if (main.ended || at >= S - 0.04) {
          if (m === "final" && extId && part) {
            phase.current = "ext";
            main.pause();
            at = S;
          } else {
            main.pause();
            setPlaying(false);
            setTime(S);
            syncLayers(S, false);
            return;
          }
        }
      } else {
        const el = extId ? layers.current.get(extId) : undefined;
        if (!el || !part) {
          setPlaying(false);
          return;
        }
        at = S + Math.max(0, el.currentTime - part.offset);
        if (el.ended || at >= S + part.length - 0.04) {
          el.pause();
          setPlaying(false);
          setTime(S + part.length);
          return;
        }
      }
      setTime(at);
      syncLayers(at, true);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, S]);

  // Mode, modifications prêtes ou visibles changés : l'image affichée suit.
  const layerKey = `${mode}|${pieces.map((p) => (p.src === "edit" ? p.editId : "s")).join(",")}|${extPart?.offset ?? ""}`;
  useEffect(() => {
    syncLayers(time, playing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerKey]);

  function seek(at: number) {
    const end = engine.current.mode === "final" && engine.current.extPart ? S + engine.current.extPart.length : S;
    const target = clamp(at, 0, end);
    setTime(target);
    const main = mainRef.current;
    if (target < S) {
      phase.current = "source";
      if (main) main.currentTime = target;
      if (playing && main?.paused) void main.play().catch(() => {});
    } else {
      phase.current = "ext";
      if (main) {
        main.pause();
        main.currentTime = Math.max(0, S - 0.05);
      }
    }
    syncLayers(target, playing);
  }

  function play() {
    const main = mainRef.current;
    if (!main) return;
    let at = time;
    if (at >= playEnd - 0.05) at = 0;
    setTime(at);
    if (at < S) {
      phase.current = "source";
      main.currentTime = at;
      void main.play().catch(() => {});
    } else {
      phase.current = "ext";
    }
    syncLayers(at, true);
    setPlaying(true);
  }
  function pause() {
    mainRef.current?.pause();
    for (const el of layers.current.values()) el.pause();
    setPlaying(false);
  }
  const toggle = () => (playing ? pause() : play());

  // Barre d'espace : lecture / pause (hors des champs de saisie).
  const toggleRef = useRef(toggle);
  useLayoutEffect(() => {
    toggleRef.current = toggle;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.code !== "Space" || el?.closest("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      toggleRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function pickTool(id: RoomToolId) {
    setTool(id);
    setError(null);
  }

  const visibleLayers = edits.filter(
    (e) => e.visible && isReady(e) && (roomTool(e.tool)?.kind === "replace" || e.id === extReady?.id),
  );
  const modelSettings = model
    ? model.fields.filter(
        (f): f is Extract<CatalogModel["fields"][number], { kind: "enum" }> =>
          f.kind === "enum" && (f.key === "resolution" || f.key === "mode"),
      )
    : [];

  return (
    <div className={s.page}>
      <aside className={s.aside}>
        <div className={s.panel}>
          {modeTabs}
          <ToolCards value={tool} onPick={pickTool} />

          <div className={s.block}>
            <div className={s.blockHead}>
              <span>{r.passage}</span>
              {passage && <span className={s.count}>{passageLen.toFixed(1)} s</span>}
            </div>
            <div className={passage ? s.passage : `${s.passage} ${s.passageEmpty}`}>
              {passage ? (
                <>
                  <span>{clock(passage.start)}</span>
                  <span className={s.passageArrow} aria-hidden>
                    →
                  </span>
                  <span>{clock(passage.end)}</span>
                </>
              ) : (
                <span>{r.passageHint}</span>
              )}
            </div>
            {toolDef.kind === "extend" ? (
              <p className={s.note}>{fmt(r.passageExtend, { n: Math.round(passageLen) })}</p>
            ) : clamped ? (
              <p className={s.note}>{fmt(r.clamped, { n: limits.max })}</p>
            ) : tooShort ? (
              <p className={s.noteWarn}>{fmt(r.tooShort, { n: limits.min })}</p>
            ) : null}
          </div>

          {toolDef.image !== "none" && (
            <div className={s.block}>
              <div className={s.blockHead}>
                <span>{tool === "swap" || tool === "motion" ? r.photo : r.reference}</span>
                {toolDef.image === "optional" && <span className={s.optional}>{c.optional}</span>}
              </div>
              {photo ? (
                <div className={s.photo}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo.url} alt="" />
                  <button type="button" className={s.photoRemove} aria-label={c.remove} onClick={() => setPhoto(null)}>
                    <X size={12} />
                  </button>
                </div>
              ) : (
                <label className={s.drop}>
                  <input
                    type="file"
                    accept={IMAGE_TYPES}
                    hidden
                    onChange={(e) => {
                      void addPhoto(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                  {photoBusy ? <Loader2 size={18} className={s.spin} /> : <Plus size={18} />}
                  <span>{photoBusy ? c.uploading : r.addPhoto}</span>
                </label>
              )}
            </div>
          )}

          <div className={s.block}>
            <div className={s.blockHead}>
              <span>{r.prompt}</span>
              {toolDef.prompt === "optional" && <span className={s.optional}>{c.optional}</span>}
            </div>
            <textarea
              className={s.prompt}
              value={prompt}
              placeholder={r.placeholders[tool]}
              maxLength={2000}
              onChange={(e) => setPrompts((p) => ({ ...p, [tool]: e.target.value }))}
            />
          </div>

          {model && (
            <div className={s.settings}>
              {toolDef.models.length > 1 && (
                <Dropdown
                  className={s.setting}
                  label={r.model}
                  value={model.id}
                  options={toolDef.models.map((id) => ({ value: id, label: models.find((m) => m.id === id)?.name ?? id }))}
                  onChange={(v) => setPicked((p) => ({ ...p, [tool]: v }))}
                >
                  {(sel) => (
                    <>
                      <span className={s.settingLabel}>{r.model}</span>
                      <span className={s.settingValue}>{sel?.label ?? model.name}</span>
                      <ChevronDown size={14} className={s.caret} />
                    </>
                  )}
                </Dropdown>
              )}
              {modelSettings.map((f) => (
                <Dropdown
                  key={f.key}
                  className={s.setting}
                  label={(c.fields as Record<string, string>)[f.key] ?? f.key}
                  value={params[f.key] ?? ""}
                  options={f.options.map((o) => ({ value: o, label: o }))}
                  onChange={(v) => setSettings((p) => ({ ...p, [f.key]: v }))}
                >
                  {(sel) => (
                    <>
                      <span className={s.settingLabel}>{(c.fields as Record<string, string>)[f.key] ?? f.key}</span>
                      <span className={s.settingValue}>{sel?.label ?? "—"}</span>
                      <ChevronDown size={14} className={s.caret} />
                    </>
                  )}
                </Dropdown>
              ))}
              {toolDef.kind === "extend" && (
                <Dropdown
                  className={s.setting}
                  label={r.added}
                  value={params.duration ?? "5"}
                  options={EXTEND_CHOICES.map((o) => ({ value: o, label: fmt(c.seconds, { n: o }) }))}
                  onChange={(v) => setSettings((p) => ({ ...p, duration: v }))}
                >
                  {(sel) => (
                    <>
                      <span className={s.settingLabel}>{r.added}</span>
                      <span className={s.settingValue}>{sel?.label ?? "—"}</span>
                      <ChevronDown size={14} className={s.caret} />
                    </>
                  )}
                </Dropdown>
              )}
            </div>
          )}

          {error && (
            <p className={s.error}>
              {error.text}{" "}
              {error.topUp && (
                <Link href="/dashboard/credits" className={s.errorLink}>
                  {t.shell.nav.credits}
                </Link>
              )}
            </p>
          )}

          <button type="button" className={`btn-accent ${s.generate}`} disabled={!canGenerate} onClick={generate}>
            {pending ? <Loader2 size={16} className={s.spin} /> : null}
            <span>{r.generate}</span>
            {passage && <span className={s.cost}>{cost} cr</span>}
          </button>
          <p className={s.balance}>{credits} cr</p>
        </div>
      </aside>

      <section className={`${s.canvas} ${s.editorCanvas}`}>
        <div className={s.canvasHead}>
          {tabs}
          <input
            className={s.name}
            value={name}
            placeholder={r.untitled}
            maxLength={100}
            aria-label={r.untitled}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void rename()}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
          <div className={s.headRight}>
            {exportUrl ? (
              <a className={s.exportBtn} href={exportUrl}>
                <Download size={15} />
                {r.download}
              </a>
            ) : (
              <button
                type="button"
                className={s.exportBtn}
                disabled={exporting === "busy"}
                title={r.exportHint}
                onClick={() => void doExport()}
              >
                {exporting === "busy" ? <Loader2 size={15} className={s.spin} /> : <Download size={15} />}
                {exporting === "busy" ? r.exporting : r.export}
              </button>
            )}
          </div>
        </div>
        {exporting === "failed" && <p className={s.error}>{r.exportFailed}</p>}

        <div className={s.player} style={{ aspectRatio: `${room.width} / ${room.height}` }} onClick={toggle}>
          <video
            ref={mainRef}
            className={s.layerBase}
            src={room.sourceUrl}
            poster={room.posterUrl ?? undefined}
            playsInline
            preload="auto"
          />
          {visibleLayers.map((e) => (
            <video
              key={e.id}
              ref={(el) => {
                if (!el) {
                  layers.current.delete(e.id);
                  return;
                }
                layers.current.set(e.id, el);
                // Durée déjà lue avant que la page ne réponde : relevée ici.
                if (el.readyState >= 1 && Number.isFinite(el.duration)) {
                  const d = el.duration;
                  queueMicrotask(() => setDurations((m) => (m[e.id] === d ? m : { ...m, [e.id]: d })));
                }
              }}
              className={active === e.id ? s.layerOn : s.layer}
              src={urlOf(e)}
              playsInline
              muted
              preload="auto"
              onLoadedMetadata={(ev) => {
                const d = ev.currentTarget.duration;
                if (Number.isFinite(d)) setDurations((m) => (m[e.id] === d ? m : { ...m, [e.id]: d }));
              }}
            />
          ))}
          <div className={s.viewSwitch} onClick={(e) => e.stopPropagation()}>
            <button type="button" className={mode === "final" ? s.viewOn : s.view} onClick={() => setMode("final")}>
              {r.final}
            </button>
            <button type="button" className={mode === "original" ? s.viewOn : s.view} onClick={() => setMode("original")}>
              {r.original}
            </button>
          </div>
          {!playing && (
            <span className={s.bigPlay} aria-hidden>
              <Play size={22} fill="currentColor" />
            </span>
          )}
        </div>

        <div className={s.transport}>
          <button type="button" className={s.playBtn} aria-label={playing ? r.pause : r.play} onClick={toggle}>
            {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
          </button>
          <span className={s.clock}>
            <span className={s.clockNow}>{clock(time)}</span>
            <span className={s.clockSep}>/</span>
            {clock(playEnd)}
          </span>
          <span className={s.shots}>{fmt(r.shots, { n: cuts.length + 1 })}</span>
          <div className={s.transportRight}>
            <button type="button" className={s.ghostBtn} onClick={cutHere} disabled={time <= 0.1 || time >= S - 0.1}>
              <Scissors size={14} />
              <span>{r.cutHere}</span>
            </button>
            <div className={s.zoom}>
              <button
                type="button"
                aria-label={r.zoomOut}
                disabled={zoom <= ZOOMS[0]}
                onClick={() => setZoom((z) => ZOOMS[Math.max(0, ZOOMS.indexOf(z) - 1)])}
              >
                <ZoomOut size={15} />
              </button>
              <button
                type="button"
                aria-label={r.zoomIn}
                disabled={zoom >= ZOOMS[ZOOMS.length - 1]}
                onClick={() => setZoom((z) => ZOOMS[Math.min(ZOOMS.length - 1, ZOOMS.indexOf(z) + 1)])}
              >
                <ZoomIn size={15} />
              </button>
            </div>
          </div>
        </div>

        <Timeline
          seconds={S}
          total={total}
          aspect={room.width / room.height}
          stripUrl={room.stripUrl}
          cuts={cuts}
          passage={passage}
          extendMode={toolDef.kind === "extend"}
          edits={edits}
          extId={extEdit?.id ?? null}
          extLen={extLen}
          time={time}
          playing={playing}
          zoom={zoom}
          statusOf={statusOf}
          onSeek={seek}
          onSelect={(a, b) => setSelection({ start: a, end: b })}
          onPickShot={pickShot}
          onRemoveCut={(x) => changeCuts(cuts.filter((y) => y !== x))}
          onFocusEdit={focusEdit}
          onToggleEdit={(e) => void toggleEdit(e)}
          onRemoveEdit={(e) => void removeEdit(e)}
        />
      </section>
    </div>
  );
}

// ——— Timeline : règle, bande d'aperçu avec ses plans, passage choisi et
// modifications posées dessus (une ligne par chevauchement).
function Timeline({
  seconds: S,
  total,
  aspect,
  stripUrl,
  cuts,
  passage,
  extendMode,
  edits,
  extId,
  extLen,
  time,
  playing,
  zoom,
  statusOf,
  onSeek,
  onSelect,
  onPickShot,
  onRemoveCut,
  onFocusEdit,
  onToggleEdit,
  onRemoveEdit,
}: {
  seconds: number;
  total: number;
  aspect: number;
  stripUrl: string | null;
  cuts: number[];
  passage: { start: number; end: number } | null;
  extendMode: boolean;
  edits: RoomEdit[];
  extId: string | null;
  extLen: number;
  time: number;
  playing: boolean;
  zoom: number;
  statusOf: (e: RoomEdit) => CreationView["status"];
  onSeek: (t: number) => void;
  onSelect: (a: number, b: number) => void;
  onPickShot: (t: number) => void;
  onRemoveCut: (t: number) => void;
  onFocusEdit: (e: RoomEdit) => void;
  onToggleEdit: (e: RoomEdit) => void;
  onRemoveEdit: (e: RoomEdit) => void;
}) {
  const { t } = useI18n();
  const r = t.room;
  const scroller = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pps = width > 0 ? width / total : 0;
  const x = (at: number) => at * pps;
  const toTime = (clientX: number) => {
    const rect = track.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return clamp(((clientX - rect.left) / rect.width) * total, 0, total);
  };

  // La tête de lecture reste visible pendant la lecture et après un zoom.
  useEffect(() => {
    const sc = scroller.current;
    if (!sc || zoom === 1) return;
    const px = time * pps;
    if (px < sc.scrollLeft + 24 || px > sc.scrollLeft + sc.clientWidth - 48) {
      sc.scrollLeft = Math.max(0, px - sc.clientWidth * (playing ? 0.15 : 0.5));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.floor(time * 4), zoom, pps]);

  // Règle : un repère toutes les N secondes, au moins ~64 px d'écart.
  const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120].find((st) => st * pps >= 64) ?? 300;
  const ticks: number[] = [];
  if (pps > 0) for (let at = 0; at <= total + 1e-6 && ticks.length < 400; at += step) ticks.push(at);

  // Bande d'aperçu : cases à la hauteur de la piste, chacune prise dans la
  // planche à l'instant qu'elle couvre.
  const tiles = stripTiles(S);
  const tileW = STRIP_H * aspect;
  const sourceW = S * pps;
  const frames: { left: number; w: number; idx: number }[] = [];
  if (stripUrl && pps > 0) {
    for (let left = 0; left < sourceW && frames.length < 600; left += tileW) {
      const mid = Math.min(S - 0.01, (left + tileW / 2) / pps);
      frames.push({ left, w: Math.min(tileW, sourceW - left), idx: Math.min(tiles - 1, Math.floor((mid / S) * tiles)) });
    }
  }

  // Glisser sur la bande (souris) : un passage ; un clic ou un toucher : le
  // plan entier.
  const press = useRef<{ x: number; at: number; drag: boolean; touch: boolean } | null>(null);
  function stripDown(e: ReactPointerEvent<HTMLDivElement>) {
    const touch = e.pointerType !== "mouse";
    press.current = { x: e.clientX, at: Math.min(S, toTime(e.clientX)), drag: false, touch };
    if (!touch) e.currentTarget.setPointerCapture(e.pointerId);
  }
  function stripMove(e: ReactPointerEvent<HTMLDivElement>) {
    const p = press.current;
    if (!p || p.touch) return;
    if (!p.drag && Math.abs(e.clientX - p.x) < 4) return;
    p.drag = true;
    const at = Math.min(S, toTime(e.clientX));
    onSelect(Math.min(p.at, at), Math.max(p.at, at));
  }
  function stripUp(e: ReactPointerEvent<HTMLDivElement>) {
    const p = press.current;
    press.current = null;
    if (!p) return;
    if (!p.drag && Math.abs(e.clientX - p.x) < 8) onPickShot(p.at);
  }

  // Poignées du passage.
  const handle = useRef<"start" | "end" | null>(null);
  function handleDown(which: "start" | "end", e: ReactPointerEvent<HTMLSpanElement>) {
    e.stopPropagation();
    handle.current = which;
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function handleMove(e: ReactPointerEvent<HTMLSpanElement>) {
    if (!handle.current || !passage) return;
    const at = Math.min(S, toTime(e.clientX));
    if (handle.current === "start") onSelect(Math.min(at, passage.end - 0.2), passage.end);
    else onSelect(passage.start, Math.max(at, passage.start + 0.2));
  }

  // Règle : clic ou glissé pour déplacer la tête de lecture.
  const scrubbing = useRef(false);

  // Lignes des modifications : la suite se pose après la fin du clip.
  const blocks = edits.map((e) => {
    const ext = roomTool(e.tool)?.kind === "extend";
    const a = ext ? S : e.start;
    const b = ext ? S + (e.id === extId ? extLen : (e.seconds ?? 5)) : e.end;
    return { e, a, b };
  });
  const laneEnds: number[] = [];
  const placed = [...blocks]
    .sort((p, q) => p.a - q.a)
    .map((blk) => {
      let lane = laneEnds.findIndex((end) => end <= blk.a + 0.01);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = blk.b;
      return { ...blk, lane };
    });
  const lanes = Math.max(1, laneEnds.length);

  return (
    <div ref={scroller} className={s.timeline}>
      <div ref={track} className={s.track} style={{ width: `${zoom * 100}%` }}>
        <div
          className={s.ruler}
          onPointerDown={(e) => {
            scrubbing.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            onSeek(toTime(e.clientX));
          }}
          onPointerMove={(e) => scrubbing.current && onSeek(toTime(e.clientX))}
          onPointerUp={() => (scrubbing.current = false)}
          onPointerCancel={() => (scrubbing.current = false)}
        >
          {ticks.map((at) => (
            <span key={at} className={s.tick} style={{ left: x(at) }}>
              {formatTime(at)}
            </span>
          ))}
        </div>

        <div className={s.stripRow} style={{ height: STRIP_H }}>
          <div
            className={s.strip}
            style={{ width: sourceW }}
            onPointerDown={stripDown}
            onPointerMove={stripMove}
            onPointerUp={stripUp}
            onPointerCancel={() => (press.current = null)}
          >
            {frames.map((f) => (
              <span
                key={f.left}
                className={s.frame}
                style={{
                  left: f.left,
                  width: f.w,
                  backgroundImage: `url(${stripUrl})`,
                  backgroundSize: `${tiles * tileW}px ${STRIP_H}px`,
                  backgroundPosition: `${-f.idx * tileW}px 0`,
                }}
              />
            ))}
            {cuts.map((at) => (
              <button
                key={at}
                type="button"
                className={s.cut}
                style={{ left: x(at) }}
                title={r.removeCut}
                aria-label={r.removeCut}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveCut(at);
                }}
              >
                <span className={s.cutX}>
                  <X size={10} />
                </span>
              </button>
            ))}
          </div>
          {extLen > 0 && (
            <div className={s.extZone} style={{ left: sourceW, width: extLen * pps }}>
              <FastForward size={13} />
              <span>{r.extension}</span>
            </div>
          )}
          {passage && pps > 0 && (
            <div
              className={extendMode ? `${s.selection} ${s.selectionFixed}` : s.selection}
              style={{ left: x(passage.start), width: Math.max(2, x(passage.end) - x(passage.start)) }}
            >
              {!extendMode && (
                <>
                  <span
                    className={`${s.grip} ${s.gripStart}`}
                    onPointerDown={(e) => handleDown("start", e)}
                    onPointerMove={handleMove}
                    onPointerUp={() => (handle.current = null)}
                  />
                  <span
                    className={`${s.grip} ${s.gripEnd}`}
                    onPointerDown={(e) => handleDown("end", e)}
                    onPointerMove={handleMove}
                    onPointerUp={() => (handle.current = null)}
                  />
                </>
              )}
            </div>
          )}
        </div>

        <div className={s.lanes} style={{ height: lanes * LANE_H + 8 }}>
          {placed.map(({ e, a, b, lane }) => {
            const st = statusOf(e);
            const Icon = ICONS[e.tool];
            const cls =
              st === "failed"
                ? s.editFailed
                : st === "ready"
                  ? e.visible
                    ? s.editReady
                    : s.editHidden
                  : s.editBusy;
            const w = Math.max(26, x(b) - x(a));
            return (
              <div
                key={e.id}
                className={`${s.edit} ${cls}${w < 110 ? ` ${s.editCompact}` : ""}`}
                title={t.room.tools[e.tool].title}
                style={{ left: x(a), width: w, top: 4 + lane * LANE_H }}
                onClick={() => onFocusEdit(e)}
              >
                {st === "pending" || st === "processing" ? (
                  <Loader2 size={13} className={s.spin} />
                ) : (
                  <Icon size={13} />
                )}
                <span className={s.editLabel}>
                  {st === "failed" ? r.failed : st === "ready" ? t.room.tools[e.tool].title : r.processing}
                </span>
                <span className={s.editActions}>
                  {st === "ready" && (
                    <button
                      type="button"
                      aria-label={e.visible ? r.hide : r.show}
                      title={e.visible ? r.hide : r.show}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onToggleEdit(e);
                      }}
                    >
                      {e.visible ? <Eye size={13} /> : <EyeOff size={13} />}
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={r.remove}
                    title={r.remove}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onRemoveEdit(e);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </span>
              </div>
            );
          })}
        </div>

        {pps > 0 && (
          <span className={s.playhead} style={{ left: x(time) }}>
            <span className={s.playheadKnob} />
          </span>
        )}
      </div>
    </div>
  );
}
