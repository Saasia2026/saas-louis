import { CreatePageView, createMetadata } from "../create/create-page";

export const generateMetadata = () => createMetadata("image");

// Lancer un rendu envoie les fichiers au fournisseur avant de répondre.
export const maxDuration = 300;

export default function Page({ searchParams }: PageProps<"/dashboard/image">) {
  return <CreatePageView page="image" searchParams={searchParams} />;
}
