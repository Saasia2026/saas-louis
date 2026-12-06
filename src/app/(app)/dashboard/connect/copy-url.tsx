"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { useI18n } from "@/i18n/provider";

// Adresse du connecteur, à coller dans Claude ou ChatGPT.
export function CopyUrl({ url }: { url: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(url).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <div className="mt-2 flex items-center gap-2 rounded-2xl border border-line bg-white/[0.03] p-1.5 pl-4">
      <code className="min-w-0 flex-1 truncate font-mono text-sm">{url}</code>
      <button type="button" onClick={copy} className="btn btn-primary shrink-0 px-4 py-2 text-sm">
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        {copied ? t.connect.copied : t.connect.copy}
      </button>
    </div>
  );
}
