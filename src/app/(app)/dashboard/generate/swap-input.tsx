"use client";

import { Plus, Scissors, X } from "lucide-react";
import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { playInline } from "@/app/inline-video";
import { fmt, INTL_LOCALES } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import {
  GENJUTSU_MIN_SECONDS,
  SWAP_IMAGE_TYPES,
  SWAP_PROMPT_MAX,
  SWAP_INPUTS_BUCKET,
  SWAP_MAX_BYTES,
} from "@/lib/generation";
import { createClient } from "@/lib/supabase/client";
import { CameraGlyph, CubeGlyph, GlassBubble, HeadGlyph, ShirtGlyph } from "./bubble-icons";
import { MediaLibrary, type LibraryItem } from "./media-library";
import b from "./studio-bar.module.css";
import { TrimDialog } from "./trim-dialog";

type Supabase = ReturnType<typeof createClient>;

// Fichier déposé dans swap-inputs. `seconds` : durée lue par le navigateur,
// pour afficher le coût (le serveur la remesure) ; NaN s'il ne sait pas la
// lire (certains .mov). `start` et `length` : passage gardé, choisi dans la
// fenêtre de découpe et coupé par le serveur au lancement ; sans `length`,
// le clip part entier. `path` vide : visiteur sans compte, le fichier reste
// dans le navigateur (`file`) jusqu'à sa connexion. Sans `file` : fichier
// repris de la bibliothèque, `previewUrl` est alors une URL signée.
export type SwapFile = {
  path: string;
  previewUrl: string;
  seconds?: number;
  start?: number;
  length?: number;
  file?: File;
};

// Envoie un fichier dans swap-inputs, sous le dossier de l'utilisateur ;
// null si l'envoi échoue.
export async function uploadSwapFile(supabase: Supabase, userId: string, file: File) {
  const path = `${userId}/${crypto.randomUUID()}.${file.name.split(".").pop() ?? "bin"}`;
  // Vidéo sans type déclaré (certains téléphones) : déduit de l'extension.
  const contentType =
    file.type || (/\.(mov|qt)$/i.test(file.name) ? "video/quicktime" : /\.webm$/i.test(file.name) ? "video/webm" : "video/mp4");
  const { error } = await supabase.storage.from(SWAP_INPUTS_BUCKET).upload(path, file, { contentType });
  return error ? null : path;
}

const VIDEO_EXTENSIONS = /\.(mp4|m4v|mov|qt|webm|mkv|avi|3gp|3g2|mts|m2ts|hevc)$/i;

// Vidéo : tout type video/*, ou un fichier sans type (certains téléphones)
// qui porte une extension de vidéo. Image : les formats que Genjutsu lit.
function isAccepted(kind: "video" | "image", file: File) {
  if (kind === "image") return SWAP_IMAGE_TYPES.includes(file.type);
  return file.type.startsWith("video/") || (!file.type && VIDEO_EXTENSIONS.test(file.name));
}

// Photo dans un autre format (HEIC, AVIF, GIF…) : redessinée en JPEG par le
// navigateur. null si le navigateur ne sait pas la lire.
async function toSupportedImage(file: File): Promise<File | null> {
  if (SWAP_IMAGE_TYPES.includes(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) return null;
    return new File([blob], `${file.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, { type: "image/jpeg" });
  } catch {
    return null;
  }
}

export function readDuration(url: string) {
  return new Promise<number>((resolve) => {
    const el = document.createElement("video");
    el.preload = "metadata";
    el.onloadedmetadata = () => resolve(el.duration);
    el.onerror = () => resolve(NaN);
    el.src = url;
  });
}

// Durée gardée : le passage choisi, borné par ce que lit le moteur et par la
// fin du clip. Durée du clip inconnue et rien de choisi : celle du moteur.
export function keptSeconds(file: SwapFile, maxSeconds: number) {
  const rest = Number.isFinite(file.seconds) ? file.seconds! - (file.start ?? 0) : Infinity;
  return Math.min(maxSeconds, file.length ?? Infinity, rest);
}

// Zone de dépôt : avec un compte, elle ouvre la bibliothèque (où déposer un
// nouveau fichier reste le premier choix) ; sans compte, le sélecteur de
// fichiers du navigateur.
function DropZone({
  library,
  onOpen,
  onFiles,
  accept,
  multiple = false,
  disabled = false,
  label,
  title,
  className,
  children,
}: {
  library: boolean;
  onOpen: () => void;
  onFiles: (files: File[]) => void;
  accept: string;
  multiple?: boolean;
  disabled?: boolean;
  label?: string;
  title?: string;
  className: string;
  children: React.ReactNode;
}) {
  if (library) {
    return (
      <button type="button" onClick={onOpen} disabled={disabled} aria-label={label} title={title} className={className}>
        {children}
      </button>
    );
  }
  return (
    <label title={title} className={`cursor-pointer ${className}`}>
      <input
        type="file"
        accept={accept}
        multiple={multiple}
        className="sr-only"
        aria-label={label}
        disabled={disabled}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
      {children}
    </label>
  );
}

// Nom d'une image dans le prompt : @image1, @image2…
export const imageTag = (index: number) => `@image${index + 1}`;

// Zone de saisie du studio, en barre de verre : en haut deux dépôts côte à
// côte (le clip filmé à reprendre, puis les images, citées dans le prompt par
// @image1, @image2…), dessous le prompt unique, les réglages (`pills`) et le
// bouton (`action`). Le serveur tire du prompt qui remplace qui (planSwapCast).
export function SwapInput({
  userId,
  video,
  onVideo,
  images,
  onImages,
  maxImages,
  maxSeconds,
  imagesOptional = false,
  prompt,
  onPrompt,
  canTrim = true,
  pills,
  action,
}: {
  // null : visiteur sans compte, rien n'est envoyé avant sa connexion.
  userId: string | null;
  video: SwapFile | null;
  onVideo: (file: SwapFile | null) => void;
  images: SwapFile[];
  onImages: Dispatch<SetStateAction<SwapFile[]>>;
  maxImages: number;
  // Durée gardée au plus, selon le moteur choisi.
  maxSeconds: number;
  // Style choisi : les images ne sont plus obligatoires.
  imagesOptional?: boolean;
  prompt: string;
  onPrompt: (text: string) => void;
  // Faux pour un plan prêt : son passage est fixé.
  canTrim?: boolean;
  // Réglages en pastilles, sous le prompt, et le bouton de lancement à droite.
  pills?: React.ReactNode;
  action?: React.ReactNode;
}) {
  const [supabase] = useState(createClient);
  const { t, locale } = useI18n();
  const B = t.studioBar;
  const [uploading, setUploading] = useState<"video" | "images" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canAdd = images.length < maxImages;
  // Bibliothèque ouverte, et pour quelle case.
  const [library, setLibrary] = useState<"video" | "images" | null>(null);
  // Fichier glissé au-dessus d'une case.
  const [drop, setDrop] = useState<"video" | "images" | null>(null);
  // Fenêtre de découpe : le clip à découper et, s'il vient d'être déposé,
  // son envoi encore en cours.
  const [trim, setTrim] = useState<{ file: SwapFile; stored?: Promise<string | null> } | null>(null);
  const [placing, setPlacing] = useState(false);
  const hasLibrary = Boolean(userId);
  const minSeconds = GENJUTSU_MIN_SECONDS;
  const trimmable = (seconds: number | undefined) =>
    canTrim && Number.isFinite(seconds) && seconds! > minSeconds + 0.3;

  // Fichier accepté ; null si refusé (erreur affichée). Toute vidéo et toute
  // image sont prises telles quelles ; seules les photos dans un format que
  // Genjutsu ne lit pas (HEIC d'iPhone…) sont converties en JPEG.
  async function check(kind: "video" | "image", picked: File) {
    const file = kind === "image" ? await toSupportedImage(picked) : picked;
    if (!file || !isAccepted(kind, file)) return (setError(t.generateErrors.swapFormat), null);
    if (file.size > SWAP_MAX_BYTES) return (setError(t.generateErrors.swapTooBig), null);
    return file;
  }

  // Dépôt dans swap-inputs ; un visiteur garde le fichier dans son navigateur.
  const store = (file: File) => (userId ? uploadSwapFile(supabase, userId, file) : Promise.resolve(""));

  async function upload(picked: File) {
    const file = await check("image", picked);
    if (!file) return null;
    const previewUrl = URL.createObjectURL(file);
    const stored = await store(file);
    if (stored === null) {
      URL.revokeObjectURL(previewUrl);
      setError(t.generateErrors.swapUpload);
      return null;
    }
    return { path: stored, previewUrl, start: 0, file } satisfies SwapFile;
  }

  // Le clip entre dans le studio, une fois son envoi fini. `cut` : passage
  // choisi dans la fenêtre de découpe ; absent, le clip part entier.
  async function place(file: SwapFile, stored?: Promise<string | null>, cut?: { start: number; length: number }) {
    setPlacing(true);
    const path = stored ? await stored : file.path;
    setPlacing(false);
    setUploading(null);
    setTrim(null);
    if (path === null) {
      URL.revokeObjectURL(file.previewUrl);
      setError(t.generateErrors.swapUpload);
      return;
    }
    if (video && video.previewUrl !== file.previewUrl) URL.revokeObjectURL(video.previewUrl);
    onVideo({ ...file, path, start: cut?.start ?? 0, length: cut?.length });
  }

  // Clip déposé : la fenêtre de découpe s'ouvre aussitôt sur l'aperçu local,
  // l'envoi continue derrière.
  async function pickVideo(picked: File | undefined) {
    if (!picked) return;
    setError(null);
    const file = await check("video", picked);
    if (!file) return;
    setUploading("video");
    const previewUrl = URL.createObjectURL(file);
    const stored = store(file);
    const seconds = await readDuration(previewUrl);
    const next: SwapFile = { path: "", previewUrl, seconds, start: 0, file };
    if (trimmable(seconds)) setTrim({ file: next, stored });
    else await place(next, stored);
  }

  // Clip repris de la bibliothèque : déjà déposé, il ne manque que sa durée.
  async function pickLibraryVideo(item: LibraryItem) {
    setError(null);
    setUploading("video");
    const seconds = await readDuration(item.url);
    const next: SwapFile = { path: item.path, previewUrl: item.url, seconds, start: 0 };
    if (trimmable(seconds)) {
      setUploading(null);
      setTrim({ file: next });
    } else await place(next);
  }

  // Fenêtre fermée sans choisir : un clip tout juste déposé n'entre pas dans
  // le studio (il reste dans la bibliothèque), le clip déjà en place ne change pas.
  function closeTrim() {
    if (trim && trim.file.previewUrl !== video?.previewUrl) URL.revokeObjectURL(trim.file.previewUrl);
    setTrim(null);
    setUploading(null);
  }

  // Fichiers repris de la bibliothèque ou déposés depuis elle.
  function fromLibrary(items: LibraryItem[]) {
    const slot = library;
    setLibrary(null);
    if (slot === "video") void pickLibraryVideo(items[0]);
    else {
      onImages((current) =>
        [
          ...current,
          ...items
            .filter((item) => !current.some((c) => c.path === item.path))
            .map((item) => ({ path: item.path, previewUrl: item.url })),
        ].slice(0, maxImages),
      );
    }
  }

  function uploadFromLibrary(files: File[]) {
    const slot = library;
    setLibrary(null);
    if (slot === "video") void pickVideo(files[0]);
    else void addImages(files);
  }

  // Plusieurs images d'un coup, dans la limite des places restantes.
  async function addImages(files: File[]) {
    const list = files.slice(0, maxImages - images.length);
    if (!list.length) return;
    setError(null);
    setUploading("images");
    for (const file of list) {
      const next = await upload(file);
      if (next) onImages((current) => (current.length < maxImages ? [...current, next] : current));
    }
    setUploading(null);
  }

  // Les images suivantes prennent un numéro de moins : le prompt suit, et la
  // mention de l'image retirée disparaît.
  function removeImage(index: number) {
    URL.revokeObjectURL(images[index].previewUrl);
    onImages((current) => current.filter((_, i) => i !== index));
    const removed = index + 1;
    onPrompt(
      prompt.replace(/@image(\d+)\b/gi, (tag, n) => {
        const k = Number(n);
        return k === removed ? "" : k > removed ? imageTag(k - 2) : tag;
      }),
    );
  }

  // Glisser-déposer un fichier sur une case, avec ou sans compte.
  const dropTarget = (slot: "video" | "images") => ({
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      if (uploading === null) setDrop(slot);
    },
    onDragLeave: () => setDrop(null),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDrop(null);
      if (uploading !== null) return;
      const files = Array.from(e.dataTransfer.files);
      if (slot === "video") void pickVideo(files[0]);
      else void addImages(files);
    },
  });

  return (
    <div className={b.bar}>
      <div className={b.slots}>
        {/* Dépôt 1 : le clip à transformer. */}
        <div className={`${b.slot} ${drop === "video" ? b.dropping : ""}`} {...dropTarget("video")}>
          {video ? (
            <ClipRow
              file={video}
              maxSeconds={maxSeconds}
              readyLabel={B.clipReady}
              removeLabel={t.studio.removeVideo}
              expandLabel={t.studio.expandVideo}
              trimLabel={t.studio.trimButton}
              onTrim={trimmable(video.seconds) ? () => setTrim({ file: video }) : undefined}
              onRemove={() => {
                URL.revokeObjectURL(video.previewUrl);
                onVideo(null);
              }}
            />
          ) : (
            <DropZone
              library={hasLibrary}
              onOpen={() => setLibrary("video")}
              onFiles={(files) => pickVideo(files[0])}
              accept="video/*"
              disabled={uploading !== null}
              title={fmt(t.studio.videoHint, { max: maxSeconds })}
              className={b.slotButton}
            >
              <GlassBubble className={b.bubble}>
                <CameraGlyph className={b.glyph} />
              </GlassBubble>
              <span className={b.slotText}>
                <b>{B.clipTitle}</b>
                <small>
                  {fmt(t.studio.videoDropSub, {
                    min: GENJUTSU_MIN_SECONDS.toLocaleString(INTL_LOCALES[locale]),
                    max: maxSeconds,
                  })}
                </small>
              </span>
              {uploading === "video" && <span className={b.busy}>{t.studio.uploading}</span>}
            </DropZone>
          )}
        </div>

        {/* Dépôt 2 : personnage, objet, tenue ou lieu, en vrac. */}
        <div className={`${b.slot} ${drop === "images" ? b.dropping : ""}`} {...dropTarget("images")}>
          {!images.length ? (
            <DropZone
              library={hasLibrary}
              onOpen={() => setLibrary("images")}
              onFiles={addImages}
              accept="image/*"
              multiple
              disabled={uploading !== null}
              label={t.studio.addImages}
              title={`${t.studio.addImages} · ${fmt(t.studio.imagesLimit, { max: maxImages })}`}
              className={b.slotButton}
            >
              <span className={b.trio}>
                <GlassBubble className={b.bubble}>
                  <HeadGlyph className={b.glyph} />
                </GlassBubble>
                <GlassBubble className={b.bubble}>
                  <ShirtGlyph className={b.glyph} />
                </GlassBubble>
                <GlassBubble className={b.bubble}>
                  <CubeGlyph className={b.glyph} />
                </GlassBubble>
              </span>
              <span className={b.slotText}>
                <b>{B.imagesTitle}</b>
                <small>{imagesOptional ? B.imagesOptional : fmt(B.imagesHint, { n: maxImages })}</small>
              </span>
              {uploading === "images" && <span className={b.busy}>{t.studio.uploading}</span>}
            </DropZone>
          ) : (
            <div className={b.filled}>
              <div className={b.pictures}>
                {images.map((f, i) => (
                  <span key={f.previewUrl} className={b.picture} title={imageTag(i)}>
                    {/* Aperçu local (blob:) : pas d'optimisation Next. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={f.previewUrl} alt={imageTag(i)} />
                    <button
                      type="button"
                      className={b.pictureX}
                      onClick={() => removeImage(i)}
                      aria-label={t.studio.removePhoto}
                      title={t.studio.removePhoto}
                    >
                      <X />
                    </button>
                  </span>
                ))}
                {canAdd && (
                  <DropZone
                    library={hasLibrary}
                    onOpen={() => setLibrary("images")}
                    onFiles={addImages}
                    accept="image/*"
                    multiple
                    disabled={uploading !== null}
                    label={t.studio.addImages}
                    title={`${t.studio.addImages} · ${fmt(t.studio.imagesLimit, { max: maxImages })}`}
                    className={b.addTile}
                  >
                    {uploading === "images" ? <span className={b.spinner} /> : <Plus />}
                  </DropZone>
                )}
              </div>
              <small className={b.count}>
                {images.length}/{maxImages}
              </small>
            </div>
          )}
        </div>
      </div>

      {error && <p className={b.error}>{error}</p>}

      <div className={b.body}>
        <div className={b.main}>
          <PromptBox
            value={prompt}
            onChange={onPrompt}
            placeholder={B.placeholder}
            images={images}
            hasVideo={Boolean(video)}
          />
          {pills && <div className={b.pills}>{pills}</div>}
        </div>
        {action}
      </div>

      {library && userId && (
        <MediaLibrary
          userId={userId}
          kind={library === "video" ? "video" : "image"}
          max={library === "images" ? maxImages - images.length : 1}
          taken={library === "images" ? images.map((f) => f.path) : []}
          onPick={fromLibrary}
          onUpload={uploadFromLibrary}
          onClose={() => setLibrary(null)}
        />
      )}
      {trim && (
        <TrimDialog
          src={trim.file.previewUrl}
          duration={trim.file.seconds!}
          initial={{ start: trim.file.start ?? 0, length: trim.file.length }}
          minSeconds={minSeconds}
          maxSeconds={maxSeconds}
          busy={placing}
          onConfirm={(start, length) => place(trim.file, trim.stored, { start, length })}
          onSkip={() => place(trim.file, trim.stored)}
          onClose={closeTrim}
        />
      )}
    </div>
  );
}

// Le clip déposé, sur une ligne : l'aperçu en boucle sur le passage gardé
// (un clic l'agrandit), le passage gardé, puis découper et retirer.
function ClipRow({
  file,
  maxSeconds,
  onRemove,
  onTrim,
  readyLabel,
  removeLabel,
  expandLabel,
  trimLabel,
}: {
  file: SwapFile;
  maxSeconds: number;
  onRemove: () => void;
  // Rouvre la fenêtre de découpe ; absent quand il n'y a rien à découper.
  onTrim?: () => void;
  readyLabel: string;
  removeLabel: string;
  expandLabel: string;
  trimLabel: string;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLVideoElement>(null);

  function expand() {
    const el = ref.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (!el) return;
    if (el.requestFullscreen) el.requestFullscreen().catch(() => el.webkitEnterFullscreen?.());
    else el.webkitEnterFullscreen?.();
  }

  // Clip plus long que ce que lit le moteur, sans passage choisi : il part
  // entier, le moteur n'en garde que le début.
  const cut = file.length === undefined && (file.seconds ?? 0) > maxSeconds + 0.5;
  const span = !Number.isFinite(file.seconds)
    ? ""
    : file.length === undefined
      ? clock(file.seconds!)
      : `${clock(file.start ?? 0)} – ${clock((file.start ?? 0) + keptSeconds(file, maxSeconds))}`;

  return (
    <div className={b.filled}>
      <button type="button" className={b.clipThumb} onClick={expand} aria-label={expandLabel} title={expandLabel}>
        <SegmentPreview file={file} maxSeconds={maxSeconds} videoRef={ref} />
      </button>
      <div className={b.filledText}>
        <b>{readyLabel}</b>
        <small>
          {cut ? fmt(t.studio.firstSecondsOnly, { seconds: Math.round(file.seconds!), max: maxSeconds }) : span}
        </small>
      </div>
      {onTrim && (
        <button type="button" className={b.remove} onClick={onTrim} aria-label={trimLabel} title={trimLabel}>
          <Scissors />
        </button>
      )}
      <button type="button" className={b.remove} onClick={onRemove} aria-label={removeLabel} title={removeLabel}>
        <X />
      </button>
    </div>
  );
}

// Aperçu du clip, en boucle sur le passage gardé.
function SegmentPreview({
  file,
  maxSeconds,
  videoRef,
}: {
  file: SwapFile;
  maxSeconds: number;
  videoRef: RefObject<HTMLVideoElement | null>;
}) {
  const start = file.start ?? 0;
  const end = start + keptSeconds(file, maxSeconds);
  return (
    <video
      ref={videoRef}
      src={file.previewUrl}
      muted
      autoPlay
      playsInline
      webkit-playsinline=""
      onLoadedMetadata={(e) => {
        e.currentTarget.currentTime = start;
      }}
      onTimeUpdate={(e) => {
        const el = e.currentTarget;
        if (el.currentTime < start - 0.3 || el.currentTime >= end) {
          el.currentTime = start;
          playInline(el);
        }
      }}
      onEnded={(e) => {
        e.currentTarget.currentTime = start;
        playInline(e.currentTarget);
      }}
    />
  );
}

// Le prompt unique. Taper « @ » propose les images déposées (et le clip) :
// un clic ou Entrée insère @image1, @image2…
function PromptBox({
  value,
  onChange,
  placeholder,
  images,
  hasVideo,
}: {
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  images: SwapFile[];
  hasVideo: boolean;
}) {
  const { t } = useI18n();
  const area = useRef<HTMLTextAreaElement>(null);
  // Mot « @… » en cours de frappe juste avant le curseur, et sa position.
  const [mention, setMention] = useState<{ query: string; at: number } | null>(null);
  const [active, setActive] = useState(0);

  const options = [
    ...images.map((f, i) => ({ tag: imageTag(i), preview: f.previewUrl })),
    ...(hasVideo ? [{ tag: "@video", preview: null }] : []),
  ].filter((o) => mention && o.tag.slice(1).toLowerCase().startsWith(mention.query.toLowerCase()));

  function track(el: HTMLTextAreaElement) {
    const before = el.value.slice(0, el.selectionStart);
    const match = /(^|\s)@(\w*)$/.exec(before);
    setMention(match ? { query: match[2], at: before.length - match[2].length - 1 } : null);
    setActive(0);
  }

  function insert(tag: string) {
    const el = area.current;
    if (!el || !mention) return;
    const end = mention.at + 1 + mention.query.length;
    const next = `${value.slice(0, mention.at)}${tag} ${value.slice(end)}`;
    onChange(next);
    setMention(null);
    const caret = mention.at + tag.length + 1;
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  return (
    <div className={b.promptWrap}>
      <textarea
        ref={area}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          track(e.target);
        }}
        onClick={(e) => track(e.currentTarget)}
        onKeyUp={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") track(e.currentTarget);
        }}
        onBlur={() => setTimeout(() => setMention(null), 150)}
        onKeyDown={(e) => {
          if (!mention || !options.length) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => (a + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
          } else if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            insert(options[Math.min(active, options.length - 1)].tag);
          } else if (e.key === "Escape") {
            setMention(null);
          }
        }}
        maxLength={SWAP_PROMPT_MAX}
        rows={2}
        placeholder={placeholder}
        className={b.input}
      />
      {/* Le compteur n'apparaît qu'à l'approche de la limite. */}
      {value.length > SWAP_PROMPT_MAX * 0.8 && (
        <p className={b.count}>
          {fmt(t.studioBar.promptCount, {
            n: value.length.toLocaleString(),
            max: SWAP_PROMPT_MAX.toLocaleString(),
          })}
        </p>
      )}
      {mention && options.length > 0 && (
        <ul role="listbox" className={b.mentions}>
          {options.map((o, i) => (
            <li key={o.tag} role="option" aria-selected={i === active}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(o.tag)}
                className={b.mention}
              >
                {o.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={o.preview} alt="" />
                ) : (
                  <GlassBubble className={b.mentionBubble}>
                    <CameraGlyph className={b.mentionGlyph} />
                  </GlassBubble>
                )}
                {o.tag}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function clock(seconds: number) {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
