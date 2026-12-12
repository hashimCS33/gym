"use client";

import Form from "next/form";
import { useEffect, useRef } from "react";
import { field } from "./ui";

const STATUSES = [
  { value: "all", label: "Everyone" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "no_membership", label: "No membership" },
  { value: "deactivated", label: "Deactivated" },
] as const;

/** GET form: the query lives in the URL (?q=&status=), so results are server-rendered and shareable. "/" focuses it. */
export function MemberSearch({ q, status }: { q: string; status: string }) {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      event.preventDefault();
      input.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <Form action="/staff/members" role="search" className="flex flex-col gap-2 sm:flex-row">
      <div className="relative flex-1">
        <label htmlFor="member-q" className="sr-only">
          Search by name, email or phone
        </label>
        <input
          ref={input}
          id="member-q"
          name="q"
          type="search"
          defaultValue={q}
          maxLength={100}
          autoComplete="off"
          placeholder="Search by name, email or phone"
          className={`${field} min-h-12 pr-10 text-base`}
        />
        <kbd aria-hidden="true" className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded border border-line-strong px-1.5 text-xs text-muted sm:block">
          /
        </kbd>
      </div>
      <label htmlFor="member-status" className="sr-only">
        Membership status
      </label>
      <select id="member-status" name="status" defaultValue={status} className={`${field} min-h-12 sm:w-44`}>
        {STATUSES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      <button type="submit" className="inline-flex min-h-12 items-center justify-center rounded-full bg-ink px-5 text-sm font-semibold text-bg">
        Search
      </button>
    </Form>
  );
}
