import { Plug } from "lucide-react";
import Link from "next/link";
import { getDictionary } from "@/i18n/server";
import { connectorUrl } from "../../connect/connector-url";
import { CopyUrl } from "../../connect/copy-url";
import cs from "../../create/creator.module.css";
import { RefreshButton } from "./refresh-button";
import s from "./blocking.module.css";

// La maquette se construit avec le Claude ou le ChatGPT du client (outil
// build_blockout du connecteur) : tant qu'aucune IA n'est branchée sur son
// compte, la page ne montre que la marche à suivre.
export async function ConnectGate() {
  const t = await getDictionary();
  const b = t.blocking;
  const c = t.create;
  const C = t.connect;
  const url = await connectorUrl();

  return (
    <div className={cs.page}>
      <aside className={cs.aside}>
        <div className={cs.panel}>
          <div className={cs.modeTabs}>
            <Link href="/dashboard/video" className={cs.mode}>
              {c.titles.video}
            </Link>
            <Link href="/dashboard/video/edit" className={cs.mode}>
              {c.titles["video-edit"]}
            </Link>
            <Link href="/dashboard/video/room" className={cs.mode}>
              {t.room.title}
            </Link>
            <span className={cs.modeOn}>{b.title}</span>
          </div>
        </div>
      </aside>

      <section className={cs.canvas}>
        <div className={s.gate}>
          <Plug size={26} className={s.gateIcon} />
          <h1 className={s.gateTitle}>{b.gateTitle}</h1>
          <p className={s.gateText}>{b.gateText}</p>
          <div>
            <p className="label">{C.urlLabel}</p>
            <CopyUrl url={url} />
          </div>
          <div className={s.gateGuides}>
            {[
              { title: C.claudeTitle, steps: C.claudeSteps },
              { title: C.chatgptTitle, steps: C.chatgptSteps },
            ].map((g) => (
              <div key={g.title} className={s.gateGuide}>
                <h3>{g.title}</h3>
                <ol>
                  {g.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
          <div className={s.gateActions}>
            <RefreshButton label={b.gateDone} />
            <Link href="/dashboard/connect" className={s.gateLink}>
              {b.gateGuide}
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
