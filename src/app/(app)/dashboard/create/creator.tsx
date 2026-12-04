"use client";

import { AlertTriangle, ChevronDown, Download, Loader2, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import {
  defaultParams,
  modelCredits,
  startingCredits,
  type CatalogModel,
  type CreatePage,
  type MediaKind,
  type ModelFamily,
  type ModelField,
  type ModelParams,
} from "@/lib/model-rules";
import { createClient } from "@/lib/supabase/client";
import { uploadSwapFile } from "../generate/swap-input";
import { checkCreations, deleteCreation, startCreation, type CreationView } from "./actions";
import s from "./creator.module.css";

// Visuels des trois étapes de « Comment ça marche », pris dans nos propres
// images (public/).
const ILLUSTRATIONS: Record<CreatePage, [string, string, string]> = {
  image: ["/photos/red-glass.jpg", "/photos/mirror.jpg", "/photos/blue-eye.jpg"],
  video: ["/demos/hero-drift.jpg", "/showcase/courtyard.jpg", "/showcase/army.jpg"],
  "video-edit": ["/examples/micro-avant.jpg", "/examples/micro-perso.jpg", "/examples/micro-apres.jpg"],
  cinema: ["/photos/chess.jpg", "/demos/demo-18-hd.jpg", "/photos/shelves.jpg"],
};

type Upload = { path: string; url: string; kind: MediaKind; seconds?: number };

const ACCEPT: Record<MediaKind, string> = {
  image: "image/jpeg,image/png,image/webp",
  video: "video/*",
  audio: "audio/*",
};

// Durée d'un clip lue par le navigateur, pour afficher le prix (le serveur
// la remesure au lancement).
function readSeconds(url: string) {
  return new Promise<number | undefined>((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => resolve(Number.isFinite(v.duration) ? v.duration : undefined);
    v.onerror = () => resolve(undefined);
    v.src = url;
  });
}

export function Creator({
  page,
  families,
  initial,
  userId,
  credits,
}: {
  page: CreatePage;
  families: ModelFamily[];
  initial: CreationView[];
  userId: string;
  credits: number;
}) {
  const { t } = useI18n();
  const c = t.create;
  const router = useRouter();
  const label = (key: string) => (c.fields as Record<string, string>)[key] ?? key.replace(/_/g, " ");

  const [familyId, setFamilyId] = useState(families[0]?.family ?? "");
  const family = families.find((f) => f.family === familyId) ?? families[0];
  const [modelId, setModelId] = useState(family?.variants[0]?.id ?? "");
  const model: CatalogModel | undefined = family?.variants.find((m) => m.id === modelId) ?? family?.variants[0];

  const [params, setParams] = useState<ModelParams>(() => (model ? defaultParams(model) : {}));
  const [media, setMedia] = useState<Record<string, Upload[]>>({});
  const [uploading, setUploading] = useState<Record<string, boolean>>({});
  const [items, setItems] = useState(initial);
  const [error, setError] = useState<{ text: string; topUp?: boolean } | null>(null);
  const [picker, setPicker] = useState(false);
  const [tab, setTab] = useState<"history" | "how">(initial.length ? "history" : "how");
  const [pending, startTransition] = useTransition();

  // Changement de modèle : réglages par défaut du nouveau, la consigne et
  // les fichiers déjà déposés restent s'il les accepte.
  function selectModel(next: CatalogModel, keep?: ModelParams) {
    setModelId(next.id);
    setFamilyId(next.family);
    const base = defaultParams(next);
    const merged: ModelParams = { ...base };
    for (const f of next.fields) {
      const v = keep?.[f.key] ?? params[f.key];
      if (v === undefined) continue;
      if (f.kind === "enum" && !f.options.includes(v)) continue;
      if (f.kind === "media") continue;
      merged[f.key] = v;
    }
    setParams(merged);
    setMedia((m) => {
      const out: Record<string, Upload[]> = {};
      for (const f of next.fields) if (f.kind === "media" && m[f.key]) out[f.key] = m[f.key].slice(0, f.max);
      return out;
    });
    setError(null);
  }

  const clipSeconds = useMemo(() => {
    if (!model) return undefined;
    for (const f of model.fields) {
      if (f.kind === "media" && f.media === "video" && media[f.key]?.[0]) return media[f.key][0].seconds;
    }
    return undefined;
  }, [model, media]);
  const hasVideoInput = Boolean(model?.fields.some((f) => f.kind === "media" && f.media === "video" && media[f.key]?.length));
  const cost = model ? modelCredits(model, params, { inputSeconds: clipSeconds, hasVideoInput }) : 0;

  const missing = model
    ? model.fields.some((f) =>
        f.kind === "media" ? f.required && !media[f.key]?.length : f.kind === "prompt" && f.required && !params.prompt?.trim(),
      )
    : true;
  const busyUpload = Object.values(uploading).some(Boolean);

  async function addFiles(field: Extract<ModelField, { kind: "media" }>, files: FileList | null) {
    if (!files?.length) return;
    const room = field.max - (media[field.key]?.length ?? 0);
    const list = Array.from(files).slice(0, Math.max(0, room));
    if (!list.length) return;
    setUploading((u) => ({ ...u, [field.key]: true }));
    setError(null);
    const supabase = createClient();
    const done: Upload[] = [];
    for (const file of list) {
      const path = await uploadSwapFile(supabase, userId, file);
      if (!path) {
        setError({ text: c.errors.upload });
        continue;
      }
      const url = URL.createObjectURL(file);
      done.push({ path, url, kind: field.media, seconds: field.media === "video" ? await readSeconds(url) : undefined });
    }
    setMedia((m) => ({ ...m, [field.key]: [...(m[field.key] ?? []), ...done].slice(0, field.max) }));
    setUploading((u) => ({ ...u, [field.key]: false }));
  }

  function removeFile(key: string, index: number) {
    setMedia((m) => ({ ...m, [key]: (m[key] ?? []).filter((_, i) => i !== index) }));
  }

  function generate() {
    if (!model || pending) return;
    setError(null);
    startTransition(async () => {
      const res = await startCreation({
        model: model.id,
        params,
        media: Object.fromEntries(Object.entries(media).map(([k, v]) => [k, v.map((u) => u.path)])),
      });
      if (!res.ok) {
        const text =
          res.error === "credits" ? fmt(c.errors.credits, { n: res.need ?? cost }) : c.errors[res.error];
        setError({ text, topUp: res.error === "credits" });
        return;
      }
      setItems((list) => [res.creation, ...list]);
      setTab("history");
      router.refresh(); // crédits à jour dans l'en-tête
    });
  }

  // Suivi des rendus en cours, toutes les 5 s.
  const running = items.filter((i) => i.status === "pending" || i.status === "processing").map((i) => i.id);
  const runningKey = running.join(",");
  useEffect(() => {
    if (!runningKey) return;
    const timer = setInterval(async () => {
      const fresh = await checkCreations(runningKey.split(","));
      if (!fresh.length) return;
      const byId = new Map(fresh.map((f) => [f.id, f]));
      setItems((list) => list.map((i) => byId.get(i.id) ?? i));
      if (fresh.some((f) => f.status === "failed")) router.refresh();
    }, 5000);
    return () => clearInterval(timer);
  }, [runningKey, router]);

  function reuse(item: CreationView) {
    for (const f of families) {
      const m = f.variants.find((v) => v.id === item.model);
      if (m) {
        selectModel(m, item.params);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
    }
  }

  async function remove(id: string) {
    if (await deleteCreation(id)) setItems((list) => list.filter((i) => i.id !== id));
  }

  if (!family || !model) return null;
  const promptField = model.fields.find((f) => f.kind === "prompt");
  const mediaFields = model.fields.filter((f): f is Extract<ModelField, { kind: "media" }> => f.kind === "media");
  const textFields = model.fields.filter((f) => f.kind === "text");
  const settings = model.fields.filter((f) => f.kind === "enum" || f.kind === "int");
  const toggles = model.fields.filter((f): f is Extract<ModelField, { kind: "bool" }> => f.kind === "bool");
  const isVideoPage = page === "video" || page === "video-edit";

  return (
    <div className={s.page}>
      <aside className={s.aside}>
        <div className={s.panel}>
          {isVideoPage && (
            <div className={s.modeTabs}>
              <Link href="/dashboard/video" className={page === "video" ? s.modeOn : s.mode}>
                {c.titles.video}
              </Link>
              <Link href="/dashboard/video/edit" className={page === "video-edit" ? s.modeOn : s.mode}>
                {c.titles["video-edit"]}
              </Link>
            </div>
          )}

          <button type="button" className={s.modelCard} onClick={() => setPicker(true)}>
            <span className={s.modelText}>
              <span className={s.modelKicker}>{family.maker ?? c.pickModel}</span>
              <span className={s.modelName}>{family.name}</span>
            </span>
            <span className={s.change}>
              {c.change}
              <ChevronDown size={14} />
            </span>
          </button>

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
                maxLength={5000}
                onChange={(e) => setParams((p) => ({ ...p, prompt: e.target.value }))}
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
                      ? Array.from({ length: Math.min(30, f.max - f.min + 1) }, (_, i) => String(f.min + i))
                      : [];
                return (
                  <label key={f.key} className={s.setting}>
                    <span className={s.settingLabel}>{label(f.key)}</span>
                    <select
                      value={params[f.key] ?? ""}
                      onChange={(e) => setParams((p) => ({ ...p, [f.key]: e.target.value }))}
                    >
                      {options.map((o) => (
                        <option key={o} value={o}>
                          {f.key === "duration" ? fmt(c.seconds, { n: o }) : o}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} className={s.caret} />
                  </label>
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

          <button
            type="button"
            className={`btn-accent ${s.generate}`}
            disabled={pending || busyUpload || missing}
            onClick={generate}
          >
            {pending ? <Loader2 size={16} className={s.spin} /> : null}
            <span>{c.generate}</span>
            <span className={s.cost}>{cost} cr</span>
          </button>
          <p className={s.balance}>
            {credits} cr
          </p>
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
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={ILLUSTRATIONS[page][i]} alt="" loading="lazy" />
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
                name={families.find((f) => f.variants.some((v) => v.id === item.model))?.name ?? item.model}
                onReuse={() => reuse(item)}
                onDelete={() => remove(item.id)}
              />
            ))}
          </div>
        )}
      </section>

      {picker && (
        <ModelPicker
          families={families}
          current={family.family}
          onPick={(f) => {
            selectModel(f.variants[0]);
            setPicker(false);
          }}
          onClose={() => setPicker(false)}
        />
      )}
    </div>
  );
}

function Result({
  item,
  name,
  onReuse,
  onDelete,
}: {
  item: CreationView;
  name: string;
  onReuse: () => void;
  onDelete: () => void;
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
      <div className={s.cardFoot}>
        <div className={s.cardText}>
          <span className={s.cardName}>{name}</span>
          {item.prompt ? <span className={s.cardPrompt}>{item.prompt}</span> : null}
        </div>
        <div className={s.cardActions}>
          <button type="button" title={c.reuse} aria-label={c.reuse} onClick={onReuse}>
            <RotateCcw size={14} />
          </button>
          {url && (
            <a href={url} target="_blank" rel="noreferrer" download title={c.download} aria-label={c.download}>
              <Download size={14} />
            </a>
          )}
          {!running && (
            <button type="button" title={c.delete} aria-label={c.delete} onClick={onDelete}>
              <Trash2 size={14} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}

function ModelPicker({
  families,
  current,
  onPick,
  onClose,
}: {
  families: ModelFamily[];
  current: string;
  onPick: (f: ModelFamily) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const c = t.create;
  const [query, setQuery] = useState("");
  const list = families.filter((f) =>
    `${f.name} ${f.maker ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className={s.overlay} onClick={onClose}>
      <div className={s.dialog} role="dialog" aria-label={c.pickModel} onClick={(e) => e.stopPropagation()}>
        <div className={s.dialogHead}>
          <span className={s.dialogTitle}>{c.pickModel}</span>
          <button type="button" className={s.close} aria-label={c.remove} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <label className={s.search}>
          <Search size={15} />
          <input autoFocus value={query} placeholder={c.search} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div className={s.options}>
          {list.map((f) => (
            <button
              key={f.family}
              type="button"
              className={f.family === current ? s.optionOn : s.option}
              onClick={() => onPick(f)}
            >
              <span className={s.optionName}>{f.name}</span>
              <span className={s.optionMeta}>
                {f.maker ? `${f.maker} · ` : ""}
                {f.variants.map((v) => c.variants[v.variant]).join(", ")}
              </span>
              <span className={s.optionPrice}>
                {fmt(c.from, { n: Math.min(...f.variants.map((v) => startingCredits(v))) })}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
