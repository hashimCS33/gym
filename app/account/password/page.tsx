import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PasswordForm } from "@/components/account/password-form";
import { SignOutButton } from "@/components/account/sign-out-button";
import { requirePageUser } from "@/server/auth/page-guard";

export const metadata: Metadata = { title: "Set your password" };

/** Where a temporary-password session lands. Nothing else in the app is reachable until the password is set. */
async function ForcedChange() {
  const user = await requirePageUser({ allowPendingPasswordChange: true });
  if (!user.mustChangePassword) redirect("/account");
  return (
    <>
      <p className="mt-4 max-w-prose text-muted">
        You signed in with a temporary password from the front desk. Choose your own password to continue. The temporary one stops
        working once you do.
      </p>
      <div className="mt-8">
        <PasswordForm temporary />
      </div>
      <div className="mt-10 border-t border-line pt-6">
        <p className="mb-3 text-sm text-muted">Not you, or want to do this later?</p>
        <SignOutButton />
      </div>
    </>
  );
}

export default function ForcedPasswordPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 pt-8 pb-24 sm:px-6 lg:pt-12">
      <h1 className="font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">Set your password</h1>
      <Suspense fallback={<div aria-hidden="true" className="mt-8 h-72 rounded-[var(--radius-card-lg)] bg-surface" />}>
        <ForcedChange />
      </Suspense>
    </main>
  );
}
