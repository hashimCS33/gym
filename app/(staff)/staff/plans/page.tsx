import type { Metadata } from "next";
import { Suspense } from "react";
import { PlanEditor } from "@/components/staff/plan-editor";
import { requirePageRole } from "@/server/auth/page-guard";
import { listPlans } from "@/server/data/plans";

export const metadata: Metadata = { title: "Plans" };

async function Plans() {
  const user = await requirePageRole("admin");
  return <PlanEditor plans={await listPlans(user, { includeArchived: true })} />;
}

export default function PlansPage() {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-24 sm:px-6 lg:px-10 lg:pt-12">
      <h1 className="font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">Plans</h1>
      <p className="mt-2 max-w-prose text-muted">What the front desk can sell. Archiving a plan stops new sales; current memberships are not affected.</p>
      <div className="mt-8">
        <Suspense fallback={<div aria-hidden="true" className="h-64 rounded-[var(--radius-card)] bg-surface" />}>
          <Plans />
        </Suspense>
      </div>
    </main>
  );
}
