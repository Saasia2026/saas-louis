import { CreatePageView, createMetadata } from "../create/create-page";

export const generateMetadata = () => createMetadata("video");

// Lancer un rendu envoie les fichiers au fournisseur avant de répondre.
export const maxDuration = 300;

export default function Page({ searchParams }: PageProps<"/dashboard/video">) {
  return <CreatePageView page="video" searchParams={searchParams} />;
}
