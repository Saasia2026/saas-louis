"use client";

import { Clapperboard, Plus, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useRef, useState, type DragEvent } from "react";
import { useI18n } from "@/i18n/provider";
import { formatTime, ROOM_MAX_SECONDS, ROOM_MIN_SECONDS } from "@/lib/edit-room-rules";
import { SWAP_MAX_BYTES } from "@/lib/generation";
import type { CatalogModel } from "@/lib/model-rules";
import { createClient } from "@/lib/supabase/client";
import { readDuration } from "../../generate/media-files";
import { uploadSwapFile } from "../../generate/swap-input";
import { RoomEditor, ToolCards } from "./room-editor";
import { createRoom, deleteRoom, openRoom, type RoomSummary, type RoomView } from "./room-actions";
import s from "./room.module.css";

// Editing Room : dépôt d'une vidéo, liste des montages, et le montage ouvert
// (lecteur, timeline, outils).

const VIDEO_EXTENSIONS = /\.(mp4|m4v|mov|qt|webm|mkv)$/i;

export function EditingRoom({
  userId,
  credits,
  ready,
  rooms: initialRooms,
  initial,
  models,
}: {
  userId: string;
  credits: number;
  ready: boolean;
  rooms: RoomSummary[];
  initial: RoomView | null;
  models: CatalogModel[];
}) {
  const { t } = useI18n();
  const r = t.room;
  const [room, setRoom] = useState<RoomView | null>(initial);
  const [rooms, setRooms] = useState(initialRooms);
  const [view, setView] = useState<"editor" | "rooms">("editor");
  const [preparing, setPreparing] = useState<{ url: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  function remember(id: string | null) {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("room", id);
    else url.searchParams.delete("room");
    window.history.replaceState(null, "", url);
  }

  async function upload(file: File | undefined) {
    if (!file || preparing) return;
    setError(null);
    if (!file.type.startsWith("video/") && !VIDEO_EXTENSIONS.test(file.name)) return setError(r.errors.invalid);
    if (file.size > SWAP_MAX_BYTES) return setError(r.errors.big);
    const url = URL.createObjectURL(file);
    const seconds = await readDuration(url);
    if (seconds > ROOM_MAX_SECONDS + 0.5) return setError(r.errors.too_long);
    if (seconds < ROOM_MIN_SECONDS) return setError(r.errors.too_short);
    setView("editor");
    setPreparing({ url, name: file.name });
    const path = await uploadSwapFile(createClient(), userId, file);
    if (!path) {
      setPreparing(null);
      return setError(r.errors.upload);
    }
    const res = await createRoom({ path, name: file.name });
    setPreparing(null);
    URL.revokeObjectURL(url);
    if (!res.ok) return setError(r.errors[res.error]);
    setRoom(res.room);
    setRooms((list) => [
      {
        id: res.room.id,
        name: res.room.name,
        seconds: res.room.seconds,
        createdAt: new Date().toISOString(),
        posterUrl: res.room.posterUrl,
      },
      ...list,
    ]);
    remember(res.room.id);
  }

  async function open(id: string) {
    if (id === room?.id) return setView("editor");
    setOpening(id);
    const next = await openRoom(id);
    setOpening(null);
    if (!next) return;
    setRoom(next);
    setView("editor");
    remember(next.id);
  }

  async function remove(id: string) {
    if (!window.confirm(r.deleteConfirm)) return;
    if (!(await deleteRoom(id))) return;
    setRooms((list) => list.filter((x) => x.id !== id));
    if (room?.id === id) {
      setRoom(null);
      remember(null);
    }
  }

  const tabs = (
    <div className={s.tabs}>
      <button type="button" className={view === "editor" ? s.tabOn : s.tab} onClick={() => setView("editor")}>
        {r.editor}
      </button>
      <button type="button" className={view === "rooms" ? s.tabOn : s.tab} onClick={() => setView("rooms")}>
        {r.rooms}
        {rooms.length > 0 && <span className={s.tabCount}>{rooms.length}</span>}
      </button>
    </div>
  );

  const modeTabs = <ModeTabs />;

  // Montage ouvert : l'éditeur occupe la page (outils à gauche).
  if (room && view === "editor" && !preparing) {
    return (
      <RoomEditor
        key={room.id}
        room={room}
        models={models}
        credits={credits}
        userId={userId}
        modeTabs={modeTabs}
        tabs={tabs}
        onRenamed={(name) => setRooms((list) => list.map((x) => (x.id === room.id ? { ...x, name } : x)))}
      />
    );
  }

  return (
    <div className={s.page}>
      <aside className={s.aside}>
        <div className={s.panel}>
          {modeTabs}
          <ToolCards disabled />
        </div>
      </aside>

      <section className={s.canvas}>
        <div className={s.canvasHead}>{tabs}</div>

        {!ready ? (
          <p className={s.empty}>{r.unavailable}</p>
        ) : view === "rooms" ? (
          <div className={s.roomGrid}>
            <label className={s.newRoom}>
              <input
                type="file"
                accept="video/*"
                hidden
                onChange={(e) => {
                  void upload(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              <Plus size={22} />
              <span>{r.newRoom}</span>
            </label>
            {rooms.map((x) => (
              <div key={x.id} className={s.roomCard}>
                <button type="button" className={s.roomOpen} onClick={() => void open(x.id)}>
                  <span className={s.roomPoster}>
                    {x.posterUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={x.posterUrl} alt="" />
                    ) : (
                      <Clapperboard size={22} />
                    )}
                    <span className={s.roomTime}>{formatTime(x.seconds)}</span>
                    {opening === x.id && <span className={s.roomOpening} />}
                  </span>
                  <span className={s.roomName}>{x.name || r.untitled}</span>
                  <span className={s.roomDate}>{new Date(x.createdAt).toLocaleDateString()}</span>
                </button>
                <button type="button" className={s.roomDelete} aria-label={r.remove} onClick={() => void remove(x.id)}>
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {rooms.length === 0 && <p className={s.roomEmpty}>{r.noRooms}</p>}
          </div>
        ) : preparing ? (
          <div className={s.preparing}>
            <div className={s.prepFrame}>
              <video src={preparing.url} muted autoPlay loop playsInline />
              <div className={s.prepVeil}>
                <span className={s.prepTitle}>{r.preparing}</span>
                <span className={s.prepText}>{r.preparingHint}</span>
                <span className={s.prepBar}>
                  <span />
                </span>
              </div>
            </div>
            <p className={s.prepName}>{preparing.name}</p>
          </div>
        ) : (
          <UploadStage onFile={(f) => void upload(f)} error={error} />
        )}
      </section>
    </div>
  );
}

// Créer / Modifier / Montage : les trois écrans de la vidéo.
export function ModeTabs() {
  const { t } = useI18n();
  return (
    <div className={s.modeTabs}>
      <Link href="/dashboard/video" className={s.mode}>
        {t.create.titles.video}
      </Link>
      <Link href="/dashboard/video/edit" className={s.mode}>
        {t.create.titles["video-edit"]}
      </Link>
      <span className={s.modeOn}>{t.room.title}</span>
      <Link href="/dashboard/video/blocking" className={s.mode}>
        {t.blocking.title}
      </Link>
    </div>
  );
}

// Avant le dépôt : l'aperçu d'un montage fini et la case de dépôt.
function UploadStage({ onFile, error }: { onFile: (file: File | undefined) => void; error: string | null }) {
  const { t } = useI18n();
  const r = t.room;
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    onFile(e.dataTransfer.files?.[0]);
  };
  return (
    <div
      className={over ? `${s.stage} ${s.stageOver}` : s.stage}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <div className={s.stageDemo}>
        <video src="/backdrops/edit.mp4" poster="/backdrops/edit.jpg" muted autoPlay loop playsInline />
      </div>
      <div className={s.stageText}>
        <h1 className={s.stageTitle}>{r.title}</h1>
        <p className={s.stageIntro}>{r.intro}</p>
        <button type="button" className={s.uploadBtn} onClick={() => input.current?.click()}>
          <Upload size={16} />
          {r.drop}
        </button>
        <input
          ref={input}
          type="file"
          accept="video/*"
          hidden
          onChange={(e) => {
            onFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <p className={s.stageHint}>{r.dropHint}</p>
        {error && <p className={s.error}>{error}</p>}
      </div>
    </div>
  );
}
