import Link from "next/link";
import { Suspense } from "react";
import { ToastProvider } from "@/components/booking/toast";
import { MainNav, MainNavFallback } from "@/components/main-nav";
import { MembershipPill } from "@/components/membership";
import { getSession } from "@/server/auth/session";
import { getMyMembership } from "@/server/data/memberships";

async function HeaderStatus() {
  const user = await getSession();
  if (!user) {
    return (
      <Link href="/login" className="inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium text-ink">
        Sign in
      </Link>
    );
  }
  if (user.role !== "member") {
    return (
      <span className="inline-flex min-h-8 items-center rounded-full border border-line-strong px-3 text-xs font-medium text-muted">
        {user.role === "coach" ? "Coach" : user.role === "staff" ? "Front desk" : "Admin"}
      </span>
    );
  }
  return <MembershipPill membership={await getMyMembership(user)} now={new Date()} />;
}

export default function MemberLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-1 px-4 py-2 sm:flex-nowrap sm:px-6">
          <Link href="/schedule" className="flex min-h-11 items-center gap-2 font-display text-lg font-bold tracking-tight">
            <span aria-hidden="true" className="size-3 rounded-[4px] bg-accent" />
            Gym
          </Link>
          <div className="order-last w-full sm:order-none sm:w-auto">
            <Suspense fallback={<MainNavFallback />}>
              <MainNav />
            </Suspense>
          </div>
          <div className="ml-auto">
            <Suspense fallback={<span className="block h-8 w-32 rounded-full bg-surface-2" />}>
              <HeaderStatus />
            </Suspense>
          </div>
        </div>
      </header>
      <ToastProvider>{children}</ToastProvider>
    </div>
  );
}
