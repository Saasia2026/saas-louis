"use client";

import { ArrowRight, Coins, Download, ImagePlus, LoaderCircle, RotateCcw, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import { SWAP_IMAGE_TYPES } from "@/lib/generation";
import {
  INFLUENCER_PROMPT_MAX,
  canCreateInfluencer,
  influencerCredits,
  presetImage,
} from "@/lib/influencer";
import { createClient } from "@/lib/supabase/client";
import b from "../generate/studio-bar.module.css";
import { uploadSwapFile } from "../generate/swap-input";
import { createInfluencer } from "./actions";

export type CreatedInfluencer = { id: string; path: string; url: string };

// Création d'un influenceur : une description, une photo de départ
// facultative, puis l'image. Même barre en verre que le studio. `prompt` et
// `preset` peuvent être tenus par la page (un exemple cliqué remplit la
// description) ; `onContinue` remplace « Utiliser dans le studio » dans le
// tunnel d'accueil.
export function InfluencerCreator({
  userId,
  credits: initialCredits,
  onCreated,
  onContinue,
  prompt: promptProp,
  onPromptChange,
  preset: presetProp,
  onPresetChange,
}: {
  userId: string;
  credits: number;
  onCreated?: (influencer: CreatedInfluencer) => void;
  onContinue?: (influencer: CreatedInfluencer) => void;
  prompt?: string;
  onPromptChange?: (prompt: string) => void;
  preset?: string | null;
  onPresetChange?: (preset: string | null) => void;
}) {
  const { t } = useI18n();
  const I = t.influencer;
  const router = useRouter();
  const [supabase] = useState(createClient);
  const [promptState, setPromptState] = useState("");
  const prompt = promptProp ?? promptState;
  const setPrompt = onPromptChange ?? setPromptState;
  // Exemple dont la description est partie : il garde son cadrage.
  const [presetState, setPresetState] = useState<string | null>(null);
  const preset = presetProp !== undefined ? presetProp : presetState;
  const setPreset = onPresetChange ?? setPresetState;
  const [photo, setPhoto] = useState<{ path: string; previewUrl: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(0);
  const [result, setResult] = useState<CreatedInfluencer | null>(null);
  const [credits, setCredits] = useState(initialCredits);
  const [pending, startGenerating] = useTransition();
  const [elapsed, setElapsed] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // La création lancée amène l'image à l'écran.
  useEffect(() => {
    if (pending) panel.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [pending]);

  const cost = influencerCredits(Boolean(photo));
  const short = credits < cost;
  const ready = canCreateInfluencer(prompt, Boolean(photo));

  // Secondes écoulées pendant la création, pour patienter.
  useEffect(() => {
    if (!pending) return;
    const start = Date.now();
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => {
      clearInterval(timer);
      setElapsed(0);
    };
  }, [pending]);

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!SWAP_IMAGE_TYPES.includes(file.type)) {
      setError(I.photoFormat);
      return;
    }
    setUploading(true);
    const path = await uploadSwapFile(supabase, userId, file);
    setUploading(false);
    if (!path) {
      setError(I.errors.upload);
      return;
    }
    if (photo) URL.revokeObjectURL(photo.previewUrl);
    setPhoto({ path, previewUrl: URL.createObjectURL(file) });
  }

  function generate() {
    if (pending || uploading || short || !ready) return;
    setError(null);
    setMissing(0);
    setResult(null);
    startGenerating(async () => {
      const res = await createInfluencer({ prompt, photoPath: photo?.path, preset });
      if (!res.ok) {
        if (res.error === "credits") setMissing(res.need ?? cost);
        setError(I.errors[res.error]);
        return;
      }
      const created = { id: res.id, path: res.path, url: res.url };
      setResult(created);
      setCredits(res.credits);
      onCreated?.(created);
      // Solde de la barre du haut.
      router.refresh();
    });
  }

  return (
    <div>
      <form
        className={b.bar}
        onSubmit={(e) => {
          e.preventDefault();
          generate();
        }}
      >
        <div className={b.body}>
          <div className={b.main}>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value.slice(0, INFLUENCER_PROMPT_MAX))}
              onKeyDown={(e) => {
                // Entrée lance, Maj + Entrée va à la ligne.
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  generate();
                }
              }}
              rows={2}
              aria-label={I.promptLabel}
              placeholder={I.promptPlaceholder}
              className={b.input}
            />
            <div className={b.pills}>
              <input
                ref={fileInput}
                type="file"
                accept={SWAP_IMAGE_TYPES.join(",")}
                className="sr-only"
                onChange={(e) => {
                  void pickPhoto(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              {photo ? (
                <span className={b.pill}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo.previewUrl} alt="" className={b.styleDot} />
                  {I.photoShort}
                  <button
                    type="button"
                    title={I.photoRemove}
                    onClick={() => {
                      URL.revokeObjectURL(photo.previewUrl);
                      setPhoto(null);
                    }}
                  >
                    <X />
                    <span className="sr-only">{I.photoRemove}</span>
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className={b.pill}
                  title={I.photoHint}
                  disabled={uploading}
                  onClick={() => fileInput.current?.click()}
                >
                  {uploading ? <LoaderCircle className="animate-spin" /> : <ImagePlus />}
                  {uploading ? I.uploading : I.photoAdd}
                </button>
              )}
              {preset && (
                <span className={b.pill}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={presetImage(preset)} alt="" className={b.styleDot} />
                  {I.example}
                  <button type="button" title={I.exampleRemove} onClick={() => setPreset(null)}>
                    <X />
                    <span className="sr-only">{I.exampleRemove}</span>
                  </button>
                </span>
              )}
            </div>
          </div>
          <button
            type="submit"
            disabled={pending || uploading || short || !ready}
            className={`btn btn-accent ${b.generate}`}
          >
            <span className={b.generateLabel}>
              {pending && <LoaderCircle className="animate-spin" />}
              {I.generate}
            </span>
            <span className={b.price}>
              <Coins aria-hidden />
              {fmt(I.cost, { n: cost })}
            </span>
          </button>
        </div>
      </form>

      <div className={b.notes}>
        <p className="tabular-nums">{fmt(I.balance, { n: credits })}</p>
        {photo && <p>{I.photoHint}</p>}
        {(short || missing > 0) && (
          <p className={b.danger}>
            {fmt(I.missing, { n: missing || cost - credits })}{" "}
            <Link href="/dashboard/credits" className="font-semibold underline">
              {I.recharge}
            </Link>
          </p>
        )}
        {error && !missing && (
          <p role="alert" className={b.danger}>
            {error}
          </p>
        )}
      </div>

      {/* L'image n'apparaît qu'une fois la création lancée. */}
      {(pending || result) && (
        <div ref={panel} className="panel mx-auto mt-6 w-full max-w-[22rem] scroll-mt-24 p-3">
          <div className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-surface-2">
            {result ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={result.url} alt="" className="absolute inset-0 size-full animate-fade-up object-cover" />
            ) : (
              <>
                {(photo || preset) && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photo?.previewUrl ?? presetImage(preset!)}
                    alt=""
                    className="absolute inset-0 size-full scale-105 object-cover opacity-60 blur-xl"
                  />
                )}
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
                  <LoaderCircle className="size-7 animate-spin" />
                  <p className="font-semibold">{I.creating}</p>
                  <p className="text-xs text-muted tabular-nums">{fmt(I.creatingHint, { n: elapsed })}</p>
                </div>
              </>
            )}
          </div>
          {result && (
            <div className="mt-4 space-y-2 px-1 pb-1">
              {onContinue ? (
                <button type="button" onClick={() => onContinue(result)} className="btn btn-primary w-full py-3.5 text-base">
                  {I.continue}
                  <ArrowRight />
                </button>
              ) : (
                <Link href={`/dashboard/generate?influencer=${result.id}`} className="btn btn-primary w-full py-3.5 text-base">
                  {I.use}
                  <ArrowRight />
                </Link>
              )}
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={generate} disabled={short || !ready} className="btn btn-secondary">
                  <RotateCcw />
                  {fmt(I.again, { n: cost })}
                </button>
                <a href={result.url} target="_blank" rel="noreferrer" className="btn btn-secondary">
                  <Download />
                  {I.download}
                </a>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
