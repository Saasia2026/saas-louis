import "server-only";
import { OAuthError, OAuthErrorCode, requireBearerAuth, type AuthInfo } from "@modelcontextprotocol/server";
import { createClient } from "@supabase/supabase-js";

// Connexion du connecteur : Supabase Auth sert de serveur OAuth 2.1 (il
// inscrit Claude ou ChatGPT, montre notre page /oauth/consent, délivre les
// jetons) ; ici on ne fait que vérifier le jeton reçu, signé ES256, avec les
// clés publiques du projet.

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/$/, "");
export const AUTH_SERVER = `${SUPABASE_URL}/auth/v1`;

const verifierClient = createClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

export function mcpUrl(request: Request) {
  return new URL("/mcp", request.url);
}

export function resourceMetadataUrl(request: Request) {
  return new URL("/.well-known/oauth-protected-resource/mcp", request.url).toString();
}

// Document RFC 9728 : où se connecter pour utiliser /mcp.
export function protectedResourceMetadata(request: Request) {
  return {
    resource: mcpUrl(request).toString(),
    authorization_servers: [AUTH_SERVER],
    bearer_methods_supported: ["header"],
    resource_name: "Owarde",
    resource_documentation: new URL("/dashboard/connect", request.url).toString(),
  };
}

const verifier = {
  async verifyAccessToken(token: string): Promise<AuthInfo> {
    // Jeton mal formé : getClaims lève au lieu de rendre une erreur.
    const { data, error } = await verifierClient.auth.getClaims(token).catch((e: unknown) => ({ data: null, error: e }));
    const claims = data?.claims;
    if (error || !claims?.sub || claims.role !== "authenticated" || typeof claims.exp !== "number") {
      throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid or expired token");
    }
    const clientId = (claims as { client_id?: unknown }).client_id;
    const scope = (claims as { scope?: unknown }).scope;
    return {
      token,
      clientId: typeof clientId === "string" ? clientId : "owarde",
      scopes: typeof scope === "string" ? scope.split(" ").filter(Boolean) : [],
      expiresAt: claims.exp,
      extra: { userId: claims.sub },
    };
  },
};

export function bearerGate(request: Request) {
  return requireBearerAuth({ verifier, resourceMetadataUrl: resourceMetadataUrl(request) })(request);
}
