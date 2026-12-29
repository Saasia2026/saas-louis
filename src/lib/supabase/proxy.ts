import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { safeNextPath } from "@/lib/safe-next-path";
import type { Database } from "./database.types";

// Rafraîchit la session Supabase à chaque requête et redirige selon l'état
// de connexion. Vérification optimiste : les pages revérifient côté serveur.
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
          Object.entries(headers).forEach(([key, value]) =>
            response.headers.set(key, value),
          );
        },
      },
    },
  );

  // Ne rien exécuter entre createServerClient et getClaims.
  const { data } = await supabase.auth.getClaims();
  const isLoggedIn = Boolean(data?.claims);
  const { pathname, search } = request.nextUrl;

  if (!isLoggedIn && pathname.startsWith("/dashboard")) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    // La requête suit (?promo= d'une offre, ?need= du studio).
    url.searchParams.set("next", pathname + search);
    return redirectWithCookies(url, response);
  }

  if (isLoggedIn && pathname === "/login") {
    // Déjà connecté : on va quand même à la page demandée.
    const target = new URL(safeNextPath(request.nextUrl.searchParams.get("next")), request.url);
    const url = request.nextUrl.clone();
    url.pathname = target.pathname.startsWith("/login") ? "/dashboard" : target.pathname;
    url.search = target.search;
    url.hash = target.hash;
    return redirectWithCookies(url, response);
  }

  return response;
}

function redirectWithCookies(url: URL, from: NextResponse) {
  const redirect = NextResponse.redirect(url);
  from.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
  return redirect;
}
