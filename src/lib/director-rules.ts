// Directeurs de prompt (méthode de Joey) : quel directeur écrit la consigne
// de quel modèle. Importable côté navigateur ; le texte des skills reste sur
// le serveur (src/lib/directors).

export type DirectorId = "happydirector" | "shotcaller" | "magicut" | "castkit" | "scenecraft";

// Prix d'une consigne écrite, débité seulement si elle est rendue.
export const DIRECTOR_CREDITS = 10;

// Description de la scène par l'utilisateur.
export const DIRECTOR_IDEA_MAX = 4000;

// Directeurs proposés pour un modèle, le premier par défaut. Les images en
// ont deux : un personnage (Castkit) ou un lieu (Scenecraft).
export function directorsFor(model: { family: string; output: "image" | "video" }): DirectorId[] {
  if (model.family.startsWith("alibaba/happy-wan")) return ["happydirector"];
  if (model.family.startsWith("bytedance/seedance")) return ["shotcaller"];
  if (model.family.startsWith("sand/magi-2")) return ["magicut"];
  if (model.output === "image") return ["castkit", "scenecraft"];
  return [];
}
