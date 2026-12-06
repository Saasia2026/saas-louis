"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Réponse du créateur à la demande de connexion de son IA : Supabase Auth
// rend l'adresse de retour vers Claude ou ChatGPT (avec le code, ou le refus).
export async function decide(formData: FormData) {
  const id = formData.get("authorization_id");
  if (typeof id !== "string" || !id) redirect("/dashboard/connect");
  const supabase = await createClient();
  const { data, error } =
    formData.get("decision") === "allow"
      ? await supabase.auth.oauth.approveAuthorization(id, { skipBrowserRedirect: true })
      : await supabase.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true });
  if (error || !data?.redirect_url) redirect(`/oauth/consent?authorization_id=${encodeURIComponent(id)}&expired=1`);
  redirect(data.redirect_url);
}
