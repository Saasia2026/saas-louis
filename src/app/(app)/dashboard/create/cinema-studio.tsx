"use client";

import {
  Activity,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  Drama,
  Film,
  Flame,
  Ghost,
  Laugh,
  Loader2,
  Mountain,
  Move,
  Plus,
  Search,
  Sparkles,
  Volume2,
  VolumeX,
  Waves,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BackdropVideo } from "@/app/backdrop-video";
import { Dropdown } from "@/app/dropdown";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { SubscriptionPlan } from "@/lib/credit-packs";
import { clipFor } from "@/lib/cinema-clips";
import { DirectorButton } from "./director-button";
import { KindSwitch } from "./kind-switch";
import { CINEMA_PALETTES } from "@/lib/cinema-palettes";
import { draftFinalizer, promptMax, type CatalogModel, type MediaKind, type ModelFamily, type ModelField } from "@/lib/model-rules";
import type { CreationView } from "./actions";
import { Result } from "./creator";
import { ModelLogo } from "./model-logo";
import { ModelMenu } from "./model-menu";
import { BoardLayout, CardActions, dragProps, useProjectBoard } from "./project-board";
import s from "./studio.module.css";
import { ACCEPT, useCreation, useKinds, type MediaField } from "./use-creation";

// Cinema Studio, sur le modèle de l'outil de référence : un titre, puis une
// zone de saisie avec ses pastilles (références, film, caméra, palette,
// lumière) qui ouvrent chacune leur fenêtre de réglages. « Auto » laisse le
// modèle choisir (le réglage n'est pas envoyé).

type Dialog = "film" | "camera" | "palette" | "light";
type EnumField = Extract<ModelField, { kind: "enum" }>;

const GENRE_ICONS: Record<string, LucideIcon> = {
  epic: Mountain,
  drama: Drama,
  noir: Film,
  comedy: Laugh,
  horror: Ghost,
  action: Flame,
};
const PACING_ICONS: Record<string, LucideIcon> = {
  chaotic: Zap,
  dynamic: Activity,
  calm: Waves,
  "single-shot": Clapperboard,
};

// Animation de la petite scène de chaque mouvement de caméra, à la place des
// vidéos d'exemple de la référence.
const MOVE_ANIM: Record<string, string> = {
  "pan-left": "left",
  "truck-left": "left",
  "slider-left": "left",
  "arc-left": "arcl",
  "whip-pan": "whip",
  "pan-right": "right",
  "truck-right": "right",
  "slider-right": "right",
  "side-tracking": "right",
  "arc-right": "arcr",
  "robot-arm": "arcr",
  tracking: "follow",
  "tilt-up": "up",
  "pedestal-up": "up",
  "crane-up": "up",
  "tilt-down": "down",
  "pedestal-down": "down",
  "crane-down": "down",
  "dolly-in": "in",
  "slow-zoom-in": "in",
  "crush-zoom": "crush",
  "dolly-out": "out",
  "slow-zoom-out": "out",
  "aerial-pullback": "out",
  "helicopter-shot": "out",
  "dolly-zoom": "vertigo",
  "drone-orbit": "orbit",
  "bullet-time": "orbit",
  handheld: "shake",
  snorricam: "shake",
  pov: "shake",
  "rack-focus": "focus",
  "static-shot": "none",
};

export function CinemaStudio({
  families,
  initial,
  userId,
  plan = null,
}: {
  families: ModelFamily[];
  initial: CreationView[];
  userId: string;
  // Abonnement du compte (voir plan-access.ts) ; null sans abonnement.
  plan?: SubscriptionPlan | null;
}) {
  const { t } = useI18n();
  const k = t.cinemaStudio;
  const c = t.create;
  const studio = useCreation({ families, initial, userId, page: "cinema", plan });
  const kinds = useKinds(families, studio);
  const { family, model, params, setParam, media, cost, empty, pending, busyUpload, missing, error, planBlocked, items } = studio;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [cameraTab, setCameraTab] = useState<"setup" | "movement">("setup");
  const files = useRef<HTMLInputElement>(null);
  const [menu, setMenu] = useState(false);
  const modelPill = useRef<HTMLSpanElement>(null);
  const board = useProjectBoard(studio);
  const shown = board.visible;
  const launch = () => {
    studio.generate(undefined, board.placement);
    if (board.view.trash) board.setView({ ...board.view, trash: false });
  };

  if (!family || !model) return null;
  // Réglages de cinéma (film, caméra, palette, lumière) seulement pour le
  // modèle Cinema Studio ; les autres modèles vidéo gardent leurs propres
  // réglages, comme sur la référence.
  const isCinema = model.variant === "cinema";
  const promptField = model.fields.find((f): f is Extract<ModelField, { kind: "prompt" | "text" }> => f.kind === "prompt");
  const label = (key: string) => (c.fields as Record<string, string>)[key] ?? key.replace(/_/g, " ");
  const field = (key: string) => model.fields.find((f): f is EnumField => f.key === key && f.kind === "enum");
  const valueLabel = (key: string, value?: string) =>
    value ? ((k.values as Record<string, Record<string, string>>)[key]?.[value] ?? value) : k.auto;

  const mediaFields = model.fields.filter((f): f is MediaField => f.kind === "media");
  const refCount = mediaFields.reduce((n, f) => n + (media[f.key]?.length ?? 0), 0);
  const refMax = mediaFields.reduce((n, f) => n + f.max, 0);
  const uploads = mediaFields.flatMap((f) => (media[f.key] ?? []).map((u, i) => ({ ...u, key: f.key, index: i })));
  const firstImage = uploads.find((u) => u.kind === "image");
  const palette = params.color_palette ? CINEMA_PALETTES[params.color_palette] : undefined;
  const filmValue = [params.genre, params.era, params.pacing]
    .map((v, i) => (v ? valueLabel(["genre", "era", "pacing"][i], v) : null))
    .filter(Boolean)
    .join(" · ");

  const duration = model.fields.find((f): f is Extract<ModelField, { kind: "int" }> => f.key === "duration" && f.kind === "int");
  const resolution = field("resolution");
  const aspect = field("aspect_ratio");

  function reset(keys: string[]) {
    for (const key of keys) setParam(key, undefined);
  }

  // Types de fichiers que lit chaque version : déposer une image sur un
  // modèle « texte » passe sur sa version qui la lit.
  const kindsOf = (m: CatalogModel) => new Set(m.fields.flatMap((f) => (f.kind === "media" ? [f.media] : [])));
  const familyKinds = new Set(family.variants.flatMap((v) => [...kindsOf(v)]));

  function pickFiles(list: FileList | null) {
    if (!list?.length || !model || !family) return;
    const kindOf = (f: File): MediaKind =>
      f.type.startsWith("video/") ? "video" : f.type.startsWith("audio/") ? "audio" : "image";
    const kind = kindOf(list[0]);
    if (kindsOf(model).has(kind)) {
      void studio.addAny(list);
      return;
    }
    const target = family.variants.find((v) => kindsOf(v).has(kind));
    const f = target?.fields.find((x): x is MediaField => x.kind === "media" && x.media === kind);
    if (!target || !f) return;
    studio.selectModel(target);
    void studio.addFiles(f, Array.from(list).filter((file) => kindOf(file) === kind));
  }

  function pickFamily(next: ModelFamily) {
    // Garde la même sorte de version (texte, image…) quand le modèle l'a.
    const same = next.variants.find((v) => v.variant === model?.variant);
    studio.selectModel(same ?? next.variants[0]);
    setMenu(false);
  }

  const settings = model.fields.filter(
    (f): f is Extract<ModelField, { kind: "enum" | "int" }> =>
      (f.kind === "enum" || f.kind === "int") && f.key !== "duration",
  );
  const toggles = model.fields.filter(
    (f): f is Extract<ModelField, { kind: "bool" }> => f.kind === "bool" && f.key !== "generate_audio",
  );
  const texts = model.fields.filter((f) => f.kind === "text");
  const plain = new Set(["aspect_ratio", "resolution"]);
  const show = (key: string, v: string) => {
    if (model && key === "resolution" && draftFinalizer(model, { resolution: v })) return fmt(c.draft, { q: v });
    return plain.has(key) ? v : `${label(key)} ${v}`;
  };
  const durationEnum = field("duration");

  return (
    <BoardLayout board={board}>
    <div className={s.page}>
      <div className={s.stage}>
        {board.view.trash && shown.length === 0 ? (
          <p className={s.emptyNote}>{t.projects.trashEmpty}</p>
        ) : shown.length === 0 && items.length > 0 && board.view.project ? (
          <p className={s.emptyNote}>{t.projects.emptyHere}</p>
        ) : shown.length === 0 ? (
          <div className={s.hero}>
            {/* Fond : un plan Cinema Studio en vidéo (version verticale sur téléphone). */}
            <BackdropVideo h="/backdrops/cinema" v="/backdrops/cinema-v" />
            <h1 className={s.title}>{k.title}</h1>
          </div>
        ) : (
          <section className={s.results} aria-label={k.shots}>
            {shown.map((item) => (
              <Result
                key={item.id}
                item={item}
                name={studio.nameOf(item)}
                onReuse={
                  item.trashedAt
                    ? undefined
                    : () => {
                        studio.reuse(item);
                        window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
                      }
                }
                onDelete={item.trashedAt ? undefined : () => board.remove(item)}
                finalize={studio.finalizeOf(item)}
                extra={<CardActions board={board} item={item} />}
                footProps={dragProps(item, board)}
              />
            ))}
          </section>
        )}
      </div>

      <div className={s.dock}>
        {(error || planBlocked) && (
          <p className={s.error}>
            {error?.text ?? planBlocked}{" "}
            {error?.topUp && (
              <Link href="/dashboard/credits" className={s.errorLink}>
                {t.shell.nav.credits}
              </Link>
            )}
          </p>
        )}
        <div className={s.composer}>
          {/* Réglages du film sur toute la largeur, au-dessus du texte et du
              bouton Générer (sinon coupés, avec un vide à côté du bouton). */}
          {isCinema && (
            <div className={s.chips}>
              <Chip
                label={k.references}
                value={`${refCount}/${refMax}`}
                onClick={() => files.current?.click()}
                thumb={
                  firstImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={firstImage.url} alt="" />
                  ) : busyUpload ? (
                    <Loader2 size={16} className={s.spin} />
                  ) : (
                    <Plus size={16} />
                  )
                }
              />
              <Chip label={k.film} value={filmValue || k.auto} thumb={<Clapperboard size={16} />} onClick={() => setDialog("film")} />
              <Chip
                label={k.camera}
                value={valueLabel("camera_model", params.camera_model)}
                thumb={<Film size={16} />}
                onClick={() => {
                  setCameraTab("setup");
                  setDialog("camera");
                }}
              />
              <Chip
                label={k.palette}
                value={palette?.name ?? k.auto}
                thumb={
                  palette ? (
                    <PaletteArt colors={palette.colors} clip={clipFor("palette", params.color_palette)} small />
                  ) : (
                    <span className={s.autoSwatch} />
                  )
                }
                onClick={() => setDialog("palette")}
              />
              <Chip
                label={k.light}
                value={valueLabel("light", params.light)}
                thumb={<LightScene light={params.light ?? "auto"} small />}
                onClick={() => setDialog("light")}
              />
            </div>
          )}
          {kinds.both && <KindSwitch current={kinds.kind} layout="stack" onPick={kinds.pick} />}
          <div className={s.main}>
            {uploads.length > 0 && (
              <div className={s.refs}>
                {uploads.map((u) => (
                  <div key={u.path} className={s.ref}>
                    {u.kind === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={u.url} alt="" />
                    ) : u.kind === "video" ? (
                      <video src={u.url} muted playsInline preload="metadata" />
                    ) : (
                      <span className={s.refAudio}>♪</span>
                    )}
                    <button type="button" aria-label={c.remove} onClick={() => studio.removeFile(u.key, u.index)}>
                      <X size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <textarea
              className={s.prompt}
              rows={2}
              value={params.prompt ?? ""}
              placeholder={isCinema ? k.placeholder : c.placeholder}
              maxLength={promptField ? promptMax(promptField) : 5000}
              onChange={(e) => setParam("prompt", e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !missing) launch();
              }}
            />

            {!isCinema && texts.length > 0 && (
              <div className={s.textRow}>
                {texts.map((f) => (
                  <input
                    key={f.key}
                    className={s.textInput}
                    value={params[f.key] ?? ""}
                    placeholder={label(f.key)}
                    maxLength={300}
                    onChange={(e) => setParam(f.key, e.target.value || undefined)}
                  />
                ))}
              </div>
            )}

            {!isCinema && (
              <DirectorButton
                model={model}
                params={params}
                media={media}
                placement="above"
                onPrompt={(prompt) => setParam("prompt", prompt)}
              />
            )}

            <div className={s.bar}>
              <button
                type="button"
                className={s.round}
                disabled={familyKinds.size === 0 || busyUpload}
                aria-label={k.add}
                title={familyKinds.size ? `${k.add} · ${k.addHint}` : c.textOnly}
                onClick={() => files.current?.click()}
              >
                {busyUpload ? <Loader2 size={16} className={s.spin} /> : <Plus size={16} />}
              </button>
              <input
                ref={files}
                type="file"
                hidden
                multiple
                accept={[...familyKinds].map((kind) => ACCEPT[kind]).join(",")}
                onChange={(e) => {
                  pickFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              {isCinema && (
                <button
                  type="button"
                  className={params.camera_movement ? s.pillOn : s.pill}
                  onClick={() => {
                    setCameraTab("movement");
                    setDialog("camera");
                  }}
                >
                  <Move size={14} />
                  {params.camera_movement ? valueLabel("camera_movement", params.camera_movement) : k.movement}
                </button>
              )}
              <span ref={modelPill} className={s.anchor}>
                <button type="button" className={s.pillOn} aria-expanded={menu} onClick={() => setMenu((v) => !v)}>
                  <ModelLogo family={family} size={14} className={s.logo} />
                  {family.name}
                  <ChevronDown size={12} />
                </button>
                {menu && (
                  <ModelMenu
                    families={kinds.families}
                    current={family.family}
                    anchor={modelPill}
                    placement="up"
                    onPick={pickFamily}
                    onClose={() => setMenu(false)}
                    plan={plan}
                  />
                )}
              </span>
              {family.variants.length > 1 && (
                <SelectPill
                  value={model.id}
                  options={family.variants.map((v) => v.id)}
                  format={(id) => {
                    const v = family.variants.find((x) => x.id === id);
                    return v ? c.variants[v.variant] : id;
                  }}
                  onChange={(id) => {
                    const v = family.variants.find((x) => x.id === id);
                    if (v) studio.selectModel(v);
                  }}
                />
              )}
              {isCinema ? (
                <>
                  {resolution && (
                    <SelectPill value={params.resolution ?? ""} options={resolution.options} onChange={(v) => setParam("resolution", v)} />
                  )}
                  {aspect && (
                    <SelectPill value={params.aspect_ratio ?? ""} options={aspect.options} onChange={(v) => setParam("aspect_ratio", v)} />
                  )}
                </>
              ) : (
                <>
                  {settings.map((f) => {
                    const options =
                      f.kind === "enum"
                        ? f.options
                        : Array.from({ length: Math.min(60, f.max - f.min + 1) }, (_, i) => String(f.min + i));
                    return (
                      <SelectPill
                        key={f.key}
                        value={params[f.key] ?? ""}
                        options={options}
                        format={(v) => show(f.key, v)}
                        onChange={(v) => setParam(f.key, v)}
                      />
                    );
                  })}
                  {toggles.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      className={params[f.key] === "true" ? s.pillOn : s.pill}
                      aria-pressed={params[f.key] === "true"}
                      onClick={() => setParam(f.key, params[f.key] === "true" ? "false" : "true")}
                    >
                      {label(f.key)}
                    </button>
                  ))}
                </>
              )}
              {(duration || durationEnum) && (
                <SelectPill
                  value={params.duration ?? ""}
                  options={
                    durationEnum
                      ? durationEnum.options
                      : duration
                        ? Array.from({ length: duration.max - duration.min + 1 }, (_, i) => String(duration.min + i))
                        : []
                  }
                  format={(v) => fmt(c.seconds, { n: v })}
                  onChange={(v) => setParam("duration", v)}
                />
              )}
              {model.fields.some((f) => f.key === "generate_audio") && (
                <button
                  type="button"
                  className={params.generate_audio === "true" ? s.pillOn : s.pill}
                  aria-pressed={params.generate_audio === "true"}
                  onClick={() => setParam("generate_audio", params.generate_audio === "true" ? "false" : "true")}
                >
                  {params.generate_audio === "true" ? <Volume2 size={14} /> : <VolumeX size={14} />}
                  {params.generate_audio === "true" ? k.on : k.off}
                </button>
              )}
            </div>
          </div>

          <button
            type="button"
            className={s.generate}
            disabled={pending || busyUpload || missing}
            onClick={launch}
          >
            <span className={s.generateLabel}>{c.generate}</span>
            {!empty && (
              <span className={s.generateCost}>
                {pending ? <Loader2 size={13} className={s.spin} /> : <Sparkles size={13} />}
                {cost}
              </span>
            )}
          </button>
        </div>
      </div>

      {isCinema && dialog === "film" && (
        <FilmDialog
          fields={["genre", "era", "pacing"].map((key) => field(key)).filter((f): f is EnumField => Boolean(f))}
          params={params}
          valueLabel={valueLabel}
          onChange={setParam}
          onReset={() => reset(["genre", "era", "pacing"])}
          onClose={() => setDialog(null)}
        />
      )}
      {isCinema && dialog === "camera" && (
        <CameraDialog
          tab={cameraTab}
          onTab={setCameraTab}
          fields={["camera_model", "camera_lens", "camera_aperture"].map((key) => field(key)).filter((f): f is EnumField => Boolean(f))}
          moves={field("camera_movement")?.options ?? []}
          params={params}
          valueLabel={valueLabel}
          onChange={setParam}
          onReset={() => reset(["camera_model", "camera_lens", "camera_aperture", "camera_movement"])}
          onClose={() => setDialog(null)}
        />
      )}
      {isCinema && dialog === "palette" && (
        <GridDialog
          title={k.palette}
          options={field("color_palette")?.options ?? []}
          value={params.color_palette}
          wide
          label={(o) => CINEMA_PALETTES[o]?.name ?? o}
          art={(o) =>
            o ? (
              <PaletteArt colors={CINEMA_PALETTES[o]?.colors ?? []} clip={clipFor("palette", o)} />
            ) : (
              <span className={s.autoArt}>{k.auto}</span>
            )
          }
          onPick={(o) => setParam("color_palette", o)}
          onReset={() => reset(["color_palette"])}
          onClose={() => setDialog(null)}
        />
      )}
      {isCinema && dialog === "light" && (
        <GridDialog
          title={k.light}
          options={field("light")?.options ?? []}
          value={params.light}
          label={(o) => valueLabel("light", o)}
          art={(o) => <LightScene light={o || "auto"} />}
          onPick={(o) => setParam("light", o)}
          onReset={() => reset(["light"])}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
    </BoardLayout>
  );
}

function Chip({ label, value, thumb, onClick }: { label: string; value: string; thumb: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className={s.chip} onClick={onClick}>
      <span className={s.chipThumb}>{thumb}</span>
      <span className={s.chipText}>
        <span className={s.chipLabel}>{label}</span>
        <span className={s.chipValue}>{value}</span>
      </span>
    </button>
  );
}

export function SelectPill({
  value,
  options,
  format,
  onChange,
}: {
  value: string;
  options: string[];
  format?: (v: string) => string;
  onChange: (v: string) => void;
}) {
  return (
    <Dropdown
      className={s.pill}
      value={value}
      options={options.map((o) => ({ value: o, label: format ? format(o) : o }))}
      onChange={onChange}
    >
      {() => (
        <>
          {format ? format(value) : value}
          <ChevronDown size={12} />
        </>
      )}
    </Dropdown>
  );
}

// Fenêtre de réglages : titre, « Tout remettre » et fermeture en haut,
// onglets à gauche.
function Shell({
  title,
  tabs,
  tab,
  onTab,
  onReset,
  onClose,
  children,
}: {
  title: string;
  tabs?: { id: string; label: string }[];
  tab?: string;
  onTab?: (id: string) => void;
  onReset: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const k = t.cinemaStudio;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Rendue sous <body> : dans la page, la fenêtre resterait sous le menu
  // latéral, qui est au-dessus du contenu.
  return createPortal(
    <div className={s.overlay} onClick={onClose}>
      <div className={s.dialog} role="dialog" aria-modal aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className={s.dialogHead}>
          <span className={s.dialogTitle}>{title}</span>
          <button type="button" className={s.reset} onClick={onReset}>
            {k.resetAll}
          </button>
          <button type="button" className={s.close} aria-label={k.close} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className={s.dialogBody}>
          {tabs && (
            <div className={s.sideTabs} role="tablist">
              {tabs.map((x) => (
                <button
                  key={x.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === x.id}
                  className={tab === x.id ? s.sideTabOn : s.sideTab}
                  onClick={() => onTab?.(x.id)}
                >
                  {x.label}
                </button>
              ))}
            </div>
          )}
          <div className={s.dialogContent}>{children}</div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

type ParamProps = {
  params: Record<string, string>;
  valueLabel: (key: string, value?: string) => string;
  onChange: (key: string, value: string | undefined) => void;
  onReset: () => void;
  onClose: () => void;
};

function FilmDialog({ fields, params, valueLabel, onChange, onReset, onClose }: ParamProps & { fields: EnumField[] }) {
  const { t } = useI18n();
  const k = t.cinemaStudio;
  const [tab, setTab] = useState(fields[0]?.key ?? "genre");
  const current = fields.find((f) => f.key === tab) ?? fields[0];
  if (!current) return null;
  const icons = tab === "genre" ? GENRE_ICONS : tab === "pacing" ? PACING_ICONS : null;
  return (
    <Shell
      title={k.film}
      tabs={fields.map((f) => ({ id: f.key, label: k.tabs[f.key as keyof typeof k.tabs] ?? f.key }))}
      tab={tab}
      onTab={setTab}
      onReset={onReset}
      onClose={onClose}
    >
      <Arc
        key={tab}
        options={["", ...current.options]}
        value={params[tab] ?? ""}
        label={(o) => valueLabel(tab, o || undefined)}
        onChange={(o) => onChange(tab, o || undefined)}
        render={(o, i) => {
          const Icon = o ? icons?.[o] : Sparkles;
          const clip = clipFor(tab, o);
          return (
            <span className={s.arcArt} style={{ "--h": (i * 47 + 330) % 360 } as CSSProperties}>
              {clip && (
                <>
                  <Clip src={clip} />
                  <span className={s.clipShade} />
                </>
              )}
              {Icon ? <Icon size={34} strokeWidth={1.5} /> : null}
              <span className={s.arcWord}>{o ? valueLabel(tab, o) : k.auto}</span>
            </span>
          );
        }}
      />
    </Shell>
  );
}

// Carrousel en arc : la carte choisie au centre, les autres s'inclinent et
// descendent de part et d'autre.
function Arc({
  options,
  value,
  label,
  render,
  onChange,
}: {
  options: string[];
  value: string;
  label: (o: string) => string;
  render: (o: string, i: number) => ReactNode;
  onChange: (o: string) => void;
}) {
  const { t } = useI18n();
  const k = t.cinemaStudio;
  const index = Math.max(0, options.indexOf(value));
  const go = (i: number) => onChange(options[Math.min(options.length - 1, Math.max(0, i))]);
  return (
    <div
      className={s.arc}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") go(index - 1);
        if (e.key === "ArrowRight") go(index + 1);
      }}
    >
      <div className={s.arcTrack}>
        {options.map((o, i) => {
          const d = i - index;
          return (
            <button
              key={o || "auto"}
              type="button"
              className={d === 0 ? s.arcCardOn : s.arcCard}
              style={{ "--d": d, "--ad": Math.abs(d) } as CSSProperties}
              tabIndex={Math.abs(d) > 2 ? -1 : undefined}
              aria-label={label(o)}
              aria-pressed={d === 0}
              onClick={() => onChange(o)}
            >
              {render(o, i)}
            </button>
          );
        })}
      </div>
      <div className={s.arcFoot}>
        <button type="button" className={s.arrow} aria-label={k.previous} disabled={index === 0} onClick={() => go(index - 1)}>
          <ChevronLeft size={18} />
        </button>
        <span className={s.arcLabel}>{label(options[index])}</span>
        <button
          type="button"
          className={s.arrow}
          aria-label={k.next}
          disabled={index === options.length - 1}
          onClick={() => go(index + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
    </div>
  );
}

function CameraDialog({
  tab,
  onTab,
  fields,
  moves,
  params,
  valueLabel,
  onChange,
  onReset,
  onClose,
}: ParamProps & {
  tab: "setup" | "movement";
  onTab: (t: "setup" | "movement") => void;
  fields: EnumField[];
  moves: string[];
}) {
  const { t } = useI18n();
  const k = t.cinemaStudio;
  const [query, setQuery] = useState("");
  const list = ["", ...moves].filter(
    (m) => !query.trim() || valueLabel("camera_movement", m || undefined).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Shell
      title={k.camera}
      tabs={[
        { id: "setup", label: k.tabs.setup },
        { id: "movement", label: k.tabs.movement },
      ]}
      tab={tab}
      onTab={(id) => onTab(id as "setup" | "movement")}
      onReset={onReset}
      onClose={onClose}
    >
      {tab === "setup" ? (
        <div className={s.slots}>
          {fields.map((f) => (
            <Slot
              key={f.key}
              title={k.columns[f.key as keyof typeof k.columns] ?? f.key}
              options={["", ...f.options]}
              value={params[f.key] ?? ""}
              label={(o) => valueLabel(f.key, o || undefined)}
              onChange={(o) => onChange(f.key, o || undefined)}
            />
          ))}
        </div>
      ) : (
        <div className={s.moves}>
          <label className={s.search}>
            <Search size={14} />
            <input value={query} placeholder={k.searchMove} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className={s.moveGrid}>
            {list.map((m) => {
              const on = (params.camera_movement ?? "") === m;
              return (
                <button
                  key={m || "auto"}
                  type="button"
                  className={on ? s.tileOn : s.tile}
                  aria-pressed={on}
                  onClick={() => onChange("camera_movement", m || undefined)}
                >
                  <span className={s.tileArt}>
                    {m ? <MoveScene anim={MOVE_ANIM[m] ?? "none"} clip={clipFor("move", m)} /> : <span className={s.autoArt}>{k.auto}</span>}
                  </span>
                  <span className={s.tileLabel}>{valueLabel("camera_movement", m || undefined)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Shell>
  );
}

// Colonne de réglage façon molette : l'élément choisi au centre, cerclé.
function Slot({
  title,
  options,
  value,
  label,
  onChange,
}: {
  title: string;
  options: string[];
  value: string;
  label: (o: string) => string;
  onChange: (o: string) => void;
}) {
  const { t } = useI18n();
  const k = t.cinemaStudio;
  const index = Math.max(0, options.indexOf(value));
  const go = (i: number) => onChange(options[Math.min(options.length - 1, Math.max(0, i))]);
  return (
    <div className={s.slot}>
      <span className={s.slotTitle}>{title}</span>
      <button type="button" className={s.arrow} aria-label={k.previous} disabled={index === 0} onClick={() => go(index - 1)}>
        <ChevronUp size={16} />
      </button>
      <div
        className={s.slotWindow}
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > 10) go(index + Math.sign(e.deltaY));
        }}
      >
        <div className={s.slotTrack} style={{ "--i": index } as CSSProperties}>
          {options.map((o, i) => (
            <button
              key={o || "auto"}
              type="button"
              className={i === index ? s.slotItemOn : s.slotItem}
              style={{ "--ad": Math.abs(i - index) } as CSSProperties}
              aria-pressed={i === index}
              onClick={() => onChange(o)}
            >
              {label(o)}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className={s.arrow}
        aria-label={k.next}
        disabled={index === options.length - 1}
        onClick={() => go(index + 1)}
      >
        <ChevronDown size={16} />
      </button>
    </div>
  );
}

function GridDialog({
  title,
  options,
  value,
  wide,
  label,
  art,
  onPick,
  onReset,
  onClose,
}: {
  title: string;
  options: string[];
  value?: string;
  wide?: boolean;
  label: (o: string) => string;
  art: (o: string) => ReactNode;
  onPick: (o: string | undefined) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const k = t.cinemaStudio;
  return (
    <Shell title={title} onReset={onReset} onClose={onClose}>
      <div className={wide ? s.gridWide : s.grid}>
        {["", ...options].map((o) => {
          const on = (value ?? "") === o;
          return (
            <button
              key={o || "auto"}
              type="button"
              className={on ? s.tileOn : s.tile}
              aria-pressed={on}
              onClick={() => onPick(o || undefined)}
            >
              <span className={s.tileArt}>{art(o)}</span>
              <span className={s.tileLabel}>{o ? label(o) : k.auto}</span>
            </button>
          );
        })}
      </div>
    </Shell>
  );
}

// Vignette d'une palette : ses teintes en aplats fondus, et la bande des 12
// couleurs en bas.
function PaletteArt({ colors, small, clip }: { colors: string[]; small?: boolean; clip?: string }) {
  const [c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11] = colors;
  const style = {
    background: `radial-gradient(60% 70% at 78% 30%, ${c10}cc, transparent 70%),
      radial-gradient(50% 60% at 20% 75%, ${c11}cc, transparent 70%),
      radial-gradient(45% 55% at 55% 85%, ${c4}aa, transparent 70%),
      linear-gradient(160deg, ${c0} 0%, ${c1} 30%, ${c5} 60%, ${c8} 100%)`,
  };
  return (
    <span className={small ? s.paletteSmall : s.palette} style={style}>
      {clip && (small ? <Poster src={clip} /> : <Clip src={clip} />)}
      {!small && (
        <span className={s.swatches}>
          {[c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11].map((col, i) => (
            <span key={i} style={{ background: col }} />
          ))}
        </span>
      )}
    </span>
  );
}

// Petite scène (horizon, soleil, personnage) éclairée selon le réglage.
function LightScene({ light, small }: { light: string; small?: boolean }) {
  const clip = clipFor("light", light);
  return (
    <span className={small ? s.sceneSmall : s.scene} data-light={light}>
      {clip ? (
        small ? (
          <Poster src={clip} />
        ) : (
          <Clip src={clip} />
        )
      ) : (
        <>
          <span className={s.sceneLight} />
          <span className={s.sceneFigure} />
        </>
      )}
    </span>
  );
}

// La même scène, animée au survol selon le mouvement de caméra.
function MoveScene({ anim, clip }: { anim: string; clip?: string }) {
  if (clip) {
    return (
      <span className={s.moveScene}>
        <Clip src={clip} />
      </span>
    );
  }
  return (
    <span className={s.moveScene} data-anim={anim}>
      <span className={s.moveWorld}>
        <span className={s.moveSun} />
        <span className={s.moveHills} />
        <span className={s.moveFigure} />
      </span>
    </span>
  );
}

// Vidéo d illustration d un réglage : muette, en boucle, lue seulement
// quand elle est à l écran (et jamais si l utilisateur limite les animations).
function Clip({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) void v.play().catch(() => {});
        else v.pause();
      },
      { threshold: 0.2 },
    );
    io.observe(v);
    // Filet si l'observateur ne s'est pas déclenché pendant l'ouverture
    // animée de la fenêtre.
    const timer = setTimeout(() => {
      const r = v.getBoundingClientRect();
      if (v.paused && r.width > 0 && r.bottom > 0 && r.top < window.innerHeight) void v.play().catch(() => {});
    }, 500);
    return () => {
      clearTimeout(timer);
      io.disconnect();
    };
  }, []);
  return <video ref={ref} className={s.clip} src={`${src}.mp4`} poster={`${src}.jpg`} muted loop playsInline preload="none" aria-hidden />;
}

// Son image fixe, pour les petites pastilles de la barre.
function Poster({ src }: { src: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={s.clip} src={`${src}.jpg`} alt="" />;
}
