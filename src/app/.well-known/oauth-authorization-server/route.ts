import { AUTH_SERVER } from "@/lib/connector/auth";

// Copie du document du serveur OAuth (Supabase Auth), pour les clients qui
// le cherchent à la racine du site plutôt que chez le serveur annoncé.
export async function GET() {
  const origin = new URL(AUTH_SERVER);
  const res = await fetch(`${origin.origin}/.well-known/oauth-authorization-server${origin.pathname}`, {
    next: { revalidate: 3600 },
  }).catch(() => null);
  if (!res?.ok) return Response.json({ error: "unavailable" }, { status: 503 });
  return Response.json(await res.json(), {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" },
  });
}
