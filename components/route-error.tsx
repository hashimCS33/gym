"use client";

import { useEffect } from "react";

/**
 * Fallback for a route segment that failed to render (database or Redis down, a bug). Shared by the `error.tsx`
 * files. Never shows the error message (in production Server Component errors carry only a digest anyway); the
 * digest is shown so staff can quote it and operators can match the server log.
 */
export default function RouteError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;

  useEffect(() => {
    console.error("route render failed", digest ?? error);
  }, [error, digest]);

  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-start gap-3 px-4 py-12">
      <h2 className="text-lg font-semibold text-ink">This page couldn&apos;t load</h2>
      <p className="text-sm text-muted">Something went wrong on our side. Try again in a moment.</p>
      {digest && <p className="text-xs text-muted">Reference: {digest}</p>}
      <button
        type="button"
        onClick={() => retry()}
        className="inline-flex min-h-11 items-center justify-center rounded-full border border-line-strong px-4 text-sm font-semibold text-ink hover:border-off"
      >
        Try again
      </button>
    </div>
  );
}
