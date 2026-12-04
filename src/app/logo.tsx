import Link from "next/link";
import { LogoMark } from "@/app/site-header";

// Logo du site : le carré citron et le nom en Space Grotesk, comme dans
// l'en-tête.
export function Logo({
  href = "/",
  className = "",
}: {
  href?: string;
  className?: string;
  compact?: boolean;
}) {
  return (
    <Link
      href={href}
      aria-label="Owarde"
      className={`inline-flex items-center gap-2.5 font-headline text-lg text-white normal-case ${className}`}
    >
      <LogoMark />
      Owarde
    </Link>
  );
}
