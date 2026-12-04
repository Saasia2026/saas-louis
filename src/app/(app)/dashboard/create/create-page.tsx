import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDictionary } from "@/i18n/server";
import { familiesForPage, type CreatePage } from "@/lib/model-catalog";
import { createClient } from "@/lib/supabase/server";
import { listCreations } from "./actions";
import { Creator } from "./creator";

const PATHS: Record<CreatePage, string> = {
  image: "/dashboard/image",
  video: "/dashboard/video",
  "video-edit": "/dashboard/video/edit",
  cinema: "/dashboard/cinema",
};

export async function createMetadata(page: CreatePage): Promise<Metadata> {
  const t = await getDictionary();
  return { title: `${t.create.titles[page]} — Owarde` };
}

// Page de création commune : modèles de la page, solde et historique.
export async function CreatePageView({ page }: { page: CreatePage }) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) redirect(`/login?next=${PATHS[page]}`);

  const [{ data: profile }, initial] = await Promise.all([
    supabase.from("profiles").select("credits_remaining").eq("id", auth.claims.sub).single(),
    listCreations(page).catch(() => []),
  ]);

  return (
    <Creator
      page={page}
      families={familiesForPage(page)}
      initial={initial}
      userId={auth.claims.sub}
      credits={profile?.credits_remaining ?? 0}
    />
  );
}
