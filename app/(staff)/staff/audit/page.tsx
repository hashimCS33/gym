import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { btnQuiet } from "@/components/staff/ui";
import { describeAuditEvent } from "@/lib/audit-labels";
import { longDay, timeOfDay } from "@/lib/gym-time";
import { requirePageRole } from "@/server/auth/page-guard";
import { listAuditEvents } from "@/server/data/audit";

export const metadata: Metadata = { title: "Audit log" };

const AREAS = [
  { value: undefined, label: "Everything" },
  { value: "membership", label: "Memberships" },
  { value: "account", label: "Accounts" },
  { value: "member", label: "Member changes" },
  { value: "password", label: "Passwords" },
  { value: "plan", label: "Plans" },
  { value: "class", label: "Classes" },
  { value: "checkin", label: "Check-ins" },
  { value: "attendance", label: "Attendance" },
] as const;

const searchSchema = z.object({
  area: z.enum(["account", "member", "password", "membership", "plan", "class", "checkin", "attendance"]).optional().catch(undefined),
  cursor: z.uuid().optional().catch(undefined),
});

const href = (area?: string, cursor?: string) => {
  const sp = new URLSearchParams();
  if (area) sp.set("area", area);
  if (cursor) sp.set("cursor", cursor);
  const s = sp.toString();
  return s ? `/staff/audit?${s}` : "/staff/audit";
};

async function Events({ searchParams }: { searchParams: PageProps<"/staff/audit">["searchParams"] }) {
  const user = await requirePageRole("admin");
  const { area, cursor } = searchSchema.parse(await searchParams);
  const { items, nextCursor } = await listAuditEvents(user, { area, cursor });
  return (
    <>
      <nav aria-label="Filter by area" className="mt-6 -mx-1 flex gap-1 overflow-x-auto">
        {AREAS.map((a) => (
          <Link
            key={a.label}
            href={href(a.value)}
            aria-current={area === a.value ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium whitespace-nowrap ${
              area === a.value ? "bg-ink text-bg" : "text-muted hover:text-ink"
            }`}
          >
            {a.label}
          </Link>
        ))}
      </nav>
      {items.length === 0 ? (
        <p className="mt-6 rounded-[var(--radius-card)] border border-dashed border-line-strong p-8 text-center text-muted">Nothing recorded here yet.</p>
      ) : (
        <ol className="mt-6 flex flex-col divide-y divide-line rounded-[var(--radius-card)] border border-line">
          {items.map((e) => (
            <li key={e.id} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[10rem_1fr]">
              <span className="text-muted tabular">
                {longDay(e.createdAt)}, {timeOfDay(e.createdAt)}
              </span>
              <span className="text-ink">
                <span className="font-medium">{e.actorName ?? "System"}</span> {describeAuditEvent(e.action, e.metadata).replace(/^./, (c) => c.toLowerCase())}
                {e.targetName && e.targetType === "user" && (
                  <>
                    {" "}
                    for{" "}
                    <Link href={`/staff/members/${e.targetId}`} className="underline decoration-line-strong underline-offset-4 hover:decoration-accent">
                      {e.targetName}
                    </Link>
                  </>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      {nextCursor && (
        <div className="mt-4">
          <Link href={href(area, nextCursor)} className={btnQuiet}>
            Older events
          </Link>
        </div>
      )}
    </>
  );
}

export default function AuditPage({ searchParams }: PageProps<"/staff/audit">) {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-24 sm:px-6 lg:px-10 lg:pt-12">
      <h1 className="font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">Audit log</h1>
      <p className="mt-2 max-w-prose text-muted">Every account, membership and plan change, newest first. Passwords are never recorded.</p>
      <Suspense fallback={<div aria-hidden="true" className="mt-6 h-96 rounded-[var(--radius-card)] bg-surface" />}>
        <Events searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
