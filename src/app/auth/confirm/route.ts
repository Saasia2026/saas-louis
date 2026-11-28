import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/safe-next-path";
import { claimRefCode } from "@/lib/referral";

// Cible du lien de confirmation envoyé par email.
// Gère le flux PKCE (?code=) et le flux token_hash (?token_hash=&type=).
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const next = safeNextPath(searchParams.get("next"));

  const supabase = await createClient();
  let ok = false;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    ok = !error;
  } else if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      type,
      token_hash: tokenHash,
    });
    ok = !error;
  }

  // Nouveau compte arrivé par un lien ou un code partenaire.
  if (ok) await claimRefCode(supabase);

  const url = request.nextUrl.clone();
  url.search = "";
  if (ok) {
    // `next` peut porter une requête et une ancre (l'offre cliquée avant de
    // se connecter : /dashboard/credits?promo=…#packs).
    const target = new URL(next, request.url);
    url.pathname = target.pathname;
    url.search = target.search;
    url.hash = target.hash;
  } else {
    url.pathname = "/login";
    url.searchParams.set("error", "lien_invalide");
  }
  return NextResponse.redirect(url);
}
