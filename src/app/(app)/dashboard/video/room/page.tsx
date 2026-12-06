import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDictionary } from "@/i18n/server";
import { ROOM_TOOLS } from "@/lib/edit-room-rules";
import { findModel, type CatalogModel } from "@/lib/model-catalog";
import { createClient } from "@/lib/supabase/server";
import { listRooms, openRoom } from "./room-actions";
import { EditingRoom } from "./editing-room";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return { title: `${t.room.title} — Owarde` };
}

// Préparer une vidéo déposée, lancer une modification ou exporter : jusqu'à
// quelques minutes de travail côté serveur.
export const maxDuration = 300;

export default async function Page({ searchParams }: PageProps<"/dashboard/video/room">) {
  const query = await searchParams;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) redirect("/login?next=/dashboard/video/room");

  const asked = typeof query.room === "string" ? query.room : undefined;
  const [{ data: profile }, list, room] = await Promise.all([
    supabase.from("profiles").select("credits_remaining").eq("id", auth.claims.sub).single(),
    listRooms(),
    asked ? openRoom(asked) : Promise.resolve(null),
  ]);

  const models = [...new Set(ROOM_TOOLS.flatMap((t) => t.models))]
    .map((id) => findModel(id))
    .filter((m): m is CatalogModel => Boolean(m));

  return (
    <EditingRoom
      userId={auth.claims.sub}
      credits={profile?.credits_remaining ?? 0}
      ready={list.ready}
      rooms={list.rooms}
      initial={room}
      models={models}
    />
  );
}
