import { protectedResourceMetadata } from "@/lib/connector/auth";

// Où se connecter pour utiliser le connecteur (RFC 9728), pour les clients
// qui ne lisent pas le chemin de /mcp.
export function GET(request: Request) {
  return Response.json(protectedResourceMetadata(request), {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" },
  });
}
