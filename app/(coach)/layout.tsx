import Link from "next/link";
import { SignOutButton } from "@/components/account/sign-out-button";
import { ToastProvider } from "@/components/booking/toast";

export default function CoachLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 sm:px-6">
          <Link href="/coach" className="flex min-h-11 items-center gap-2 font-display text-lg font-bold tracking-tight">
            <span aria-hidden="true" className="size-3 rounded-[4px] bg-accent" />
            Gym <span className="text-sm font-medium text-muted">coach</span>
          </Link>
          <nav aria-label="Coach" className="ml-auto flex items-center gap-1">
            <Link href="/schedule" className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-muted hover:text-ink">
              Schedule
            </Link>
            <Link href="/account" className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-muted hover:text-ink">
              Account
            </Link>
            <SignOutButton />
          </nav>
        </div>
      </header>
      <ToastProvider>{children}</ToastProvider>
    </div>
  );
}
