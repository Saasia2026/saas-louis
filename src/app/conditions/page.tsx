import type { Metadata } from "next";
import { LegalPage } from "@/app/legal-page";
import { getDictionary } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return { title: `${t.terms.title} — Owarde` };
}

// Conditions d'utilisation : ce que le créateur garantit sur le clip et le
// personnage qu'il dépose, et ce que le service interdit. Affichées avant
// l'inscription (voir login/page.tsx) et depuis le pied de page.
export default async function TermsPage() {
  const t = await getDictionary();
  const T = t.terms;
  return <LegalPage eyebrow={T.eyebrow} title={T.title} updated={T.updated} sections={T.sections} back={T.back} />;
}
