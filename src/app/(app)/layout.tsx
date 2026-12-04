import Link from "next/link";
import { redirect } from "next/navigation";
import { AccountRing } from "@/app/account-ring";
import { LanguageSwitcher } from "@/app/language-switcher";
import { OfferPopup } from "@/app/offer-popup";
import { offersFor } from "@/app/offers";
import { WelcomeCountdown } from "@/app/welcome-countdown";
import { getDictionary, getLocale } from "@/i18n/server";
import { getAccountSummary } from "@/lib/account-summary";
import headerStyles from "@/app/site-header.module.css";
import { Coins } from "lucide-react";
import h from "./app-bar.module.css";
import { AppHeader, BottomNav } from "./nav-links";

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
      <div className="flex min-w-0 flex-1 flex-col">
      {/* En-tête plein, collé en haut : logo, pages, puis langue, recharge et
          compte (la photo dans le cercle d'utilisation des crédits). */}
      <AppHeader>
        <div className={`${h.tools} flex items-center`}>
          <LanguageSwitcher />
        </div>
        <Link href="/dashboard/credits" className={`${headerStyles.quiet} hidden sm:inline-flex`}>
          <Coins aria-hidden />
          {t.shell.recharge}
        </Link>
        <AccountRing account={account} />
      </AppHeader>
      <BottomNav />

      {/* Sur téléphone, la fin de la page passe au-dessus de la barre du bas. */}
      <main className="relative isolate min-w-0 flex-1 overflow-x-clip px-4 pt-2 pb-28 md:pb-6">
        <div className="mx-auto max-w-[96rem]">{children}</div>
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
