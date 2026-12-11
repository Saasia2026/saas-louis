"use server";

import { DIRECTOR_CREDITS, DIRECTOR_IDEA_MAX, directorsFor, type DirectorId } from "@/lib/director-rules";
import { writeDirectedPrompt, type DirectorRef } from "@/lib/directors";
import { SWAP_INPUTS_BUCKET } from "@/lib/generation";
import { cleanParams, findModel, promptMax } from "@/lib/model-catalog";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { probeVideo } from "@/lib/swap";

// « Écrire le prompt » : le directeur du modèle (méthode de Joey) transforme
// quelques phrases en consigne complète. Le solde est vérifié avant l'appel,
// les crédits ne sont débités que si une consigne est rendue.

export type DirectResult =
  | { ok: true; prompt: string; credits: number }
  | { ok: false; error: "auth" | "invalid" | "credits" | "failed"; need?: number };

const URL_TTL_SECONDS = 60 * 60;

function ownPaths(userId: string, value: unknown) {
  const list = Array.isArray(value) ? value : [];
  return list.filter(
    (p): p is string => typeof p === "string" && p.startsWith(`${userId}/`) && !p.includes(".."),
  );
}

export async function directPrompt(input: {
  model?: unknown;
  director?: unknown;
  idea?: unknown;
  params?: unknown;
  media?: unknown;
}): Promise<DirectResult> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return { ok: false, error: "auth" };

  const model = findModel(input.model);
  if (!model) return { ok: false, error: "invalid" };
  const allowed = directorsFor(model);
  const director = allowed.find((d) => d === input.director) as DirectorId | undefined;
  if (!director) return { ok: false, error: "invalid" };
  const idea = typeof input.idea === "string" ? input.idea.trim().slice(0, DIRECTOR_IDEA_MAX) : "";
  if (idea.length < 3) return { ok: false, error: "invalid" };
  const promptField = model.fields.find((f) => f.kind === "prompt");
  if (!promptField || promptField.kind !== "prompt") return { ok: false, error: "invalid" };

  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("credits_remaining").eq("id", userId).single();
  const balance = profile?.credits_remaining ?? 0;
  if (balance < DIRECTOR_CREDITS) return { ok: false, error: "credits", need: DIRECTOR_CREDITS - balance };

  // Fichiers déjà déposés, dans l'ordre des champs du modèle : les images
  // sont montrées à Claude, la durée du premier clip lui est donnée.
  const given = input.media && typeof input.media === "object" ? (input.media as Record<string, unknown>) : {};
  const refs: DirectorRef[] = [];
  let probed = false;
  for (const f of model.fields) {
    if (f.kind !== "media") continue;
    for (const path of ownPaths(userId, given[f.key]).slice(0, f.max)) {
      const ref: DirectorRef = { kind: f.media };
      if (f.media !== "audio") {
        const { data: signed } = await admin.storage.from(SWAP_INPUTS_BUCKET).createSignedUrl(path, URL_TTL_SECONDS);
        if (f.media === "image") ref.url = signed?.signedUrl;
        if (f.media === "video" && !probed && signed?.signedUrl) {
          probed = true;
          ref.seconds = (await probeVideo(signed.signedUrl).catch(() => null))?.seconds;
        }
      }
      refs.push(ref);
    }
  }

  let prompt: string | null = null;
  try {
    prompt = await writeDirectedPrompt({
      director,
      modelName: model.name,
      variant: model.variant,
      settings: cleanParams(model, input.params),
      refs,
      idea,
      maxChars: promptMax(promptField),
    });
  } catch (e) {
    console.error("directPrompt", model.id, e instanceof Error ? e.message.slice(0, 300) : e);
  }
  if (!prompt) return { ok: false, error: "failed" };

  const { data: spent } = await admin.rpc("spend_credits", { p_user_id: userId, p_cost: DIRECTOR_CREDITS });
  if (!spent) return { ok: false, error: "credits", need: DIRECTOR_CREDITS };
  const { data: after } = await admin.from("profiles").select("credits_remaining").eq("id", userId).single();
  return { ok: true, prompt, credits: after?.credits_remaining ?? 0 };
}
