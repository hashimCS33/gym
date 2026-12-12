"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/schedule", label: "Schedule", active: (p: string) => p.startsWith("/schedule") || p.startsWith("/classes") },
  { href: "/bookings", label: "My bookings", active: (p: string) => p.startsWith("/bookings") },
  { href: "/bookings#membership", label: "Membership", active: () => false },
  { href: "/account", label: "Account", active: (p: string) => p.startsWith("/account") },
] as const;

function NavLinks({ pathname }: { pathname: string | null }) {
  return (
    <nav aria-label="Main" className="-mx-1 flex gap-1 overflow-x-auto">
      {LINKS.map((link) => {
        const current = pathname !== null && link.active(pathname);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={current ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors ${
              current ? "bg-surface-2 text-ink" : "text-muted hover:text-ink"
            }`}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Highlights the current section. Reads the URL, so render it inside <Suspense>. */
export function MainNav() {
  return <NavLinks pathname={usePathname()} />;
}

/** Same links without highlighting: the prerendered fallback for <MainNav>. */
export function MainNavFallback() {
  return <NavLinks pathname={null} />;
}
