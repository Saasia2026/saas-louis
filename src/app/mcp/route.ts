import { createMcpHandler } from "@modelcontextprotocol/server";
import { bearerGate } from "@/lib/connector/auth";
import { connectorServer } from "@/lib/connector/server";

// Connecteur MCP du site (Claude, ChatGPT…) : https://www.owarde.com/mcp.
// Sans jeton, la réponse 401 indique où se connecter (voir
// /.well-known/oauth-protected-resource/mcp).

// Lancer un remplacement envoie le clip au fournisseur avant de répondre.
export const maxDuration = 300;

const handler = createMcpHandler(({ authInfo }) => {
  const userId = authInfo?.extra?.userId;
  if (typeof userId !== "string") throw new Error("Connecteur sans utilisateur");
  return connectorServer(userId);
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version",
};

function withCors(response: Response) {
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(CORS)) out.headers.set(k, v);
  return out;
}

async function serve(request: Request) {
  const auth = await bearerGate(request);
  if (auth instanceof Response) return withCors(auth);
  return withCors(await handler.fetch(request, { authInfo: auth }));
}

export const GET = serve;
export const POST = serve;
export const DELETE = serve;

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
