import type { Metadata } from "next";
import { Suspense } from "react";
import { CheckInDesk } from "@/components/staff/check-in-desk";
import { requirePageRole } from "@/server/auth/page-guard";

export const metadata: Metadata = { title: "Check-in" };

async function Desk() {
  await requirePageRole("staff", "admin");
  return <CheckInDesk />;
}

export default function CheckInPage() {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-24 sm:px-6 lg:px-10 lg:pt-12">
      <h1 className="font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">Check-in</h1>
      <p className="mt-2 text-muted">Type the start of a name, email or phone and press Enter.</p>
      <div className="mt-8 max-w-3xl">
        <Suspense fallback={<div aria-hidden="true" className="h-14 rounded-xl bg-surface" />}>
          <Desk />
        </Suspense>
      </div>
    </main>
  );
}
