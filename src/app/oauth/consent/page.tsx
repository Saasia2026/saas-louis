import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BackdropPhoto } from "@/app/backdrop-photo";
import { fmt } from "@/i18n/config";
import { getDictionary } from "@/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { decide } from "./actions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return { title: `${t.connect.title} — Owarde`, robots: { index: false } };
}

// Demande de connexion d'une IA (Claude, ChatGPT…) au compte du créateur :
// Supabase Auth l'envoie ici avec authorization_id. Pas connecté : d'abord la
// connexion, puis retour ici.
export default async function ConsentPage({ searchParams }: PageProps<"/oauth/consent">) {
  const { authorization_id: raw, expired } = await searchParams;
  const id = typeof raw === "string" ? raw : "";
  const t = await getDictionary();
  const C = t.connect;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (id && !auth?.claims) redirect(`/login?next=${encodeURIComponent(`/oauth/consent?authorization_id=${id}`)}`);

  const details = id && !expired ? await supabase.auth.oauth.getAuthorizationDetails(id) : null;
  // Déjà autorisée : retour direct vers l'IA.
  if (details?.data && !("authorization_id" in details.data)) redirect(details.data.redirect_url);
  const request = details?.data && "authorization_id" in details.data ? details.data : null;
  const app = request?.client.name?.trim() || C.unknownApp;

  return (
    <main className="video-page relative isolate flex min-h-dvh flex-1 flex-col">
      <BackdropPhoto src="/photos/red-glass.jpg" side="left" focus="50% 35%" />
      <header className="flex items-center px-5 pt-5 sm:px-8 lg:px-12" style={{ paddingTop: "calc(1.25rem + env(safe-area-inset-top))" }}>
        <Link href="/" className="font-wide text-[0.95rem] tracking-wide uppercase">
          Owarde
        </Link>
      </header>

      <div
        className="flex w-full flex-1 items-end px-5 pt-10 sm:items-center sm:justify-center sm:px-8"
        style={{ paddingBottom: "max(1.75rem, calc(1rem + env(safe-area-inset-bottom)))" }}
      >
        <div className="panel glass w-full animate-fade-up p-6 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.8)] sm:max-w-md sm:p-7">
          {request ? (
            <>
              <h1 className="font-headline text-3xl leading-[0.98]">{fmt(C.consentTitle, { app })}</h1>
              <p className="mt-3 text-sm leading-relaxed text-muted">{fmt(C.consentText, { app })}</p>
              <p className="mt-4 text-xs text-faint">{fmt(C.consentAccount, { email: request.user.email })}</p>
              <form action={decide} className="mt-6 grid grid-cols-2 gap-2">
                <input type="hidden" name="authorization_id" value={request.authorization_id} />
                <button type="submit" name="decision" value="deny" className="btn btn-secondary w-full">
                  {C.deny}
                </button>
                <button type="submit" name="decision" value="allow" className="btn btn-accent w-full">
                  {C.allow}
                </button>
              </form>
            </>
          ) : (
            <>
              <h1 className="font-headline text-3xl leading-[0.98]">{C.title}</h1>
              <p className="mt-3 text-sm leading-relaxed text-muted">{C.consentInvalid}</p>
              <Link href="/dashboard/connect" className="btn btn-secondary mt-6 w-full">
                {C.title}
              </Link>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
