import { CreatePageView, createMetadata } from "../../create/create-page";

export const generateMetadata = () => createMetadata("video-edit");

// Lancer un rendu envoie les fichiers au fournisseur avant de répondre.
export const maxDuration = 300;

export default function Page() {
  return <CreatePageView page="video-edit" />;
}
