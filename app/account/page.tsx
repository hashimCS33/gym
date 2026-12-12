import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { PasswordForm } from "@/components/account/password-form";
import { SignOutButton } from "@/components/account/sign-out-button";
import { homePathFor } from "@/lib/home";
import { requirePageUser } from "@/server/auth/page-guard";
import { getMyProfile } from "@/server/data/users";

export const metadata: Metadata = { title: "Account" };

const ROLE_LABEL = { member: "Member", coach: "Coach", staff: "Front desk", admin: "Admin" } as const;

async function Account() {
  const user = await requirePageUser();
  const me = await getMyProfile(user);
  return (
    <>
      <section aria-labelledby="profile-heading" className="mt-8 rounded-[var(--radius-card-lg)] border border-line bg-surface p-6 sm:p-8">
        <h2 id="profile-heading" className="font-display text-2xl font-semibold tracking-tight">
          {me.name}
        </h2>
        <dl className="mt-4 grid gap-x-8 gap-y-3 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-muted">Email</dt>
          <dd className="break-all text-ink">{me.email}</dd>
          <dt className="text-muted">Phone</dt>
          <dd className="text-ink">{me.phone ?? "Not set"}</dd>
          <dt className="text-muted">Role</dt>
          <dd className="text-ink">{ROLE_LABEL[me.role]}</dd>
        </dl>
        <p className="mt-4 text-sm text-muted">To change your name, email or phone, ask at the front desk.</p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Link href={homePathFor(user)} className="inline-flex min-h-11 items-center rounded-full bg-surface-2 px-4 text-sm font-semibold text-ink">
            Back to the app
          </Link>
          <SignOutButton />
        </div>
      </section>
      <section aria-labelledby="password-heading" className="mt-10">
        <h2 id="password-heading" className="font-display text-2xl font-semibold tracking-tight">
          Change password
        </h2>
        <div className="mt-5">
          <PasswordForm temporary={false} />
        </div>
      </section>
    </>
  );
}

export default function AccountPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 pt-8 pb-24 sm:px-6 lg:pt-12">
      <h1 className="font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">Account</h1>
      <Suspense fallback={<div aria-hidden="true" className="mt-8 h-56 rounded-[var(--radius-card-lg)] bg-surface" />}>
        <Account />
      </Suspense>
    </main>
  );
}
