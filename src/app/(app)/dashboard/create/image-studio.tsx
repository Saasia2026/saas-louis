"use client";

import { ChevronDown, ImagePlus, Loader2, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { BackdropPhoto } from "@/app/backdrop-photo";
import { DirectorButton } from "./director-button";
import { KindSwitch } from "./kind-switch";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { SubscriptionPlan } from "@/lib/credit-packs";
import { draftFinalizer, promptMax, type CatalogModel, type MediaKind, type ModelFamily, type ModelField } from "@/lib/model-rules";
import type { CreationView } from "./actions";
import { SelectPill } from "./cinema-studio";
import { Result } from "./creator";
import { ModelLogo } from "./model-logo";
import { ModelMenu } from "./model-menu";
import s from "./studio.module.css";
import { ACCEPT, useCreation, useKinds, type MediaField } from "./use-creation";

// Créer et modifier une image, comme la page de référence : toile pleine
// largeur (photo de fond et titre, puis les rendus) et zone de saisie
// flottante en bas. Ajouter une image fait passer le modèle sur sa version
// « modifier » quand il en a une.

const imageField = (m?: CatalogModel) =>
  m?.fields.find((f): f is MediaField => f.kind === "media" && f.media === "image");

export function ImageStudio({
  families,
  initial,
  userId,
  start,
  edit,
  plan = null,
}: {
  families: ModelFamily[];
  initial: CreationView[];
  userId: string;
  start?: string;
  edit?: boolean;
  // Abonnement du compte (voir plan-access.ts) ; null sans abonnement.
  plan?: SubscriptionPlan | null;
}) {
  const { t } = useI18n();
  const c = t.create;
  const label = (key: string) => (c.fields as Record<string, string>)[key] ?? key.replace(/_/g, " ");

  // Modifier une image : seulement les modèles qui lisent une image, en
  // commençant sur leur version « modifier ».
  const scoped = useMemo(
    () => (edit ? families.filter((f) => f.variants.some((v) => imageField(v)?.required)) : families),
    [edit, families],
  );
  const startId = useMemo(() => {
    if (start || !edit) return start;
    return scoped[0]?.variants.find((v) => v.variant === "edit")?.id;
  }, [edit, scoped, start]);

  const studio = useCreation({ families: scoped, initial, userId, start: startId, page: "image", plan });
  const kinds = useKinds(scoped, studio);
  const { family, model, params, setParam, media, cost, empty, pending, busyUpload, missing, error, planBlocked, items } = studio;
  const [menu, setMenu] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const modelPill = useRef<HTMLSpanElement>(null);

  if (!family || !model) return null;

  // Bascule sur un modèle vidéo : la même barre, avec ses fichiers (images,
  // vidéos, sons) et ses réglages (durée, son).
  const isVideo = model.output === "video";
  const editVariant = family.variants.find((v) => v.variant === "edit");
  const target = imageField(model) ? model : editVariant;
  const field = imageField(model);
  const images = field ? (media[field.key] ?? []) : [];
  const mediaFields = model.fields.filter((f): f is MediaField => f.kind === "media");
  const uploads = isVideo
    ? mediaFields.flatMap((f) => (media[f.key] ?? []).map((u, i) => ({ ...u, key: f.key, index: i })))
    : images.map((u, i) => ({ ...u, key: field?.key ?? "", index: i }));
  const kindsOf = (m: CatalogModel) => new Set(m.fields.flatMap((f) => (f.kind === "media" ? [f.media] : [])));
  const videoKinds = new Set(family.variants.flatMap((v) => [...kindsOf(v)]));
  const canAdd = isVideo ? videoKinds.size > 0 : Boolean(target);

  // Modèle vidéo : chaque fichier va dans le champ qui lit son type, en
  // passant sur la version du modèle qui le lit si besoin.
  function pickVideoFiles(list: FileList | File[]) {
    if (!model || !family) return;
    const files = Array.from(list);
    const kindOf = (f: File): MediaKind =>
      f.type.startsWith("video/") ? "video" : f.type.startsWith("audio/") ? "audio" : "image";
    const kind = kindOf(files[0]);
    if (kindsOf(model).has(kind)) {
      void studio.addAny(files);
      return;
    }
    const next = family.variants.find((v) => kindsOf(v).has(kind));
    const f = next?.fields.find((x): x is MediaField => x.kind === "media" && x.media === kind);
    if (!next || !f) return;
    studio.selectModel(next);
    void studio.addFiles(f, files.filter((file) => kindOf(file) === kind));
  }

  function pickFiles(list: FileList | File[] | null) {
    if (isVideo) {
      if (list?.length) pickVideoFiles(list);
      return;
    }
    if (!target || !list?.length) return;
    const f = imageField(target);
    if (!f) return;
    if (target.id !== model?.id) studio.selectModel(target);
    void studio.addFiles(f, list);
  }

  function removeImage(index: number) {
    if (!field) return;
    studio.removeFile(field.key, index);
    // Plus d'image : retour à la version « texte » du modèle.
    if (!edit && images.length === 1 && model?.variant === "edit") {
      const text = family?.variants.find((v) => v.variant === "text");
      if (text) studio.selectModel(text);
    }
  }

  function pickFamily(f: ModelFamily) {
    if (isVideo) {
      const same = f.variants.find((v) => v.variant === model?.variant);
      studio.selectModel(same ?? f.variants[0]);
      setMenu(false);
      return;
    }
    const wantsEdit = edit || images.length > 0;
    const next = (wantsEdit && f.variants.find((v) => v.variant === "edit")) || f.variants[0];
    studio.selectModel(next);
    setMenu(false);
  }

  const settings = model.fields.filter(
    (f): f is Extract<ModelField, { kind: "enum" | "int" }> => f.kind === "enum" || f.kind === "int",
  );
  const toggles = model.fields.filter((f): f is Extract<ModelField, { kind: "bool" }> => f.kind === "bool");
  const texts = model.fields.filter((f) => f.kind === "text");
  const plain = new Set(["aspect_ratio", "resolution"]);
  const show = (key: string, v: string) => {
    if (model && key === "resolution" && draftFinalizer(model, { resolution: v })) return fmt(c.draft, { q: v });
    return plain.has(key) ? v : `${label(key)} ${v}`;
  };

  return (
    <div className={s.page}>
      <div className={s.stage}>
        {items.length === 0 ? (
          <div className={s.hero}>
            {/* Fond : une photo en panneau fondu (plein écran sur téléphone). */}
            <BackdropPhoto src="/photos/blue-eye.jpg" focus="50% 25%" dim />
            <h1 className={s.title}>
              {edit ? c.editTitle : c.startWith}{" "}
              <span className={s.titleAccent}>{family.name}</span>
            </h1>
            <p className={s.subtitle}>{edit ? c.editHint : c.imageHint}</p>
          </div>
        ) : (
          <section className={s.results} aria-label={c.history}>
            {items.map((item) => (
              <Result
                key={item.id}
                item={item}
                name={studio.nameOf(item)}
                onReuse={() => studio.reuse(item)}
                onDelete={() => studio.remove(item.id)}
                finalize={studio.finalizeOf(item)}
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
        <div
          className={s.composer}
          onDragOver={(e) => canAdd && e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            pickFiles(e.dataTransfer.files);
          }}
        >
          {!edit && kinds.both && <KindSwitch current={kinds.kind} layout="stack" onPick={kinds.pick} />}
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
                    <button
                      type="button"
                      aria-label={c.remove}
                      onClick={() => (isVideo ? studio.removeFile(u.key, u.index) : removeImage(u.index))}
                    >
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
              placeholder={c.placeholder}
              maxLength={isVideo ? promptMax(model.fields.find((f): f is Extract<ModelField, { kind: "prompt" }> => f.kind === "prompt") ?? { kind: "prompt" }) : 5000}
              onChange={(e) => setParam("prompt", e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !missing) studio.generate();
              }}
            />

            <DirectorButton
              model={model}
              params={params}
              media={media}
              placement="above"
              onPrompt={(prompt) => setParam("prompt", prompt)}
            />

            {texts.length > 0 && (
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

            <div className={s.bar}>
              <button
                type="button"
                className={s.round}
                disabled={!canAdd || busyUpload}
                aria-label={c.addImage}
                title={canAdd ? c.addImage : c.textOnly}
                onClick={() => files.current?.click()}
              >
                {busyUpload ? <Loader2 size={16} className={s.spin} /> : <ImagePlus size={16} />}
              </button>
              <input
                ref={files}
                type="file"
                hidden
                multiple={isVideo || (imageField(target)?.max ?? 1) > 1}
                accept={isVideo ? [...videoKinds].map((k) => ACCEPT[k]).join(",") : ACCEPT.image}
                onChange={(e) => {
                  pickFiles(e.target.files);
                  e.target.value = "";
                }}
              />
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
            </div>
          </div>

          <button
            type="button"
            className={s.generate}
            disabled={pending || busyUpload || missing}
            onClick={() => studio.generate()}
          >
            <span className={s.generateLabel}>{c.generate}</span>
            {!empty && (
              <span className={s.generateCost}>
                {pending ? <Loader2 size={13} className={s.spin} /> : <Sparkles size={13} />}
                {fmt("{n}", { n: cost })}
              </span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
