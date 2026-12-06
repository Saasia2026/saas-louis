"use client";

import dynamic from "next/dynamic";

// La maquette (three.js, maquette gardée dans le navigateur) ne se rend que
// côté navigateur.
export const BlockingClient = dynamic(() => import("./blocking-studio").then((m) => m.BlockingStudio), {
  ssr: false,
});
