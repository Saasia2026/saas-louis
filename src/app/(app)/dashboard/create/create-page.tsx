import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDictionary } from "@/i18n/server";
import { currentPlan } from "@/lib/current-plan";
import { familiesForPage, type CreatePage } from "@/lib/model-catalog";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { listCreations } from "./actions";
import { CinemaStudio } from "./cinema-studio";
import { Creator } from "./creator";
import { ImageStudio } from "./image-studio";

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

// Page de création commune : modèles de la page, solde et historique. Les
// pages Image, Vidéo et Cinema Studio reçoivent aussi les modèles de l'autre
// sorte, pour la bascule Image / Vidéo de leur barre.
// Réglages lus dans l'adresse : ?model= (modèle ou famille) et ?tool=
// (outil de « Modifier une vidéo »).
function one(v: string | string[] | undefined) {
  return typeof v === "string" ? v : undefined;
}

export async function CreatePageView({
  page,
  searchParams,
  edit,
}: {
  page: CreatePage;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
  edit?: boolean;
}) {
  const query = (await searchParams) ?? {};
  const start = one(query.model);
  const tool = one(query.tool);
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) redirect(`/login?next=${edit ? "/dashboard/image/edit" : PATHS[page]}`);

  const [{ data: profile }, initial, plan] = await Promise.all([
    supabase.from("profiles").select("credits_remaining").eq("id", auth.claims.sub).single(),
    listCreations(page).catch(() => []),
    // Abonnement du compte : les modèles trop chers pour lui sont marqués et
    // refusés (voir plan-access.ts).
    currentPlan(createAdminClient(), auth.claims.sub).catch(() => null),
  ]);

  if (page === "image") {
    return (
      <ImageStudio
        families={edit ? familiesForPage("image") : [...familiesForPage("image"), ...familiesForPage("video")]}
        initial={initial}
        userId={auth.claims.sub}
        start={start}
        edit={edit}
        plan={plan}
      />
    );
  }

  if (page === "cinema") {
    // Cinema Studio 4.0 en tête, puis tous les modèles vidéo.
    const families = [
      ...familiesForPage("cinema").map((f) => ({ ...f, featured: true })),
      ...familiesForPage("video"),
      ...familiesForPage("image"),
    ];
    return <CinemaStudio families={families} initial={initial} userId={auth.claims.sub} plan={plan} />;
  }

  return (
    <Creator
      start={start}
      tool={tool}
      page={page}
      families={page === "video" ? [...familiesForPage("video"), ...familiesForPage("image")] : familiesForPage(page)}
      initial={initial}
      userId={auth.claims.sub}
      credits={profile?.credits_remaining ?? 0}
      plan={plan}
    />
  );
}
