import "server-only";
import { higgsfieldEnabled } from "@/lib/higgsfield";
import { createAdminClient } from "@/lib/supabase/admin";

// Aperçu gratuit : un vrai remplacement de TRIAL_SECONDS secondes, avec
// filigrane, une fois par compte (voir la migration swap_trials). Higgsfield
// le facture de 0,59 à 0,74 $ (B-Effect, 720p, 4 ou 5 secondes facturées).

// Essais par jour, tous comptes confondus : le plafond de dépense. Réglé par
// SWAP_TRIALS_PER_DAY ; 0 coupe les essais.
export function trialsPerDay() {
  const raw = process.env.SWAP_TRIALS_PER_DAY;
  const n = raw === undefined || raw.trim() === "" ? 10 : Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}

// available : l'essai peut partir ; full : plus de place aujourd'hui ;
// none : déjà utilisé, ou essais coupés.
export type TrialStatus = "available" | "full" | "none";

// État de l'essai à afficher. Le vrai contrôle se fait au lancement
// (start_swap_trial). `userId` null : visiteur sans compte.
export async function trialStatus(userId: string | null): Promise<TrialStatus> {
  const limit = trialsPerDay();
  if (!limit || !higgsfieldEnabled()) return "none";
  try {
    const admin = createAdminClient();
    if (userId) {
      const { data: mine, error } = await admin.from("swap_trials").select("generation_id").eq("user_id", userId);
      if (error) throw error;
      if (mine.length >= 3) return "none";
      if (mine.length) {
        const ids = mine.map((m) => m.generation_id);
        const { count, error: failedError } = await admin
          .from("generations")
          .select("id", { count: "exact", head: true })
          .in("id", ids)
          .eq("status", "failed");
        if (failedError) throw failedError;
        if ((count ?? 0) < ids.length) return "none";
      }
    }
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    const { count, error } = await admin
      .from("swap_trials")
      .select("id", { count: "exact", head: true })
      .gte("created_at", day.toISOString());
    if (error) throw error;
    return (count ?? 0) >= limit ? "full" : "available";
  } catch (e) {
    // Migration absente ou base injoignable : aucun essai n'est promis.
    console.error("trialStatus", (e as { message?: string })?.message ?? e);
    return "none";
  }
}
