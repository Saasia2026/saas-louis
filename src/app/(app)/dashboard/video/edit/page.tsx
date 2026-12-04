import { CreatePageView, createMetadata } from "../../create/create-page";

export const generateMetadata = () => createMetadata("video-edit");

// Lancer un rendu envoie les fichiers au fournisseur avant de répondre.
export const maxDuration = 300;

export default function Page({ searchParams }: PageProps<"/dashboard/video/edit">) {
  return <CreatePageView page="video-edit" searchParams={searchParams} />;
}
