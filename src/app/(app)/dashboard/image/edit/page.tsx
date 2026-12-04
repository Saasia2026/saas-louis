import type { Metadata } from "next";
import { getDictionary } from "@/i18n/server";
import { CreatePageView } from "../../create/create-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return { title: `${t.megaMenu.image.edit} — Owarde` };
}

// Lancer un rendu envoie les fichiers au fournisseur avant de répondre.
export const maxDuration = 300;

// Modifier une image : la page Image, ouverte sur les modèles qui lisent une
// image.
export default function Page({ searchParams }: PageProps<"/dashboard/image/edit">) {
  return <CreatePageView page="image" searchParams={searchParams} edit />;
}
