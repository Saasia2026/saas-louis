import { protectedResourceMetadata } from "@/lib/connector/auth";

// Où se connecter pour utiliser /mcp (RFC 9728) : le serveur OAuth de
// Supabase Auth.
export function GET(request: Request) {
  return Response.json(protectedResourceMetadata(request), {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" },
  });
}
