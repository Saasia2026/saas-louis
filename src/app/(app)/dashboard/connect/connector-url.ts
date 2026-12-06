import "server-only";
import { headers } from "next/headers";

// Adresse du connecteur à coller dans Claude ou ChatGPT, sur le domaine où
// la page est ouverte.
export async function connectorUrl() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "www.owarde.com";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}/mcp`;
}
