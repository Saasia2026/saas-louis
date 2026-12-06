import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDictionary } from "@/i18n/server";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "../../page-header";
import { CopyUrl } from "./copy-url";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getDictionary();
  return { title: `${t.connect.title} — Owarde` };
}

// Comment brancher son propre Claude ou ChatGPT sur Owarde (connecteur MCP,
// voir src/app/mcp) : l'adresse à coller et les étapes.
export default async function ConnectPage() {
  const t = await getDictionary();
  const C = t.connect;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) redirect("/login?next=/dashboard/connect");

  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "www.owarde.com";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const url = `${proto}://${host}/mcp`;

  const guides = [
    { title: C.claudeTitle, steps: C.claudeSteps },
    { title: C.chatgptTitle, steps: C.chatgptSteps },
  ];

  return (
    <div>
      <PageHeader eyebrow="Claude · ChatGPT" title={C.title} />

      <p className="mt-8 max-w-2xl animate-fade-up text-base leading-relaxed text-muted">{C.intro}</p>

      <section className="mt-8 max-w-2xl animate-fade-up">
        <p className="label">{C.urlLabel}</p>
        <CopyUrl url={url} />
      </section>

      <div className="mt-10 grid max-w-4xl animate-fade-up gap-4 md:grid-cols-2">
        {guides.map((g) => (
          <section key={g.title} className="panel p-5 sm:p-6">
            <h2 className="text-base font-semibold">{g.title}</h2>
            <ol className="mt-4 flex flex-col gap-3">
              {g.steps.map((step, i) => (
                <li key={step} className="flex gap-3 text-sm leading-relaxed text-muted">
                  <span className="font-mono text-xs leading-6 text-faint">{String(i + 1).padStart(2, "0")}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>

      <section className="mt-10 max-w-2xl animate-fade-up">
        <h2 className="text-base font-semibold">{C.examplesTitle}</h2>
        <ul className="mt-3 flex flex-col gap-2">
          {C.examples.map((ex) => (
            <li key={ex} className="rounded-2xl border border-line px-4 py-3 text-sm">
              {ex}
            </li>
          ))}
        </ul>
        <p className="mt-5 text-sm text-muted">{C.filesNote}</p>
      </section>
    </div>
  );
}
