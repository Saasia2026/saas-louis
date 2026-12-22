import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { BackdropPhoto } from "@/app/backdrop-photo";
import { LanguageSwitcher } from "@/app/language-switcher";
import { fmt } from "@/i18n/config";
import { getDictionary } from "@/i18n/server";
import { SIGNUP_CREDITS } from "@/lib/credit-packs";
import { isInAppBrowser } from "@/lib/in-app-browser";
import { readRefCode } from "@/lib/referral";
import { AuthForm } from "./auth-form";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return { title: `${t.meta.login} — Owarde` };
}

// Une seule colonne, une seule question à la fois. Le formulaire est affiché
// tout de suite, sans animation : rien ne doit retarder la connexion. La
// photo n'accompagne que les grands écrans.
export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { next, error, from } = await searchParams;
  const t = await getDictionary();
  const refCode = await readRefCode();
  const userAgent = (await headers()).get("user-agent");

  // Raisons d'un retour depuis /auth/confirm.
  const N = t.login.notices;
  const notices: Record<string, { tone: "error" | "success"; text: string }> = {
    compte_confirme: { tone: "success", text: N.confirmed },
    lien_utilise: { tone: "error", text: N.usedLink },
    reset_navigateur: { tone: "error", text: N.resetBrowser },
    google: { tone: "error", text: N.google },
    lien_invalide: { tone: "error", text: t.login.invalidLink },
  };

  return (
    <main className="video-page relative isolate flex min-h-dvh flex-1 flex-col">
      <div className="hidden lg:block">
        <BackdropPhoto src="/photos/red-glass.jpg" side="left" focus="50% 35%" />
      </div>
      <header
        className="flex items-center justify-between px-5 pt-5 sm:px-8 lg:px-12"
        style={{ paddingTop: "calc(1.25rem + env(safe-area-inset-top))" }}
      >
        <Link href="/" className="font-wide text-[0.95rem] tracking-wide uppercase">
          Owarde
        </Link>
        <LanguageSwitcher />
      </header>

      <div
        className="flex flex-1 justify-center px-5 pt-[8vh] sm:items-center sm:px-8 sm:pt-8 lg:ml-[48vw]"
        style={{ paddingBottom: "max(2rem, calc(1rem + env(safe-area-inset-bottom)))" }}
      >
        <div className="w-full max-w-sm">
          <AuthForm
            next={typeof next === "string" ? next : undefined}
            notice={typeof error === "string" ? notices[error] : undefined}
            refCode={refCode ?? undefined}
            inApp={isInAppBrowser(userAgent)}
            freeCredits={fmt(t.login.freeCredits, { n: SIGNUP_CREDITS })}
            fromStudio={from === "studio"}
          />
        </div>
      </div>
    </main>
  );
}
