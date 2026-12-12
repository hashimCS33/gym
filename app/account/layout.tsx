import Link from "next/link";

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-dvh">
      <header className="border-b border-line">
        <div className="mx-auto flex max-w-3xl items-center px-4 py-2 sm:px-6">
          <Link href="/" className="flex min-h-11 items-center gap-2 font-display text-lg font-bold tracking-tight">
            <span aria-hidden="true" className="size-3 rounded-[4px] bg-accent" />
            Gym
          </Link>
        </div>
      </header>
      {children}
    </div>
  );
}
