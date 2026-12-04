// Scène du studio : fond plat de l'app, sans vidéo ni grand titre ; le
// générateur se range en panneau à gauche et les rendus occupent le reste.
export function StudioStage({ children }: { children: React.ReactNode }) {
  return <div className="studio-stage">{children}</div>;
}
