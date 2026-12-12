"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { isTransient, opsMessage, UNCONFIRMED_MESSAGE } from "@/lib/ops-messages";
import type { OpsResult } from "@/lib/ops-result";

/**
 * Runs one Server Action at a time and turns refusals into a message. For idempotent operations, `key(payload)`
 * returns the same idempotency key while the payload is unchanged and the last attempt was transient, so a retry
 * can never apply twice; a changed payload or a final answer starts a new intent. A request that throws keeps
 * the intent (so a retry replays rather than repeats) and refreshes the page, since its outcome is unknown.
 */
export function useOpsAction() {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const intent = useRef<{ payload: string; key: string } | null>(null);

  function key(payload: unknown): string {
    const serialized = JSON.stringify(payload);
    if (intent.current?.payload !== serialized) intent.current = { payload: serialized, key: crypto.randomUUID() };
    return intent.current.key;
  }

  function run<T>(call: () => Promise<OpsResult<T>>, onSuccess: (data: T) => void) {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    startTransition(async () => {
      let result: OpsResult<T>;
      try {
        result = await call();
      } catch (thrown) {
        console.error("action outcome unknown", thrown);
        router.refresh();
        setError(UNCONFIRMED_MESSAGE);
        return;
      } finally {
        inFlight.current = false;
      }
      if (result.ok || !isTransient(result)) intent.current = null;
      if (result.ok) return onSuccess(result.data);
      if (result.code === "UNAUTHENTICATED") return router.replace("/login");
      if (result.code === "PASSWORD_CHANGE_REQUIRED") return router.replace("/account/password");
      setError(opsMessage(result));
    });
  }

  return { run, key, isPending, error, clearError: () => setError(null) };
}
