"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { CheckIcon, CloseIcon } from "@/components/icons";

export type ToastTone = "success" | "neutral" | "warn";
type ToastMessage = { id: number; text: string; tone: ToastTone };

const ToastContext = createContext<((text: string, tone: ToastTone) => void) | null>(null);

/**
 * One polite live region (role="status") for the member area. It lives in the layout, so a toast survives
 * the server re-render that follows a mutation (e.g. a cancelled booking leaving the Upcoming list).
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const show = useCallback((text: string, tone: ToastTone) => setToast({ id: Date.now(), text, tone }), []);
  const dismiss = useCallback(() => setToast(null), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(dismiss, 4500);
    return () => clearTimeout(timer);
  }, [toast, dismiss]);

  const border = toast?.tone === "success" ? "border-accent/40" : toast?.tone === "warn" ? "border-warn/50" : "border-line-strong";

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 sm:bottom-8">
        {toast && (
          <div
            key={toast.id}
            className={`animate-toast-in pointer-events-auto flex max-w-md items-center gap-3 rounded-2xl border ${border} bg-surface-2 py-2 pr-1.5 pl-4 text-sm text-ink shadow-[0_12px_32px_-12px_rgb(0_0_0/0.8)]`}
          >
            {toast.tone === "success" && <CheckIcon className="shrink-0 text-accent" />}
            <span>{toast.text}</span>
            <button
              type="button"
              onClick={dismiss}
              aria-label="Dismiss notification"
              className="grid size-11 shrink-0 place-items-center rounded-full text-muted hover:text-ink"
            >
              <CloseIcon />
            </button>
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): (text: string, tone: ToastTone) => void {
  const show = useContext(ToastContext);
  return useMemo(() => {
    if (show) return show;
    return () => {
      throw new Error("useToast() must be used inside <ToastProvider>");
    };
  }, [show]);
}
