"use client";

import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Download,
  FastForward,
  Loader2,
  Move,
  Plus,
  RefreshCcw,
  RotateCcw,
  Trash2,
  Wand2,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState, type CSSProperties } from "react";
import { Dropdown } from "@/app/dropdown";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { SubscriptionPlan } from "@/lib/credit-packs";
import { BackdropVideo } from "@/app/backdrop-video";
import { DirectorButton } from "./director-button";
import { KindSwitch } from "./kind-switch";
import { draftFinalizer, promptMax, type CreatePage, type ModelFamily, type ModelField } from "@/lib/model-rules";
import type { CreationView } from "./actions";
import { ModelLogo } from "./model-logo";
import { ModelMenu } from "./model-menu";
import { modelPhoto } from "./model-photos";
import { StepArt } from "./step-art";
import { ACCEPT, useCreation, useKinds, type Finalize } from "./use-creation";
import s from "./creator.module.css";

// Visuels des trois étapes de « Comment ça marche », pris dans nos propres
// images (public/).
// Outils de « Modifier une vidéo », chacun lié aux modèles qui le proposent.
const TOOLS: { id: "edit" | "extend" | "remake" | "motion"; icon: LucideIcon }[] = [
  { id: "edit", icon: Wand2 },
  { id: "extend", icon: FastForward },
  { id: "remake", icon: RefreshCcw },
  { id: "motion", icon: Move },
];

export function Creator({
  page,
  families,
  initial,
  userId,
  credits,
  start,
  tool,
  plan = null,
}: {
  page: CreatePage;
  families: ModelFamily[];
  initial: CreationView[];
  userId: string;
  credits: number;
  start?: string;
  tool?: string;
  // Abonnement du compte (voir plan-access.ts) ; null sans abonnement.
  plan?: SubscriptionPlan | null;
}) {
  const { t } = useI18n();
  const c = t.create;
  const label = (key: string) => (c.fields as Record<string, string>)[key] ?? key.replace(/_/g, " ");
  // Modifier une vidéo : la liste des outils, puis l'outil choisi avec ses
  // seuls modèles.
  const editing = page === "video-edit";
  const activeTool = editing ? TOOLS.find((x) => x.id === tool) : undefined;
  const scoped = useMemo(() => {
    if (!activeTool) return families;
    return families
      .map((f) => ({ ...f, variants: f.variants.filter((v) => v.variant === activeTool.id) }))
      .filter((f) => f.variants.length > 0);
  }, [activeTool, families]);
  const {
    family,
    model,
    params,
    setParams,
    media,
    uploading,
    busyUpload,
    items,
    error,
    planBlocked,
    pending,
    cost,
    empty,
    missing,
    selectModel,
    addFiles,
    removeFile,
    generate: launch,
    reuse: reuseItem,
    remove,
    nameOf,
    finalizeOf,
  } = useCreation({ families: scoped, initial, userId, start, page, plan });
  const kinds = useKinds(scoped, { model, selectModel });
  const [picker, setPicker] = useState(false);
  const modelBox = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<"history" | "how">(initial.length ? "history" : "how");
  const generate = () => launch(() => setTab("history"));
  const reuse = (item: CreationView) => {
    if (reuseItem(item)) window.scrollTo({ top: 0, behavior: "smooth" });
  };

  if (!family || !model) return null;
  const promptField = model.fields.find((f): f is Extract<ModelField, { kind: "prompt" | "text" }> => f.kind === "prompt");
  // Image de début avant celle de fin.
  const late = (key: string) => (/last|end/.test(key) ? 1 : 0);
  const mediaFields = model.fields
    .filter((f): f is Extract<ModelField, { kind: "media" }> => f.kind === "media")
    .sort((a, b) => late(a.key) - late(b.key));
  const textFields = model.fields.filter((f) => f.kind === "text");
  const settings = model.fields.filter((f) => f.kind === "enum" || f.kind === "int");
  const toggles = model.fields.filter((f): f is Extract<ModelField, { kind: "bool" }> => f.kind === "bool");
  const isVideoPage = page === "video" || page === "video-edit";

  return (
    <div className={editing ? `${s.page} ${s.onVideo}` : page === "video" ? `${s.page} ${s.onVideo} ${s.onCreate}` : s.page}>
      {/* Fond de « Modifier une vidéo » : le monde change autour de la scène
          (horizontal sur ordinateur, une autre vidéo verticale sur téléphone). */}
      {editing && <BackdropVideo h="/backdrops/edit" v="/backdrops/edit-v" />}
      {/* Fond de « Créer une vidéo » : le héros dans les flammes. */}
      {!editing && page === "video" && <BackdropVideo h="/backdrops/create" v="/backdrops/create-v" />}
      <aside className={s.aside}>
        <div className={s.panel}>
          {page === "video" && kinds.both && <KindSwitch current={kinds.kind} layout="row" onPick={kinds.pick} />}
          {isVideoPage && (
            <div className={s.modeTabs}>
              <Link href="/dashboard/video" className={page === "video" ? s.modeOn : s.mode}>
                {c.titles.video}
              </Link>
              <Link href="/dashboard/video/edit" className={page === "video-edit" ? s.modeOn : s.mode}>
                {c.titles["video-edit"]}
              </Link>
              <Link href="/dashboard/video/room" className={s.mode}>
                {t.room.title}
              </Link>
              <Link href="/dashboard/video/blocking" className={s.mode}>
                {t.blocking.title}
              </Link>
            </div>
          )}

          {editing && !activeTool ? (
            <ToolList families={families} />
          ) : (
            <>
          {activeTool && (
            <div className={s.toolBanner}>
              <span className={s.toolIcon}>
                <activeTool.icon size={18} />
              </span>
              <span className={s.toolText}>
                <span className={s.toolTitle}>{c.tools[activeTool.id].title}</span>
                <span className={s.toolSub}>{c.tools[activeTool.id].text}</span>
              </span>
              <Link href="/dashboard/video/edit" className={s.change}>
                {c.change}
              </Link>
            </div>
          )}
          <div ref={modelBox} className={s.modelAnchor}>
          <button
            type="button"
            className={modelPhoto(family.family) ? `${s.modelCard} ${s.photoCard}` : s.modelCard}
            style={modelPhoto(family.family) ? ({ "--photo": modelPhoto(family.family) } as CSSProperties) : undefined}
            aria-expanded={picker}
            onClick={() => setPicker((v) => !v)}
          >
            <span className={s.modelLogo}>
              <ModelLogo family={family} size={24} />
            </span>
            <span className={s.modelText}>
              <span className={s.modelKicker}>{family.maker ?? c.pickModel}</span>
              <span className={s.modelName}>{family.name}</span>
            </span>
            <span className={s.change}>
              {c.change}
              <ChevronDown size={14} />
            </span>
          </button>
          {picker && (
            <ModelMenu
              families={page === "video" ? kinds.families : scoped}
              current={family.family}
              anchor={modelBox}
              placement="side"
              onPick={(f) => {
                selectModel(f.variants[0]);
                setPicker(false);
              }}
              onClose={() => setPicker(false)}
              plan={plan}
            />
          )}
          </div>

          {family.variants.length > 1 && (
            <div className={s.variants}>
              {family.variants.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  className={v.id === model.id ? s.variantOn : s.variant}
                  onClick={() => selectModel(v)}
                >
                  {c.variants[v.variant]}
                </button>
              ))}
            </div>
          )}

          {mediaFields.map((f) => (
            <div key={f.key} className={s.block}>
              <div className={s.blockHead}>
                <span>{label(f.key)}</span>
                {!f.required && <span className={s.optional}>{c.optional}</span>}
                {f.max > 1 && (
                  <span className={s.count}>
                    {media[f.key]?.length ?? 0}/{f.max}
                  </span>
                )}
              </div>
              <div className={f.max > 1 ? s.thumbs : s.single}>
                {(media[f.key] ?? []).map((u, i) => (
                  <div key={u.path} className={s.thumb}>
                    {u.kind === "image" ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={u.url} alt="" />
                    ) : u.kind === "video" ? (
                      <video src={u.url} muted playsInline preload="metadata" />
                    ) : (
                      <span className={s.audio}>♪</span>
                    )}
                    <button type="button" className={s.remove} aria-label={c.remove} onClick={() => removeFile(f.key, i)}>
                      <X size={12} />
                    </button>
                  </div>
                ))}
                {(media[f.key]?.length ?? 0) < f.max && (
                  <label className={f.max > 1 && media[f.key]?.length ? s.addTile : s.drop}>
                    <input
                      type="file"
                      accept={ACCEPT[f.media]}
                      multiple={f.max > 1}
                      hidden
                      onChange={(e) => {
                        void addFiles(f, e.target.files);
                        e.target.value = "";
                      }}
                    />
                    {uploading[f.key] ? <Loader2 size={18} className={s.spin} /> : <Plus size={18} />}
                    <span>{uploading[f.key] ? c.uploading : c.add}</span>
                  </label>
                )}
              </div>
            </div>
          ))}

          {promptField && (
            <div className={s.block}>
              <div className={s.blockHead}>
                <span>{label("prompt")}</span>
                {!promptField.required && <span className={s.optional}>{c.optional}</span>}
              </div>
              <textarea
                className={s.prompt}
                value={params.prompt ?? ""}
                placeholder={c.placeholder}
                maxLength={promptMax(promptField)}
                onChange={(e) => setParams((p) => ({ ...p, prompt: e.target.value }))}
              />
              <DirectorButton
                model={model}
                params={params}
                media={media}
                onPrompt={(prompt) => setParams((p) => ({ ...p, prompt }))}
              />
            </div>
          )}

          {textFields.map((f) => (
            <div key={f.key} className={s.block}>
              <div className={s.blockHead}>
                <span>{label(f.key)}</span>
                <span className={s.optional}>{c.optional}</span>
              </div>
              <input
                className={s.text}
                value={params[f.key] ?? ""}
                maxLength={300}
                onChange={(e) => setParams((p) => ({ ...p, [f.key]: e.target.value }))}
              />
            </div>
          ))}

          {settings.length > 0 && (
            <div className={s.settings}>
              {settings.map((f) => {
                const options =
                  f.kind === "enum"
                    ? f.options
                    : f.kind === "int"
                      ? Array.from({ length: Math.min(60, f.max - f.min + 1) }, (_, i) => String(f.min + i))
                      : [];
                const show = (o: string) => {
                  if (f.key === "duration") return fmt(c.seconds, { n: o });
                  if (f.key === "resolution" && draftFinalizer(model, { resolution: o })) return fmt(c.draft, { q: o });
                  return o;
                };
                const value = params[f.key] ?? "";
                return (
                  <Dropdown
                    key={f.key}
                    className={s.setting}
                    label={label(f.key)}
                    value={value}
                    options={options.map((o) => ({ value: o, label: show(o) }))}
                    onChange={(v) => setParams((p) => ({ ...p, [f.key]: v }))}
                  >
                    {() => (
                      <>
                        <span className={s.settingLabel}>{label(f.key)}</span>
                        <span className={s.settingValue}>{value ? show(value) : "—"}</span>
                        <ChevronDown size={14} className={s.caret} />
                      </>
                    )}
                  </Dropdown>
                );
              })}
            </div>
          )}

          {toggles.map((f) => (
            <label key={f.key} className={s.toggle}>
              <span>{label(f.key)}</span>
              <input
                type="checkbox"
                checked={params[f.key] === "true"}
                onChange={(e) => setParams((p) => ({ ...p, [f.key]: String(e.target.checked) }))}
              />
              <span className={s.switch} aria-hidden />
            </label>
          ))}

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

          <button
            type="button"
            className={`btn-accent ${s.generate}`}
            disabled={pending || busyUpload || missing}
            onClick={generate}
          >
            {pending ? <Loader2 size={16} className={s.spin} /> : null}
            <span>{c.generate}</span>
            {!empty && <span className={s.cost}>{cost} cr</span>}
          </button>
          <p className={s.balance}>
            {credits} cr
          </p>
            </>
          )}
        </div>
      </aside>

      <section className={s.canvas}>
        <div className={s.canvasHead}>
          <div className={s.tabs}>
            <button type="button" className={tab === "history" ? s.tabOn : s.tab} onClick={() => setTab("history")}>
              {c.history}
            </button>
            <button type="button" className={tab === "how" ? s.tabOn : s.tab} onClick={() => setTab("how")}>
              {c.howItWorks}
            </button>
          </div>
        </div>

        {tab === "how" ? (
          <div className={s.how}>
            <h1 className={s.howTitle}>{c.titles[page]}</h1>
            <p className={s.howIntro}>{c.intros[page]}</p>
            <ol className={s.steps}>
              {c.steps.map((step, i) => (
                <li key={step.title} className={s.step}>
                  <span className={s.stepArt}>
                    <StepArt step={i} page={page} />
                    <span className={s.stepNum}>{i + 1}</span>
                  </span>
                  <span className={s.stepTitle}>{step.title}</span>
                  <span className={s.stepText}>{step.text}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : items.length === 0 ? (
          <p className={s.empty}>{c.empty}</p>
        ) : (
          <div className={s.grid}>
            {items.map((item) => (
              <Result
                key={item.id}
                item={item}
                name={nameOf(item)}
                onReuse={() => reuse(item)}
                onDelete={() => remove(item.id)}
                finalize={finalizeOf(item)}
              />
            ))}
          </div>
        )}
      </section>

    </div>
  );
}

export function Result({
  item,
  name,
  onReuse,
  onDelete,
  finalize,
  extra,
  footProps,
}: {
  item: CreationView;
  name: string;
  onReuse?: () => void;
  onDelete?: () => void;
  // Brouillon 480p prêt : le finir en 1080p.
  finalize?: Finalize;
  // Actions en plus (Cinema Studio : ranger, restaurer…) et pied de carte
  // à attraper pour glisser le rendu sur un dossier.
  extra?: React.ReactNode;
  footProps?: { draggable?: boolean; className?: string; onDragStart?: (e: React.DragEvent) => void };
}) {
  const { t } = useI18n();
  const c = t.create;
  const running = item.status === "pending" || item.status === "processing";
  const url = item.urls[0];
  return (
    <article className={s.card}>
      <div className={s.media}>
        {running ? (
          <div className={s.state}>
            <Loader2 size={20} className={s.spin} />
            <span>{c.processing}</span>
          </div>
        ) : item.status === "failed" ? (
          <div className={s.state}>
            <AlertTriangle size={20} />
            <span>{item.error === "refused" ? c.refused : c.failed}</span>
          </div>
        ) : url && item.output === "video" ? (
          <video src={url} controls playsInline loop preload="metadata" />
        ) : url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={item.prompt ?? ""} />
        ) : null}
        {item.urls.length > 1 && <span className={s.more}>+{item.urls.length - 1}</span>}
      </div>
      <div {...footProps} className={`${s.cardFoot} ${footProps?.className ?? ""}`}>
        <div className={s.cardText}>
          <span className={s.cardName}>{name}</span>
          {item.prompt ? <span className={s.cardPrompt}>{item.prompt}</span> : null}
        </div>
        <div className={s.cardActions}>
          {onReuse && (
            <button type="button" title={c.reuse} aria-label={c.reuse} onClick={onReuse}>
              <RotateCcw size={14} />
            </button>
          )}
          {url && (
            <a href={url} target="_blank" rel="noreferrer" download title={c.download} aria-label={c.download}>
              <Download size={14} />
            </a>
          )}
          {extra}
          {!running && onDelete && (
            <button type="button" title={c.delete} aria-label={c.delete} onClick={onDelete}>
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>
      {finalize && (
        <button type="button" className={s.finalize} disabled={finalize.pending} onClick={finalize.run}>
          <span>{c.finalize}</span>
          <span className={s.finalizeCost}>{finalize.cost} cr</span>
        </button>
      )}
    </article>
  );
}

function ToolList({ families }: { families: ModelFamily[] }) {
  const { t } = useI18n();
  const c = t.create;
  const offered = new Set(families.flatMap((f) => f.variants.map((v) => v.variant)));
  return (
    <>
      <div className={s.toolsHead}>
        <span className={s.toolsKicker}>{c.toolsTitle}</span>
        <span className={s.toolsText}>{c.toolsText}</span>
      </div>
      <div className={s.toolList}>
        {TOOLS.filter((x) => offered.has(x.id)).map(({ id, icon: Icon }) => (
          <Link key={id} href={`/dashboard/video/edit?tool=${id}`} className={s.toolRow}>
            <span className={s.toolIcon}>
              <Icon size={18} />
            </span>
            <span className={s.toolText}>
              <span className={s.toolTitle}>{c.tools[id].title}</span>
              <span className={s.toolSub}>{c.tools[id].text}</span>
            </span>
            <ChevronRight size={16} className={s.toolChevron} />
          </Link>
        ))}
      </div>
    </>
  );
}
