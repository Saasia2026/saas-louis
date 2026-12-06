import Link from "next/link";
import { redirect } from "next/navigation";
import { AccountRing } from "@/app/account-ring";
import { LanguageSwitcher } from "@/app/language-switcher";
import { OfferPopup } from "@/app/offer-popup";
import { offersFor } from "@/app/offers";
import { WelcomeCountdown } from "@/app/welcome-countdown";
import { getDictionary, getLocale } from "@/i18n/server";
import { getAccountSummary } from "@/lib/account-summary";
import h from "./app-bar.module.css";
import sn from "./side-nav.module.css";
import { BottomNav, MainNav, SideNav } from "./nav-links";

// Espace connecté. Le proxy redirige déjà, mais on revérifie ici :
// le proxy n'est qu'une vérification optimiste.
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const account = await getAccountSummary();
  if (!account) {
    redirect("/login");
  }

  const [t, locale] = await Promise.all([getDictionary(), getLocale()]);

  return (
    // Toujours sombre, comme la landing : les pages sont posées sur des
    // vidéos et des cartes de verre.
    <div className="video-page flex min-h-dvh min-w-0 flex-1 flex-col overflow-x-clip bg-bg">
      {/* Menu latéral sur grand écran : le logo et les pages. */}
      <SideNav />

      <div className={`${sn.content} flex min-w-0 flex-1 flex-col`}>
      {/* Barre du haut, sans bandeau : le nom, le solde, la langue et la
          déconnexion flottent sur la page. */}
      <header className={h.bar}>
        {/* Sur grand écran, le nom est dans le menu latéral. */}
        <Link href="/dashboard" className={`${h.brand} lg:hidden`}>
          Owarde
        </Link>
        <div className="ml-4 hidden min-w-0 md:block lg:hidden">
          <MainNav />
        </div>

        <div className={h.right}>
          <div className={`${h.tools} flex items-center`}>
            <LanguageSwitcher />
          </div>
          {/* Compte : la photo dans le cercle d'utilisation des crédits ; au
              survol le solde, au clic le panneau du compte. */}
          <AccountRing account={account} />
        </div>
      </header>
      <BottomNav />

      {/* Sur téléphone, la fin de la page passe au-dessus de la barre du bas. */}
      <main className="relative isolate min-w-0 flex-1 overflow-x-clip px-4 pt-6 pb-28 sm:px-8 sm:pt-10 md:pb-10">
        <div className="mx-auto max-w-7xl">{children}</div>
      </main>
      </div>
      {/* Compte de moins de 48 h sans achat : le bandeau de l'offre de
          bienvenue, avec sa vraie échéance, à la place des pop-ups. */}
      {account.welcomeUntil ? (
        <WelcomeCountdown deadline={account.welcomeUntil} href="/dashboard/credits?promo=welcome" />
      ) : (
        <OfferPopup offers={offersFor(t, locale, true)} />
      )}
    </div>
  );
}
