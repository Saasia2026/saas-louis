// Regroupe les skills de Joey (src/lib/directors/skills/*.md) dans
// src/lib/directors/skills.json, que le serveur lit pour écrire les prompts.
//   node scripts/build-directors.mjs
// À relancer après chaque mise à jour d'un skill (page de Joey :
// « All My Claude Skills for Better Prompting »).
import { readdir, readFile, writeFile } from "node:fs/promises";

const dir = "src/lib/directors/skills";
const out = {};
for (const file of (await readdir(dir)).filter((f) => f.endsWith(".md")).sort()) {
  const text = (await readFile(`${dir}/${file}`, "utf8")).replace(/\r\n/g, "\n");
  // L'en-tête (nom, description) ne sert qu'à Claude Desktop.
  out[file.replace(/\.md$/, "")] = text.replace(/^---\n[\s\S]*?\n---\n+/, "").trim();
}
await writeFile("src/lib/directors/skills.json", JSON.stringify(out, null, 1) + "\n");
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.length}`).join(" · "));
