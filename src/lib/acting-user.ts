import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

// Utilisateur pour qui agit le connecteur (Claude, ChatGPT…), le temps d'un
// appel d'outil, après vérification de son jeton (voir src/app/mcp). Les
// actions serveur lancées depuis le navigateur ne passent jamais par ici :
// elles gardent l'utilisateur de leur cookie.
const store = new AsyncLocalStorage<string>();

export function runAsUser<T>(userId: string, fn: () => Promise<T>) {
  return store.run(userId, fn);
}

export function connectorUserId() {
  return store.getStore() ?? null;
}
