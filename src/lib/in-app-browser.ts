// Navigateurs intégrés aux applis (lien ouvert depuis TikTok, Instagram…).
// Google y refuse toute connexion (« disallowed_useragent ») : la page de
// connexion propose alors l'email.
export function isInAppBrowser(userAgent: string | null | undefined) {
  return /musical_ly|BytedanceWebview|TikTok|Instagram|FBAN|FBAV|FB_IAB|Snapchat|\bLine\/|; wv\)/i.test(userAgent ?? "");
}
