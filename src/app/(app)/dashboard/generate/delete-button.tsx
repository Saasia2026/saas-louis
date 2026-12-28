"use client";

import { X, type LucideIcon } from "lucide-react";
import { useTransition } from "react";
import { deleteGeneration } from "./delete-generation";

const OVERLAY =
  "absolute top-2 right-2 z-10 size-7 bg-black/50 text-white/70 backdrop-blur-sm hover:bg-red-500/80 hover:text-white";

export function DeleteButton({
  id,
  confirm,
  className = OVERLAY,
  icon: Icon = X,
}: {
  id: string;
  confirm: string;
  className?: string;
  icon?: LucideIcon;
}) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={confirm}
      title={confirm}
      className={`flex items-center justify-center rounded-full transition disabled:opacity-50 ${className}`}
      onClick={() => {
        if (!window.confirm(confirm)) return;
        start(() => deleteGeneration(id));
      }}
    >
      <Icon className="size-4" />
    </button>
  );
}
