"use client";

import { Eye, EyeOff, MailCheck } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { fmt } from "@/i18n/config";
import { useI18n } from "@/i18n/provider";
import {
  continueWithEmail,
  requestPasswordReset,
  resendConfirmation,
  signIn,
  signInWithGoogle,
  signUp,
  verifyCode,
  type AuthState,
  type AuthStep,
} from "./actions";

// Délai imposé par Supabase entre deux emails à la même adresse.
const RESEND_DELAY = 60;
// Même longueur que dans actions.ts et dans les réglages Supabase.
const CODE_LENGTH = 6;

type Action = (prev: AuthState, formData: FormData) => Promise<AuthState>;

// Une seule entrée : Google ou l'email. L'étape suivante dépend du compte
// (mot de passe, création, ou Google), choisie par le serveur.
export function AuthForm({
  next,
  notice,
  refCode,
  inApp,
  freeCredits,
  fromStudio,
}: {
  next?: string;
  // Message d'arrivée (lien expiré, adresse confirmée…).
  notice?: { tone: "error" | "success"; text: string };
  // Code partenaire déjà connu (lien ?ref=), prérempli à l'inscription.
  refCode?: string;
  // Navigateur intégré à une appli : Google y est bloqué.
  inApp: boolean;
  freeCredits: string;
  fromStudio: boolean;
}) {
  const { t } = useI18n();
  const L = t.login;
  const [step, setStep] = useState<AuthStep>("email");
  const [email, setEmail] = useState("");
  // Message gardé quand une action change d'étape.
  const [carried, setCarried] = useState<string>();

  function go(to: AuthStep, error?: string) {
    setCarried(error);
    setStep(to);
  }

  const heads: Record<AuthStep, [string, string]> = {
    email: [L.title, fromStudio ? L.fromStudio : L.subtitle],
    password: [L.passwordTitle, L.passwordIntro],
    create: [L.createTitle, freeCredits],
    google: [L.googleTitle, L.googleIntro],
    forgot: [L.forgotTitle, L.forgotIntro],
    confirm: [L.codeTitle, L.confirmIntro],
    reset: [L.checkTitle, L.resetIntro],
  };
  const [title, intro] = heads[step];
  const shared = { email, next, go, initialError: carried };

  return (
    <div>
      {(step === "confirm" || step === "reset") && <MailCheck aria-hidden className="mx-auto mb-4 size-9" />}
      <h1 className="text-center font-headline text-4xl leading-none text-balance">{title}</h1>
      <p className="mx-auto mt-3 max-w-xs text-center text-sm text-pretty text-muted">{intro}</p>

      <div className="mt-7">
        {step === "email" ? (
          <EmailStep email={email} setEmail={setEmail} next={next} go={go} notice={notice} inApp={inApp} />
        ) : (
          <>
            <div className="mb-4 flex items-center justify-between gap-3 rounded-[0.875rem] border border-line px-4 py-3 text-sm">
              <span className="min-w-0 truncate">{email}</span>
              <button type="button" onClick={() => go("email")} className="shrink-0 text-muted underline hover:text-text">
                {L.edit}
              </button>
            </div>
            {step === "password" && <PasswordStep {...shared} />}
            {step === "create" && <CreateStep {...shared} refCode={refCode} />}
            {step === "google" && <GoogleStep {...shared} inApp={inApp} />}
            {step === "forgot" && <ForgotStep {...shared} />}
            {step === "confirm" && <ConfirmStep {...shared} />}
            {step === "reset" && (
              <>
                <p className="text-center text-sm text-muted">{L.spam}</p>
                <TextButton onClick={() => go("password")}>{L.backToSignIn}</TextButton>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

type StepProps = {
  email: string;
  next?: string;
  go: (to: AuthStep, error?: string) => void;
  initialError?: string;
};

// Action de formulaire qui change d'étape quand le serveur le demande.
function useStepAction(action: Action, go: StepProps["go"], initialError?: string) {
  return useActionState<AuthState, FormData>(
    async (prev, formData) => {
      const result = await action(prev, formData);
      if (result?.step) go(result.step, result.error);
      return result ?? {};
    },
    { error: initialError },
  );
}

function EmailStep({
  email,
  setEmail,
  next,
  go,
  notice,
  inApp,
}: {
  email: string;
  setEmail: (v: string) => void;
  next?: string;
  go: StepProps["go"];
  notice?: { tone: "error" | "success"; text: string };
  inApp: boolean;
}) {
  const [state, formAction, pending] = useStepAction(continueWithEmail, go);
  const { t } = useI18n();
  const L = t.login;

  return (
    <>
      {notice && !state.error && (
        <p role="status" className={`mb-5 rounded-[0.875rem] border border-line p-3.5 text-sm ${notice.tone === "error" ? "text-danger" : "text-success"}`}>
          {notice.text}
        </p>
      )}
      {!inApp && (
        <>
          <GoogleButton next={next} />
          <div className="my-5 flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-line" />
            {L.orEmail}
            <span className="h-px flex-1 bg-line" />
          </div>
        </>
      )}
      <form action={formAction} className="flex flex-col gap-3">
        <label className="flex flex-col gap-2">
          <span className="text-sm font-medium">{L.email}</span>
          <input
            type="email"
            name="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            placeholder={L.emailPlaceholder}
            className="field py-3 text-base"
          />
        </label>
        <Feedback state={state} />
        <Submit pending={pending}>{L.continue}</Submit>
      </form>
      {inApp && <p className="mt-5 text-center text-sm text-pretty text-muted">{L.inApp}</p>}
      <p className="mt-7 text-center text-xs text-muted">
        {t.terms.accept}{" "}
        <Link href="/conditions" className="underline hover:text-text">
          {t.terms.link.toLowerCase()}
        </Link>
        .
      </p>
    </>
  );
}

function PasswordStep({ email, next, go, initialError }: StepProps) {
  const [state, formAction, pending] = useStepAction(signIn, go, initialError);
  const { t } = useI18n();

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <Hidden email={email} next={next} />
      <PasswordField autoComplete="current-password" />
      <Feedback state={state} />
      <Submit pending={pending}>{t.login.submitSignIn}</Submit>
      <TextButton onClick={() => go("forgot")}>{t.login.forgot}</TextButton>
    </form>
  );
}

function CreateStep({ email, next, go, initialError, refCode }: StepProps & { refCode?: string }) {
  const [state, formAction, pending] = useStepAction(signUp, go, initialError);
  const [code, setCode] = useState(refCode ?? "");
  const [showCode, setShowCode] = useState(Boolean(refCode));
  const { t } = useI18n();

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <Hidden email={email} next={next} />
      <PasswordField autoComplete="new-password" minLength={8} hint={t.login.passwordHint} />
      {showCode && (
        <label className="flex flex-col gap-2">
          <span className="text-sm font-medium">{t.login.code}</span>
          <input
            type="text"
            name="code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            maxLength={32}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="field py-3 text-base uppercase"
          />
        </label>
      )}
      <Feedback state={state} />
      <Submit pending={pending}>{t.login.submitSignUp}</Submit>
      {!showCode && <TextButton onClick={() => setShowCode(true)}>{t.login.haveCode}</TextButton>}
    </form>
  );
}

function GoogleStep({ next, go, inApp }: StepProps & { inApp: boolean }) {
  const { t } = useI18n();
  return (
    <>
      {inApp ? (
        <p className="text-center text-sm text-pretty text-muted">{t.login.inAppGoogle}</p>
      ) : (
        <GoogleButton next={next} />
      )}
      <TextButton onClick={() => go("forgot")}>{t.login.setPassword}</TextButton>
    </>
  );
}

function ForgotStep({ email, go, initialError }: StepProps) {
  const [state, formAction, pending] = useStepAction(requestPasswordReset, go, initialError);
  const { t } = useI18n();

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <Hidden email={email} />
      <Feedback state={state} />
      <Submit pending={pending}>{t.login.submitReset}</Submit>
      <TextButton onClick={() => go("password")}>{t.login.backToSignIn}</TextButton>
    </form>
  );
}

function ConfirmStep({ email, next, go, initialError }: StepProps) {
  const [state, formAction, pending] = useStepAction(verifyCode, go);
  const [sent, resendAction, resending] = useStepAction(resendConfirmation, go, initialError);
  const [code, setCode] = useState("");
  // Envoi refusé (initialError) : on peut réessayer tout de suite.
  const [wait, setWait] = useState(initialError ? 0 : RESEND_DELAY);
  const formRef = useRef<HTMLFormElement>(null);
  const { t } = useI18n();

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  // Sixième chiffre tapé ou code collé : la vérification part toute seule.
  useEffect(() => {
    if (code.length === CODE_LENGTH) formRef.current?.requestSubmit();
  }, [code]);

  return (
    <>
      <form ref={formRef} action={formAction} className="flex flex-col gap-3">
        <Hidden email={email} next={next} />
        <CodeField value={code} onChange={setCode} invalid={Boolean(state.error) && !pending} />
        <Feedback state={pending ? {} : state} />
        <Submit pending={pending}>{t.login.verify}</Submit>
      </form>
      <form action={resendAction} onSubmit={() => setWait(RESEND_DELAY)} className="mt-4 flex flex-col items-center gap-1 text-center">
        <Hidden email={email} next={next} />
        <Feedback state={sent} />
        <p className="text-sm text-muted">{t.login.spam}</p>
        <button
          type="submit"
          disabled={resending || wait > 0}
          className="py-2 text-sm underline hover:text-text disabled:text-muted disabled:no-underline"
        >
          {resending ? t.login.wait : wait > 0 ? fmt(t.login.resendIn, { s: wait }) : t.login.resend}
        </button>
      </form>
    </>
  );
}

// Un seul vrai champ, posé sur six cases dessinées : coller, effacer et le
// remplissage automatique du téléphone marchent sans code en plus.
function CodeField({ value, onChange, invalid }: { value: string; onChange: (v: string) => void; invalid: boolean }) {
  const { t } = useI18n();
  const active = Math.min(value.length, CODE_LENGTH - 1);

  return (
    <div className="group relative">
      <div aria-hidden className="grid grid-cols-6 gap-2">
        {Array.from({ length: CODE_LENGTH }, (_, i) => (
          <span
            key={i}
            className={`grid h-14 place-items-center rounded-[0.875rem] border bg-surface-2 text-2xl font-semibold tabular-nums ${
              invalid ? "border-danger" : "border-line"
            } ${i === active ? "group-focus-within:border-text" : ""}`}
          >
            {value[i] ?? ""}
          </span>
        ))}
      </div>
      <input
        type="text"
        name="token"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        required
        aria-label={t.login.codeLabel}
        aria-invalid={invalid}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH))}
        className="absolute inset-0 size-full cursor-text opacity-0"
      />
    </div>
  );
}

function Hidden({ email, next }: { email: string; next?: string }) {
  return (
    <>
      {/* Lu par les gestionnaires de mots de passe, d'où le champ texte. */}
      <input type="text" name="email" value={email} readOnly autoComplete="username" className="hidden" />
      {next && <input type="hidden" name="next" value={next} />}
    </>
  );
}

function PasswordField({
  autoComplete,
  minLength,
  hint,
}: {
  autoComplete: "current-password" | "new-password";
  minLength?: number;
  hint?: string;
}) {
  const { t } = useI18n();
  const [value, setValue] = useState("");
  const [visible, setVisible] = useState(false);
  const label = visible ? t.login.hidePassword : t.login.showPassword;

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="login-password" className="text-sm font-medium">
        {t.login.password}
      </label>
      <div className="relative">
        <input
          id="login-password"
          type={visible ? "text" : "password"}
          name="password"
          required
          autoFocus
          minLength={minLength}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete={autoComplete}
          aria-describedby={hint ? "login-password-hint" : undefined}
          className="field py-3 pr-12 text-base"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={label}
          title={label}
          className="absolute inset-y-0 right-0 grid w-12 place-items-center text-muted hover:text-text"
        >
          {visible ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
        </button>
      </div>
      {hint && (
        <p id="login-password-hint" className="text-xs text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

function Feedback({ state }: { state: AuthState }) {
  return (
    <div aria-live="polite" className="text-sm empty:hidden">
      {state.error && <p className="text-danger">{state.error}</p>}
      {state.message && <p className="text-success">{state.message}</p>}
    </div>
  );
}

function Submit({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <button type="submit" disabled={pending} className="btn btn-accent w-full py-3.5 text-base">
      {pending ? t.login.wait : children}
    </button>
  );
}

function TextButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="mx-auto mt-2 block py-2 text-sm text-muted underline hover:text-text">
      {children}
    </button>
  );
}

function GoogleButton({ next }: { next?: string }) {
  const [state, formAction, pending] = useActionState<AuthState, FormData>(signInWithGoogle, {});
  const { t } = useI18n();

  return (
    <form action={formAction} className="flex flex-col gap-3">
      {next && <input type="hidden" name="next" value={next} />}
      <button type="submit" disabled={pending} className="btn btn-primary w-full py-3.5 text-base">
        <GoogleMark />
        {pending ? t.login.wait : t.login.google}
      </button>
      <Feedback state={state} />
    </form>
  );
}

// Logo Google, aux couleurs officielles : elles ne suivent pas le thème.
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.06 5.08-4.39 6.64v5.52h7.11c4.16-3.83 6.56-9.47 6.56-16.17z"
      />
      <path
        fill="#34A853"
        d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.11-5.52c-1.97 1.32-4.49 2.1-7.45 2.1-5.73 0-10.58-3.87-12.31-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46z"
      />
      <path
        fill="#FBBC05"
        d="M11.69 28.18C11.25 26.86 11 25.45 11 24s.25-2.86.69-4.18v-5.7H4.34C2.85 17.09 2 20.45 2 24s.85 6.91 2.34 9.88l7.35-5.7z"
      />
      <path
        fill="#EA4335"
        d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.12l7.35 5.7c1.73-5.2 6.58-9.07 12.31-9.07z"
      />
    </svg>
  );
}
