import { TitleLines } from "@/app/title-lines";

export function PageHeader({
  title,
  actions,
}: {
  title: string;
  // Boutons ou indicateurs alignés à droite du titre.
  actions?: React.ReactNode;
}) {
  return (
    <header className="flex animate-fade-up flex-wrap items-end justify-between gap-6 border-b border-line pb-8">
      <h1 className="text-gradient font-headline text-[2.4rem] leading-[0.92] sm:text-5xl">
        <TitleLines text={title} />
      </h1>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}
