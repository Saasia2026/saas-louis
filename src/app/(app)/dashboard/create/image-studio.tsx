"use client";

import { ChevronDown, ImagePlus, Loader2, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { BackdropPhoto } from "@/app/backdrop-photo";
import { DirectorButton } from "./director-button";
import { KindSwitch } from "./kind-switch";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import type { CatalogModel, ModelFamily, ModelField } from "@/lib/model-rules";
import type { CreationView } from "./actions";
import { SelectPill } from "./cinema-studio";
import { Result } from "./creator";
import { ModelLogo } from "./model-logo";
import { ModelMenu } from "./model-menu";
import s from "./studio.module.css";
import { ACCEPT, useCreation, type MediaField } from "./use-creation";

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
}: {
  families: ModelFamily[];
  initial: CreationView[];
  userId: string;
  start?: string;
  edit?: boolean;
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

  const studio = useCreation({ families: scoped, initial, userId, start: startId });
  const { family, model, params, setParam, media, cost, empty, pending, busyUpload, missing, error, items } = studio;
  const [menu, setMenu] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const modelPill = useRef<HTMLSpanElement>(null);

  if (!family || !model) return null;

  const editVariant = family.variants.find((v) => v.variant === "edit");
  const target = imageField(model) ? model : editVariant;
  const field = imageField(model);
  const images = field ? (media[field.key] ?? []) : [];

  function pickFiles(list: FileList | File[] | null) {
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
              />
            ))}
          </section>
        )}
      </div>

      <div className={s.dock}>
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
        <div
          className={s.composer}
          onDragOver={(e) => target && e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            pickFiles(e.dataTransfer.files);
          }}
        >
          <KindSwitch current="image" layout="stack" />
          <div className={s.main}>
            {images.length > 0 && (
              <div className={s.refs}>
                {images.map((u, i) => (
                  <div key={u.path} className={s.ref}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={u.url} alt="" />
                    <button type="button" aria-label={c.remove} onClick={() => removeImage(i)}>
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
              maxLength={5000}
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
                disabled={!target || busyUpload}
                aria-label={c.addImage}
                title={target ? c.addImage : c.textOnly}
                onClick={() => files.current?.click()}
              >
                {busyUpload ? <Loader2 size={16} className={s.spin} /> : <ImagePlus size={16} />}
              </button>
              <input
                ref={files}
                type="file"
                hidden
                multiple={(imageField(target)?.max ?? 1) > 1}
                accept={ACCEPT.image}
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
                    families={scoped}
                    current={family.family}
                    anchor={modelPill}
                    placement="up"
                    onPick={pickFamily}
                    onClose={() => setMenu(false)}
                  />
                )}
              </span>
              {settings.map((f) => {
                const options =
                  f.kind === "enum"
                    ? f.options
                    : Array.from({ length: Math.min(30, f.max - f.min + 1) }, (_, i) => String(f.min + i));
                return (
                  <SelectPill
                    key={f.key}
                    value={params[f.key] ?? ""}
                    options={options}
                    format={plain.has(f.key) ? undefined : (v) => `${label(f.key)} ${v}`}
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
