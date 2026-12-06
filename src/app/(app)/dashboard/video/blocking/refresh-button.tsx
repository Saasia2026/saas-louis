"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";

// Relit la page : si l'IA vient d'être branchée, la maquette s'ouvre.
export function RefreshButton({ label }: { label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button type="button" className="btn btn-secondary px-4 py-2 text-sm" disabled={pending} onClick={() => start(() => router.refresh())}>
      {pending && <Loader2 className="size-4 animate-spin" />}
      {label}
    </button>
  );
}
