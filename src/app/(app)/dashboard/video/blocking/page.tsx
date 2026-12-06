import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDictionary } from "@/i18n/server";
import { familiesForPage } from "@/lib/model-catalog";
import { createClient } from "@/lib/supabase/server";
import { listCreations } from "../../create/actions";
import { BlockingClient } from "./blocking-client";
import { ConnectGate } from "./connect-gate";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return { title: `${t.blocking.title} — Owarde` };
}

// Lancer un rendu envoie la maquette filmée au fournisseur avant de répondre.
export const maxDuration = 300;

// Modèles qui gardent la caméra et les mouvements d'une vidéo en changeant
// tout ce qu'on y voit.
const MODELS = ["bytedance/seedance-2.5/video-edit", "kling-video/o3/video-reference", "kling-video/omni/video-reference"];

export default async function Page({ searchParams }: PageProps<"/dashboard/video/blocking">) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) {
    // Un lien de maquette envoyé par l'IA du client survit à la connexion.
    const { scene } = await searchParams;
    const back = typeof scene === "string" ? `/dashboard/video/blocking?scene=${scene}` : "/dashboard/video/blocking";
    redirect(`/login?next=${encodeURIComponent(back)}`);
  }

  // Pas d'IA branchée (aucune application autorisée par le connecteur) :
  // la marche à suivre à la place de la maquette.
  const grants = await supabase.auth.oauth.listGrants().catch(() => null);
  if (!grants?.data?.length) return <ConnectGate />;

  const families = familiesForPage("video-edit")
    .map((f) => ({ ...f, variants: f.variants.filter((v) => MODELS.includes(v.id)) }))
    .filter((f) => f.variants.length > 0)
    .sort((a, b) => MODELS.indexOf(a.variants[0].id) - MODELS.indexOf(b.variants[0].id));

  const [{ data: profile }, creations] = await Promise.all([
    supabase.from("profiles").select("credits_remaining").eq("id", auth.claims.sub).single(),
    listCreations("video-edit").catch(() => []),
  ]);

  return (
    <BlockingClient
      families={families}
      initial={creations.filter((c) => MODELS.includes(c.model))}
      userId={auth.claims.sub}
      credits={profile?.credits_remaining ?? 0}
    />
  );
}
