import { networkInterfaces } from "node:os";
import type { NextConfig } from "next";

// Adresses IPv4 de la machine sur le réseau local, pour ouvrir le serveur de
// dev depuis un téléphone sur le même Wi-Fi (http://<ip>:3000).
const lanAddresses = Object.values(networkInterfaces())
  .flat()
  .filter((net) => net && net.family === "IPv4" && !net.internal)
  .map((net) => net!.address);

const OLD_HOSTS = ["twinpost.video", "www.twinpost.video"];
const NEW_ORIGIN = "https://www.owarde.com";

const nextConfig: NextConfig = {
  allowedDevOrigins: lanAddresses,
  // ffmpeg-static résout son binaire depuis son propre dossier : il ne doit
  // pas être bundlé, et le binaire doit être embarqué là où on assemble.
  serverExternalPackages: ["ffmpeg-static"],
  outputFileTracingIncludes: {
    "/dashboard/generate": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/api/swap/webhook": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/api/swap/tick": ["./node_modules/ffmpeg-static/ffmpeg*"],
    // Pages qui mesurent ou découpent un clip (création, montage).
    "/dashboard/video": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/dashboard/video/edit": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/dashboard/video/room": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/dashboard/video/blocking": ["./node_modules/ffmpeg-static/ffmpeg*"],
    "/dashboard/cinema": ["./node_modules/ffmpeg-static/ffmpeg*"],
    // Connecteur Claude / ChatGPT : il mesure les clips avant de donner un prix.
    "/mcp": ["./node_modules/ffmpeg-static/ffmpeg*"],
  },
  async redirects() {
    return [
      // L'ancien domaine mène au nouveau, page pour page. Les routes /api y
      // répondent toujours : les appels de serveur à serveur (tâches de fond,
      // retours des fournisseurs) ne suivent pas une redirection.
      ...OLD_HOSTS.flatMap((host) => [
        {
          source: "/",
          has: [{ type: "host" as const, value: host }],
          destination: NEW_ORIGIN,
          permanent: true,
        },
        {
          source: "/:path((?!api/).+)",
          has: [{ type: "host" as const, value: host }],
          destination: `${NEW_ORIGIN}/:path`,
          permanent: true,
        },
      ]),
      // Les pages Viralité et Mes vidéos n'existent plus : leurs anciens
      // liens mènent au studio (les vidéos y sont dans l'onglet Historique).
      { source: "/dashboard/viral", destination: "/dashboard/generate", permanent: false },
      { source: "/dashboard/videos", destination: "/dashboard/generate", permanent: false },
    ];
  },
};

export default nextConfig;
