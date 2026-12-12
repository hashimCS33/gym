import Link from "next/link";
import { Suspense } from "react";
import { SignOutButton } from "@/components/account/sign-out-button";
import { ToastProvider } from "@/components/booking/toast";
import { StaffNav, type StaffNavItem } from "@/components/staff/staff-nav";
import { getSession } from "@/server/auth/session";

const STAFF_ITEMS: StaffNavItem[] = [
  { href: "/staff", label: "Overview" },
  { href: "/staff/check-in", label: "Check-in" },
  { href: "/staff/members", label: "Members" },
];
const ADMIN_ITEMS: StaffNavItem[] = [
  { href: "/staff/classes", label: "Classes" },
  { href: "/staff/plans", label: "Plans" },
  { href: "/staff/audit", label: "Audit log" },
];

// Navigation only: every staff page checks the role itself (requirePageRole), this just hides links.
async function NavForRole() {
  const user = await getSession();
  if (!user || (user.role !== "staff" && user.role !== "admin")) return null;
  const items = user.role === "admin" ? [...STAFF_ITEMS, ...ADMIN_ITEMS] : STAFF_ITEMS;
  return (
    <>
      <StaffNav items={items} />
      <div className="hidden lg:mt-auto lg:flex lg:flex-col lg:gap-3 lg:border-t lg:border-line lg:pt-4">
        <p className="px-4 text-xs text-muted">{user.role === "admin" ? "Admin" : "Front desk"}</p>
        <div className="flex flex-wrap gap-2 px-1">
          <Link href="/account" className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-muted hover:text-ink">
            Account
          </Link>
          <SignOutButton />
        </div>
      </div>
    </>
  );
}

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[232px_1fr]">
      <aside className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur lg:flex lg:h-dvh lg:flex-col lg:border-r lg:border-b-0 lg:bg-bg">
        <div className="flex flex-col gap-1 px-4 py-2 lg:h-full lg:gap-6 lg:px-3 lg:py-6">
          <div className="flex items-center justify-between lg:px-1">
            <Link href="/staff" className="flex min-h-11 items-center gap-2 font-display text-lg font-bold tracking-tight">
              <span aria-hidden="true" className="size-3 rounded-[4px] bg-accent" />
              Gym <span className="text-sm font-medium text-muted">desk</span>
            </Link>
            <Link href="/account" className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-muted hover:text-ink lg:hidden">
              Account
            </Link>
          </div>
          <Suspense fallback={<div className="h-11" />}>
            <NavForRole />
          </Suspense>
        </div>
      </aside>
      <ToastProvider>
        <div className="min-w-0">{children}</div>
      </ToastProvider>
    </div>
  );
}
