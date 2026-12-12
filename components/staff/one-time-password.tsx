"use client";

import { useState } from "react";
import { CheckIcon } from "@/components/icons";
import { btnQuiet } from "./ui";

const group = (password: string) => password.match(/.{1,4}/g)?.join(" ") ?? password;

/**
 * A temporary password, shown once. It lives only in this component's state: navigating away unmounts it, and
 * the server never returns it again (a replayed request gets a redacted result).
 */
export function OneTimePassword({ password, name }: { password: string; name: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(password);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="rounded-[var(--radius-card)] border border-accent/40 bg-surface p-5">
      <p className="text-sm text-muted">Temporary password for {name}</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <output aria-label="Temporary password" className="font-mono text-2xl font-semibold tracking-wider text-ink tabular sm:text-3xl">
          {group(password)}
        </output>
        <button type="button" onClick={copy} className={btnQuiet}>
          {copied && <CheckIcon className="text-accent" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="mt-3 text-sm text-ink">Expires in 72 hours. It won&apos;t be shown again.</p>
      <p className="mt-1 text-sm text-muted">Give it to them in person. They choose their own password at first sign-in.</p>
    </div>
  );
}
