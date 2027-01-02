// Lecture des fichiers choisis par le visiteur, côté navigateur. À part du
// studio : la landing s'en sert sans charger le reste.

import { SWAP_IMAGE_TYPES } from "@/lib/generation";

const VIDEO_EXTENSIONS = /\.(mp4|m4v|mov|qt|webm|mkv|avi|3gp|3g2|mts|m2ts|hevc)$/i;

// Vidéo : tout type video/*, ou un fichier sans type (certains téléphones)
// qui porte une extension de vidéo. Image : les formats que Genjutsu lit.
export function isAccepted(kind: "video" | "image", file: File) {
  if (kind === "image") return SWAP_IMAGE_TYPES.includes(file.type);
  return file.type.startsWith("video/") || (!file.type && VIDEO_EXTENSIONS.test(file.name));
}

// Photo dans un autre format (HEIC, AVIF, GIF…) : redessinée en JPEG par le
// navigateur. null si le navigateur ne sait pas la lire.
export async function toSupportedImage(file: File): Promise<File | null> {
  if (SWAP_IMAGE_TYPES.includes(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) return null;
    return new File([blob], `${file.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, { type: "image/jpeg" });
  } catch {
    return null;
  }
}

export function readDuration(url: string) {
  return new Promise<number>((resolve) => {
    const el = document.createElement("video");
    el.preload = "metadata";
    el.onloadedmetadata = () => resolve(el.duration);
    el.onerror = () => resolve(NaN);
    el.src = url;
  });
}
