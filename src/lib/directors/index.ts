import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { DirectorId } from "@/lib/director-rules";
import skills from "./skills.json";

// Écrit la consigne d'un rendu avec un skill de Joey (Happydirector pour
// HappyWan, Shotcaller pour Seedance, Castkit et Scenecraft pour les images).
// Les skills sont faits pour une conversation (traitement, questions, accord) ;
// ici l'utilisateur ne peut pas répondre : on demande la consigne finale d'un
// coup, prête à coller dans le champ du studio.

const SKILLS = skills as Record<DirectorId, string>;

export type DirectorRef = { kind: "image" | "video" | "audio"; url?: string; seconds?: number };

export type DirectorInput = {
  director: DirectorId;
  modelName: string;
  variant: string;
  settings: Record<string, string>;
  refs: DirectorRef[];
  idea: string;
  maxChars: number;
};

// Mode du modèle choisi, dit à Claude.
const VARIANTS: Record<string, string> = {
  text: "generation from the prompt alone",
  image: "the first attached image is the first frame (a second one, if any, is the last frame)",
  reference: "generation guided by the attached references",
  frames: "the attached images are the first and the last frame",
  edit: "the first attached video or image is edited; everything not asked for stays as it is",
  extend: "the attached video is continued from its last frame",
};

// Images montrées à Claude (les suivantes sont seulement citées).
const MAX_IMAGES_SHOWN = 12;

function modelFacts(input: DirectorInput) {
  if (input.director === "happydirector") {
    return "The target model is HappyWan, called through the API: one prompt, one clip.";
  }
  if (input.director === "magicut") {
    return "The target model is MAGI-2, called through the API: one prompt, one clip. Keep the prompt under 15,000 characters.";
  }
  if (input.director === "shotcaller") {
    const v = /2\.0/.test(input.modelName) ? "2.0" : "2.5";
    return `The target is Seedance ${v} (step zero is answered: Seedance ${v}).`;
  }
  return `The target image model is ${input.modelName}.`;
}

function stationRule(director: DirectorId) {
  if (director === "castkit") {
    return "Pick the one station that fits the request (a new character means the face lock; garments attached means the outfit build; a sheet means the character sheet) and write that one image prompt.";
  }
  if (director === "scenecraft") {
    return "Pick the plate type that fits the request (an empty environment by default) and write that one image prompt.";
  }
  return "";
}

function referenceList(refs: DirectorRef[]) {
  if (!refs.length) return "No references are attached: describe everything in words.";
  const count = { image: 0, video: 0, audio: 0 };
  const lines = refs.map((r) => {
    count[r.kind] += 1;
    const tag = `@${r.kind}${count[r.kind]}`;
    const extra = r.kind === "video" && r.seconds ? ` (${Math.round(r.seconds)} s)` : "";
    return `- ${tag}: attached ${r.kind}${extra}`;
  });
  return [
    "References attached, in this order. Use exactly these numbered tags; there are no element handles, never invent one:",
    ...lines,
    "The attached images are shown to you below the request, in the same order.",
  ].join("\n");
}

function settingsLine(settings: Record<string, string>) {
  const parts: string[] = [];
  if (settings.duration) parts.push(`total runtime exactly ${settings.duration} seconds`);
  if (settings.aspect_ratio && settings.aspect_ratio !== "auto") parts.push(`frame ${settings.aspect_ratio} (set outside the prompt, never written in it)`);
  if (settings.resolution) parts.push(`rendered at ${settings.resolution}`);
  if (settings.generate_audio === "false") parts.push("no sound is generated");
  return parts.length ? `Settings already chosen in the app: ${parts.join(", ")}.` : "";
}

function frame(input: DirectorInput) {
  return [
    "You are running inside a web app that writes generation prompts. The person typed a short request and pressed one button. They cannot answer questions, approve a treatment or read a pre-prompt check.",
    "So skip every question, treatment, pre-prompt check and approval step of the skill above. Where the skill would ask, make the choice it recommends and go on. Do not research anything: you have no tools.",
    modelFacts(input),
    `Mode of the model: ${VARIANTS[input.variant] ?? input.variant}.`,
    stationRule(input.director),
    settingsLine(input.settings),
    referenceList(input.refs),
    `The whole prompt must stay under ${input.maxChars} characters, counting spaces. Aim for about 85% of that at most.`,
    "Write the prompt in English, whatever the language of the request.",
    "Your whole reply is the prompt itself, as plain text, ready to paste: no title, no numbered reference list, no character count, no code fence, no comment before or after it.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function clean(text: string) {
  return text
    .replace(/^\s*```[a-z]*\n/i, "")
    .replace(/\n```\s*$/, "")
    .trim();
}

export async function writeDirectedPrompt(input: DirectorInput): Promise<string | null> {
  const images = input.refs.filter((r) => r.kind === "image" && r.url).slice(0, MAX_IMAGES_SHOWN);
  const stream = new Anthropic().messages.stream({
    model: "claude-sonnet-5-5",
    max_tokens: 16000,
    output_config: { effort: "medium" },
    system: [
      // Le skill ne change pas d'un appel à l'autre : mis en cache.
      { type: "text", text: SKILLS[input.director], cache_control: { type: "ephemeral" } },
      { type: "text", text: frame(input) },
    ],
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: `Request:\n${input.idea}` },
          ...images.map((r) => ({ type: "image" as const, source: { type: "url" as const, url: r.url! } })),
        ],
      },
    ],
  });
  const message = await stream.finalMessage();
  if (message.stop_reason === "refusal") return null;
  const text = clean(
    message.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n"),
  );
  if (!text) return null;
  return text.slice(0, input.maxChars);
}
