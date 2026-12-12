"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export type StaffNavItem = { href: string; label: string };

function isCurrent(pathname: string | null, href: string) {
  if (pathname === null) return false;
  return href === "/staff" ? pathname === "/staff" : pathname.startsWith(href);
}

/** Vertical rail on large screens, a scrolling tab row on small ones. Render inside <Suspense> (reads the URL). */
export function StaffNav({ items }: { items: StaffNavItem[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Staff" className="-mx-1 flex gap-1 overflow-x-auto lg:mx-0 lg:flex-col lg:overflow-visible">
      {items.map((item) => {
        const on = isCurrent(path, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={on ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium whitespace-nowrap transition-colors lg:rounded-xl ${
              on ? "bg-surface-2 text-ink lg:shadow-[inset_3px_0_0_var(--color-accent)]" : "text-muted hover:text-ink"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
