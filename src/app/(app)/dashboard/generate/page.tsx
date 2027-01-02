import { StudioStage } from "@/app/studio-stage";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentPlan } from "@/lib/current-plan";
import { SWAP_INPUTS_BUCKET, isAspectRatio } from "@/lib/generation";
import { higgsfieldEnabled, studioRestyleStyles } from "@/lib/higgsfield";
import { magichourEnabled } from "@/lib/magichour";
import { SWAP_PRESETS } from "@/lib/presets";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { parseAnswers } from "@/lib/onboarding";
import { stripeEnabled } from "@/lib/stripe";
import { trialStatus } from "@/lib/trial";
import { listSwapHistory } from "../swap-history";
import { Studio, type Job } from "./studio";

export const metadata: Metadata = {
  title: "Studio — Owarde", // Même nom dans les trois langues.
};

// Le découpage du clip, le suivi des plans et le montage passent par les
// server actions de cette page.
export const maxDuration = 300;

const STALE_PENDING_MS = 10 * 60_000;

// Rendu serveur à chaque requête : l'heure courante est celle de la requête.
function stalePendingBefore() {
  return new Date(Date.now() - STALE_PENDING_MS).toISOString();
}

export default async function GeneratePage(props: PageProps<"/dashboard/generate">) {
  // ?v= : remplacement en cours rouvert depuis l'historique ; ?reuse= : rendu à
  // reprendre dans le studio ; ?influencer= : personnage créé sur la page
  // Influenceur IA, posé comme image du personnage.
  // ?trial= : arrivée de la landing ou du studio sans compte, pour l'aperçu.
  const { v, reuse, influencer, trial: fromTrial } = await props.searchParams;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) {
    redirect("/login");
  }

  // Lancement coupé en route (fonction interrompue pendant la préparation) :
  // la génération est restée « pending », débitée. Au-delà de 10 min, soit
  // deux fois la durée maximale d'un lancement, elle est remboursée.
  const admin = createAdminClient();
  const { data: stale } = await admin
    .from("generations")
    .select("id")
    .eq("user_id", auth.claims.sub)
    .eq("kind", "swap")
    .eq("status", "pending")
    .lt("created_at", stalePendingBefore());
  for (const g of stale ?? []) await admin.rpc("fail_generation", { p_generation_id: g.id });

  const [{ data: profile }, history, styles, trial, plan] = await Promise.all([
    supabase
      .from("profiles")
      .select("credits_remaining, stripe_customer_id, pay_as_you_go, auto_recharge_failed, onboarded_at, onboarding")
      .eq("id", auth.claims.sub)
      .single(),
    listSwapHistory(),
    // Styles du mode Restyle, gardés dix minutes en mémoire.
    studioRestyleStyles(),
    trialStatus(auth.claims.sub),
    // Abonnement du compte : les réglages trop chers pour lui sont fermés
    // (voir plan-access.ts).
    currentPlan(admin, auth.claims.sub).catch(() => null),
  ]);

  // Nouvel inscrit : le tunnel d'accueil d'abord (le projet préparé dans le
  // studio reste gardé dans le navigateur). Venu voir son aperçu, il le voit
  // tout de suite et répond pendant l'attente : le tunnel est réglé, il ne
  // tombera pas dessus plus tard, par exemple en revenant de payer.
  if (profile && !profile.onboarded_at) {
    if (fromTrial === undefined) redirect("/welcome?next=/dashboard/generate");
    const { error } = await admin
      .from("profiles")
      .update({ onboarded_at: new Date().toISOString() })
      .eq("id", auth.claims.sub);
    if (error) console.error("onboarded_at", error.message);
  }

  // Influenceur choisi : son image, lue avec les droits de l'utilisateur.
  let startImage: { path: string; previewUrl: string } | undefined;
  if (typeof influencer === "string") {
    const { data: row } = await supabase
      .from("influencers")
      .select("image_path")
      .eq("id", influencer)
      .eq("status", "ready")
      .maybeSingle();
    if (row?.image_path) {
      const { data: signed } = await supabase.storage
        .from(SWAP_INPUTS_BUCKET)
        .createSignedUrl(row.image_path, 60 * 60);
      if (signed?.signedUrl) startImage = { path: row.image_path, previewUrl: signed.signedUrl };
    }
  }

  // Remplacement encore en cours : il n'avance que suivi, on le reprend donc
  // plutôt que d'afficher un studio vide, même longtemps après (son rendu est
  // récupéré, ou ses crédits rendus : voir advanceSwap).
  const query = supabase
    .from("generations")
    .select("id, metadata, duration_seconds")
    .eq("kind", "swap")
    .eq("status", "processing");
  const { data: running } = await (typeof v === "string" ? query.eq("id", v) : query)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const runningMeta = running?.metadata as { aspect_ratio?: unknown; trial?: unknown } | null;
  const aspectRatio = runningMeta?.aspect_ratio;
  const resume =
    running?.duration_seconds && isAspectRatio(aspectRatio)
      ? {
          id: running.id,
          job: { aspectRatio, durationSeconds: running.duration_seconds, trial: runningMeta?.trial === true } satisfies Job,
        }
      : undefined;

  // Plans prêts dont le clip est bien déposé, avec une URL signée pour
  // l'aperçu ; un plan sans fichier n'est pas proposé.
  const { data: signedPresets } = SWAP_PRESETS.length
    ? await admin.storage
        .from(SWAP_INPUTS_BUCKET)
        .createSignedUrls(
          SWAP_PRESETS.map((p) => p.path),
          60 * 60,
        )
    : { data: null };
  const presets = SWAP_PRESETS.flatMap((p, i) => {
    const signed = signedPresets?.[i];
    return signed && !signed.error && signed.signedUrl ? [{ ...p, previewUrl: signed.signedUrl }] : [];
  });

  return (
    <StudioStage>
    <Studio
      presets={presets}
      styles={styles}
      history={history}
      userId={auth.claims.sub}
      trial={trial}
      wantsTrial={fromTrial !== undefined}
      answers={parseAnswers(profile?.onboarding)}
      paymentsEnabled={stripeEnabled()}
      resume={resume}
      reuseId={typeof reuse === "string" ? reuse : undefined}
      startImage={startImage}
      credits={profile?.credits_remaining ?? 0}
      plan={plan}
      payAsYouGo={Boolean(profile?.pay_as_you_go && profile.stripe_customer_id) && !profile?.auto_recharge_failed}
      engines={[
        ...(higgsfieldEnabled() ? (["genjutsu"] as const) : []),
        "kling" as const,
        ...(magichourEnabled() ? (["magichour"] as const) : []),
      ]}
    />
    </StudioStage>
  );
}
