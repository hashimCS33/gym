import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronLeftIcon } from "@/components/icons";
import { CreateAccountForm } from "@/components/staff/create-account-form";
import { requirePageRole } from "@/server/auth/page-guard";

export const metadata: Metadata = { title: "New account" };

async function NewAccount() {
  const user = await requirePageRole("staff", "admin");
  return <CreateAccountForm canChooseRole={user.role === "admin"} />;
}

export default function NewAccountPage() {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-24 sm:px-6 lg:px-10 lg:pt-12">
      <Link href="/staff/members" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted hover:text-ink">
        <ChevronLeftIcon />
        Members
      </Link>
      <h1 className="mt-2 font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">New account</h1>
      <p className="mt-2 max-w-prose text-muted">They get a temporary password to sign in with and choose their own the first time.</p>
      <div className="mt-8">
        <Suspense fallback={<div aria-hidden="true" className="h-80 max-w-lg rounded-[var(--radius-card)] bg-surface" />}>
          <NewAccount />
        </Suspense>
      </div>
    </main>
  );
}
