import Link from "next/link";
import { BackdropPhoto } from "@/app/backdrop-photo";
import { LanguageSwitcher } from "@/app/language-switcher";
import { CONTACT_EMAIL } from "@/lib/site";

// Page de texte légal (conditions d'utilisation, confidentialité), au style
// de la landing : un bandeau photo avec le titre, puis le texte, numéroté,
// sur fond sombre pour la lecture. « {email} » dans un paragraphe devient
// l'adresse de contact, cliquable.
export function LegalPage({
  eyebrow,
  title,
  updated,
  sections,
  back,
}: {
  eyebrow: string;
  title: string;
  updated: string;
  sections: readonly { title: string; paragraphs: readonly string[] }[];
  back: string;
}) {
  return (
    <div className="video-page flex min-h-dvh flex-1 flex-col bg-bg">
      <section className="relative isolate flex min-h-[42vh] flex-col overflow-hidden">
        <BackdropPhoto src="/photos/blue-eye.jpg" focus="50% 22%" contained />
        <div
          aria-hidden
          className="absolute inset-x-0 bottom-0 h-1/2"
          style={{ zIndex: -5, background: "linear-gradient(to bottom, transparent, #08080b)" }}
        />
        <header
          className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 pt-5 sm:px-6"
          style={{ paddingTop: "calc(1.25rem + env(safe-area-inset-top))" }}
        >
          <Link href="/" className="font-wide text-[0.95rem] tracking-wide uppercase">
            Owarde
          </Link>
          <LanguageSwitcher />
        </header>
        <div className="mx-auto mt-auto w-full max-w-3xl px-5 pt-16 pb-8 sm:px-6">
          <p className="eyebrow animate-fade-up">{eyebrow}</p>
          <h1 className="mt-4 animate-fade-up font-headline text-5xl leading-[0.95] [animation-delay:80ms] sm:text-6xl">{title}</h1>
          <p className="mt-3 animate-fade-up text-sm text-muted [animation-delay:120ms]">{updated}</p>
        </div>
      </section>

      <main className="mx-auto w-full max-w-3xl flex-1 px-5 pb-16 sm:px-6">
        <ol className="flex flex-col">
          {sections.map((section, i) => (
            <li key={section.title} className="grid gap-3 border-t border-line py-8 sm:grid-cols-[3rem_minmax(0,1fr)]">
              <span className="font-headline text-sm text-faint tabular-nums">{String(i + 1).padStart(2, "0")}</span>
              <section>
                <h2 className="font-headline text-2xl leading-tight">{section.title}</h2>
                <div className="mt-3 flex flex-col gap-2 text-[0.9375rem] leading-relaxed text-muted">
                  {section.paragraphs.map((paragraph) => {
                    const [before, after] = paragraph.split("{email}");
                    return (
                      <p key={paragraph}>
                        {before}
                        {after !== undefined && (
                          <a href={`mailto:${CONTACT_EMAIL}`} className="text-text underline">
                            {CONTACT_EMAIL}
                          </a>
                        )}
                        {after}
                      </p>
                    );
                  })}
                </div>
              </section>
            </li>
          ))}
        </ol>

        <Link href="/" className="btn btn-primary mt-6">
          {back}
        </Link>
      </main>
    </div>
  );
}
