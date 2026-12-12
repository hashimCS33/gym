import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { MemberSearch } from "@/components/staff/member-search";
import { ROLE_LABEL, StatusPill } from "@/components/staff/status-pill";
import { btnPrimary, btnQuiet } from "@/components/staff/ui";
import { requirePageRole } from "@/server/auth/page-guard";
import { listMembers, type MemberListItem } from "@/server/data/members";

export const metadata: Metadata = { title: "Members" };

// Lenient: the URL is user-editable; anything malformed falls back to the default. The data layer re-validates.
const searchSchema = z.object({
  q: z.string().max(100).catch(""),
  status: z.enum(["all", "active", "paused", "no_membership", "deactivated"]).catch("all"),
  cursor: z.uuid().optional().catch(undefined),
});

function TempPasswordNote({ state }: { state: MemberListItem["temporaryPassword"] }) {
  if (state === "none") return null;
  return <span className={`text-xs ${state === "expired" ? "text-warn" : "text-muted"}`}>{state === "expired" ? "Temporary password expired" : "Hasn't set a password yet"}</span>;
}

function hrefWith(params: { q: string; status: string; cursor?: string }) {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.status !== "all") sp.set("status", params.status);
  if (params.cursor) sp.set("cursor", params.cursor);
  const s = sp.toString();
  return s ? `/staff/members?${s}` : "/staff/members";
}

async function Results({ searchParams }: { searchParams: PageProps<"/staff/members">["searchParams"] }) {
  const user = await requirePageRole("staff", "admin");
  const params = searchSchema.parse(await searchParams);
  const { items, nextCursor } = await listMembers(user, params);

  return (
    <>
      <div className="mt-6">
        <MemberSearch q={params.q} status={params.status} />
      </div>
      {items.length === 0 ? (
        <div className="mt-6 rounded-[var(--radius-card)] border border-dashed border-line-strong p-8 text-center">
          <p className="font-display text-lg font-semibold">{params.q ? `Nobody matches “${params.q}”` : "No accounts here yet"}</p>
          <p className="mt-1 text-sm text-muted">Search matches the start of a name, email or phone number.</p>
          <Link href="/staff/members/new" className={`${btnPrimary} mt-4`}>
            New account
          </Link>
        </div>
      ) : (
        <>
          {/* Cards below 640px, a table above. */}
          <ul className="mt-6 flex flex-col gap-2 sm:hidden">
            {items.map((m) => (
              <li key={m.id}>
                <Link href={`/staff/members/${m.id}`} className="flex flex-col gap-2 rounded-[var(--radius-card)] border border-line bg-surface p-4">
                  <span className="font-medium text-ink">
                    {m.name}
                    {m.role !== "member" && <span className="ml-2 text-xs font-normal text-muted">{ROLE_LABEL[m.role]}</span>}
                  </span>
                  <span className="text-sm break-all text-muted">{m.email}</span>
                  <span className="flex flex-wrap items-center gap-2">
                    <StatusPill membership={m.membership} deactivated={!!m.deactivatedAt} />
                    <TempPasswordNote state={m.temporaryPassword} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-6 hidden overflow-hidden rounded-[var(--radius-card)] border border-line sm:block">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Name</th>
                  <th scope="col" className="px-4 py-3 font-medium">Phone</th>
                  <th scope="col" className="px-4 py-3 font-medium">Membership</th>
                </tr>
              </thead>
              <tbody>
                {items.map((m) => (
                  <tr key={m.id} className="border-t border-line hover:bg-surface/60">
                    <td className="px-4 py-3">
                      <Link href={`/staff/members/${m.id}`} className="font-medium text-ink hover:underline hover:decoration-accent hover:underline-offset-4">
                        {m.name}
                      </Link>
                      {m.role !== "member" && <span className="ml-2 text-xs text-muted">{ROLE_LABEL[m.role]}</span>}
                      <span className="block text-muted">{m.email}</span>
                    </td>
                    <td className="px-4 py-3 text-muted tabular">{m.phone ?? "—"}</td>
                    <td className="px-4 py-3">
                      <span className="flex flex-col items-start gap-1">
                        <StatusPill membership={m.membership} deactivated={!!m.deactivatedAt} />
                        <TempPasswordNote state={m.temporaryPassword} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {nextCursor && (
            <div className="mt-4">
              <Link href={hrefWith({ ...params, cursor: nextCursor })} className={btnQuiet}>
                Next 50
              </Link>
            </div>
          )}
        </>
      )}
    </>
  );
}

export default function MembersPage({ searchParams }: PageProps<"/staff/members">) {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-8 pb-24 sm:px-6 lg:px-10 lg:pt-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-display text-4xl leading-[1.05] font-bold tracking-tight sm:text-5xl">Members</h1>
        <Link href="/staff/members/new" className={btnPrimary}>
          New account
        </Link>
      </div>
      <Suspense
        fallback={
          <div aria-hidden="true" className="mt-6 flex flex-col gap-2">
            <div className="h-12 rounded-xl bg-surface" />
            <div className="h-64 rounded-[var(--radius-card)] bg-surface" />
          </div>
        }
      >
        <Results searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
