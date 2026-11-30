import type { Metadata } from "next";
import { LegalPage } from "@/app/legal-page";
import { getDictionary } from "@/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return { title: `${t.privacy.title} — Owarde` };
}

// Politique de confidentialité : quelles données le service reçoit, à quoi
// elles servent, à qui elles sont transmises et combien de temps elles sont
// gardées. Liée depuis le pied de page, et demandée par Google pour l'écran
// de connexion.
export default async function PrivacyPage() {
  const t = await getDictionary();
  const P = t.privacy;
  return <LegalPage eyebrow={P.eyebrow} title={P.title} updated={P.updated} sections={P.sections} back={P.back} />;
}
