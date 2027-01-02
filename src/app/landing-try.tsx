"use client";

import { Film, Loader2, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import { DEFAULT_GENJUTSU_MODEL, DEFAULT_SWAP_QUALITY, SWAP_MAX_BYTES, TRIAL_SECONDS } from "@/lib/generation";
import { saveDraft } from "./(app)/dashboard/generate/draft";
import { isAccepted, readDuration, toSupportedImage } from "./(app)/dashboard/generate/media-files";
import s from "./landing.module.css";

type Picked = { file: File; url: string; seconds?: number };
type Kind = "video" | "image";

// Studio posé sur l'accueil : le visiteur dépose son clip et son personnage
// avant toute inscription. Rien n'est envoyé d'ici : le projet est gardé dans
// son navigateur (voir draft.ts) et l'attend dans le studio une fois connecté.
export function TryCard({
  loggedIn,
  free,
  onEngage,
}: {
  loggedIn: boolean;
  // Il reste des aperçus gratuits aujourd'hui.
  free: boolean;
  // Premier geste sur la carte : la frise cesse d'avancer toute seule.
  onEngage: () => void;
}) {
  const { t } = useI18n();
  const T = t.trial;
  const router = useRouter();
  const [video, setVideo] = useState<Picked | null>(null);
  const [image, setImage] = useState<Picked | null>(null);
  const [drop, setDrop] = useState<Kind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  // Aperçus libérés en quittant la page.
  const urls = useRef<string[]>([]);
  useEffect(() => {
    const list = urls.current;
    return () => list.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  async function pick(kind: Kind, picked: File | undefined) {
    if (!picked) return;
    onEngage();
    setError(null);
    const file = kind === "image" ? await toSupportedImage(picked) : picked;
    if (!file || !isAccepted(kind, file)) return setError(t.generateErrors.swapFormat);
    if (file.size > SWAP_MAX_BYTES) return setError(t.generateErrors.swapTooBig);
    const url = URL.createObjectURL(file);
    urls.current.push(url);
    if (kind === "image") return setImage({ file, url });
    // Durée illisible (certains .mov) : le serveur la mesurera.
    const seconds = await readDuration(url);
    if (seconds < TRIAL_SECONDS) return setError(fmt(T.tooShort, { s: TRIAL_SECONDS }));
    setVideo({ file, url, seconds });
  }

  async function go() {
    if (!video || !image || leaving) return;
    setLeaving(true);
    const kept = await saveDraft({
      video: { file: video.file, seconds: video.seconds, start: 0 },
      images: [{ file: image.file }],
      decor: null,
      mode: "replace",
      model: DEFAULT_GENJUTSU_MODEL,
      quality: DEFAULT_SWAP_QUALITY,
      fidelity: false,
      instructions: "",
      length: null,
    });
    if (!kept) {
      setLeaving(false);
      return setError(T.notKept);
    }
    const studio = `/dashboard/generate${free ? "?trial=1" : ""}`;
    router.push(loggedIn ? studio : `/login?next=${encodeURIComponent(studio)}&from=studio`);
  }

  const slot = (kind: Kind, value: Picked | null, title: string, sub: string) => (
    <label
      className={`${s.trySlot} ${value ? s.tryFilled : ""} ${drop === kind ? s.tryDrop : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDrop(kind);
      }}
      onDragLeave={() => setDrop(null)}
      onDrop={(e) => {
        e.preventDefault();
        setDrop(null);
        void pick(kind, e.dataTransfer.files[0]);
      }}
    >
      <input
        type="file"
        accept={`${kind}/*`}
        aria-label={title}
        onClick={onEngage}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          void pick(kind, file);
        }}
      />
      {value &&
        (kind === "video" ? (
          <video src={`${value.url}#t=0.1`} muted loop autoPlay playsInline />
        ) : (
          // Aperçu local (blob:) : pas d'optimisation Next.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={value.url} alt="" />
        ))}
      <span className={s.trySlotText}>
        {!value && (kind === "video" ? <Film aria-hidden /> : <UserRound aria-hidden />)}
        <b>{title}</b>
        <small>{value ? T.change : sub}</small>
      </span>
    </label>
  );

  return (
    <form
      data-studio
      className={`${s.card} ${s.try}`}
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <div className={s.trySlots}>
        {slot("video", video, T.clip, fmt(T.clipSub, { s: TRIAL_SECONDS }))}
        {slot("image", image, T.photo, T.photoSub)}
      </div>
      <button type="submit" disabled={!video || !image || leaving} className={`${s.pill} ${s.hot} ${s.tryGo}`}>
        {leaving && <Loader2 className="animate-spin" aria-hidden />}
        {T.go}
      </button>
      {error ? (
        <p role="alert" className={s.tryError}>
          {error}
        </p>
      ) : (
        <p className={s.tryNote}>{free ? fmt(T.cardFree, { s: TRIAL_SECONDS }) : T.cardPaid}</p>
      )}
    </form>
  );
}
