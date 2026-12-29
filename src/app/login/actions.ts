"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { fmt } from "@/i18n/config";
import { getDictionary } from "@/i18n/server";
import { claimRefCode, rememberRefCode } from "@/lib/referral";
import { safeNextPath } from "@/lib/safe-next-path";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Étapes de la page : l'email d'abord, puis celle qui correspond au compte.
export type AuthStep = "email" | "password" | "create" | "google" | "forgot" | "confirm" | "reset";
// `step` : étape où la page doit aller après l'action.
export type AuthState = { error?: string; message?: string; step?: AuthStep };

const MIN_PASSWORD_LENGTH = 8;
// Longueur réglée dans Supabase (Email > Email OTP Length).
const CODE_PATTERN = /^\d{6}$/;

function readEmail(formData: FormData) {
  return String(formData.get("email") ?? "").trim().toLowerCase();
}

// Origine publique du site, pour les liens envoyés par email.
async function appOrigin() {
  return process.env.NEXT_PUBLIC_APP_URL ?? (await headers()).get("origin") ?? "";
}

// Retour d'un lien reçu par email. `flow` permet à /auth/confirm d'expliquer
// un échec (lien ouvert dans un autre navigateur, déjà utilisé…).
async function confirmUrl(next: string, flow: "signup" | "reset") {
  return `${await appOrigin()}/auth/confirm?next=${encodeURIComponent(next)}&flow=${flow}`;
}

// Trop d'envois : attendre « un instant » ne suffit pas, il faut le dire.
function isEmailLimit(error: { code?: string; status?: number }) {
  return (
    error.code === "over_email_send_rate_limit" ||
    error.code === "over_request_rate_limit" ||
    error.status === 429
  );
}

// Étape 1 : l'email seul. Le serveur choisit la suite, le visiteur n'a pas à
// se rappeler s'il a déjà un compte.
export async function continueWithEmail(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = readEmail(formData);
  const t = (await getDictionary()).login;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: t.errors.badEmail };

  try {
    const { data, error } = await createAdminClient().rpc("login_method", { p_email: email });
    if (error) throw error;
    if (data === "google") return { step: "google" };
    if (data === "password") return { step: "password" };
  } catch (e) {
    // Recherche en panne : on propose la création. Si le compte existe déjà,
    // signUp le voit et renvoie à l'étape mot de passe.
    console.error("login_method", e);
  }
  return { step: "create" };
}

export async function signIn(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = readEmail(formData);
  const password = String(formData.get("password") ?? "");
  const t = (await getDictionary()).login;
  if (!email || !password) return { error: t.errors.missing };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    // Inscription laissée en route : un nouveau code part tout de suite.
    if (error.code === "email_not_confirmed") {
      const sent = await sendSignupCode(supabase, email, safeNextPath(formData.get("next")));
      // Refus car un code est parti il y a moins d'une minute : il est encore
      // bon, rien à signaler.
      if (!sent || /security purposes/i.test(sent.message)) return { step: "confirm" };
      return { step: "confirm", error: isEmailLimit(sent) ? t.errors.emailLimit : t.errors.resetFailed };
    }
    if (error.code === "over_request_rate_limit" || error.status === 429) return { error: t.errors.tooMany };
    if (error.code === "invalid_credentials" || error.status === 400) return { error: t.errors.wrong };
    // Panne du service d'authentification (quota dépassé, indisponibilité).
    // Ne pas laisser croire à un mauvais mot de passe : on cherche alors
    // pendant des heures un problème qui n'existe pas.
    return { error: t.errors.unavailable };
  }

  redirect(safeNextPath(formData.get("next")));
}

export async function signUp(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = readEmail(formData);
  const password = String(formData.get("password") ?? "");
  const next = safeNextPath(formData.get("next"));
  const t = (await getDictionary()).login;
  if (!email || !password) return { error: t.errors.missing };
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: fmt(t.errors.tooShort, { min: MIN_PASSWORD_LENGTH }) };
  }

  // Code partenaire tapé à l'inscription : rattaché dès que la session
  // existe (ici, ou au retour du lien de confirmation).
  await rememberRefCode(formData.get("code"));

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: await confirmUrl(next, "signup") },
  });
  if (error) {
    if (error.code === "weak_password") return { error: t.errors.weak };
    if (error.code === "user_already_exists") return { step: "password", error: t.errors.exists };
    if (isEmailLimit(error)) return { error: t.errors.emailLimit };
    return { error: t.errors.signUpFailed };
  }

  // Confirmation d'email désactivée côté Supabase : la session existe déjà.
  if (data.session) {
    await claimRefCode(supabase);
    redirect(next);
  }

  // Email déjà inscrit : Supabase répond comme si tout allait bien, mais sans
  // identité, et n'envoie aucun email. Sans ce test, on ferait attendre un
  // message qui n'arrivera jamais.
  if (data.user && data.user.identities?.length === 0) {
    return { step: "password", error: t.errors.exists };
  }

  return { step: "confirm" };
}

async function sendSignupCode(supabase: Awaited<ReturnType<typeof createClient>>, email: string, next: string) {
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: await confirmUrl(next, "signup") },
  });
  return error;
}

// Code à 6 chiffres reçu par email : active le compte et ouvre la session
// dans la même page.
export async function verifyCode(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = readEmail(formData);
  const token = String(formData.get("token") ?? "").replace(/\s/g, "");
  const t = (await getDictionary()).login;
  if (!email || !CODE_PATTERN.test(token)) return { error: t.errors.badCode };

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
  if (error) {
    if (error.status === 429) return { error: t.errors.tooMany };
    if (error.code === "otp_expired" || error.status === 403) return { error: t.errors.badCode };
    console.error("verifyOtp", error.code, error.status);
    return { error: t.errors.verifyFailed };
  }

  await claimRefCode(supabase);
  redirect(safeNextPath(formData.get("next")));
}

// Renvoie l'email qui active le compte.
export async function resendConfirmation(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = readEmail(formData);
  const t = (await getDictionary()).login;
  if (!email) return { error: t.errors.badEmail };

  const supabase = await createClient();
  const error = await sendSignupCode(supabase, email, safeNextPath(formData.get("next")));
  if (error) return { error: isEmailLimit(error) ? t.errors.emailLimit : t.errors.resetFailed };
  return { message: t.resent };
}

// Connexion par compte Google. Supabase renvoie l'URL de consentement ;
// Google revient ensuite sur /auth/confirm avec un ?code= que la route
// échange contre une session. Vaut aussi pour une première inscription.
export async function signInWithGoogle(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const next = safeNextPath(formData.get("next"));
  const origin = await appOrigin();
  const supabase = await createClient();

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${origin}/auth/confirm?next=${encodeURIComponent(next)}&flow=google`,
    },
  });
  if (error || !data.url) {
    return { error: (await getDictionary()).login.errors.googleFailed };
  }

  redirect(data.url);
}

// Envoie le lien de réinitialisation. La réponse est la même que le compte
// existe ou non.
export async function requestPasswordReset(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const email = readEmail(formData);
  const t = (await getDictionary()).login;
  if (!email) return { error: t.errors.badEmail };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: await confirmUrl("/auth/password", "reset"),
  });
  // Seule une panne d'envoi est signalée ; un email inconnu ne l'est pas.
  if (error && error.code !== "user_not_found") {
    return { error: isEmailLimit(error) ? t.errors.emailLimit : t.errors.resetFailed };
  }
  return { step: "reset" };
}

// Nouveau mot de passe, une fois la session ouverte par le lien reçu.
export async function updatePassword(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const password = String(formData.get("password") ?? "");
  const confirmation = String(formData.get("confirmation") ?? "");
  const t = (await getDictionary()).password;

  if (!password || !confirmation) {
    return { error: t.errors.missing };
  }
  if (password !== confirmation) {
    return { error: t.errors.mismatch };
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { error: fmt(t.errors.tooShort, { min: MIN_PASSWORD_LENGTH }) };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (error.code === "weak_password") {
      return { error: t.errors.weak };
    }
    return { error: t.errors.failed };
  }

  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
