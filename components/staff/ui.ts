// Shared class names for the staff area (same tokens and 44px targets as the member area).
export const btn =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors disabled:cursor-progress disabled:opacity-70";
export const btnPrimary = `${btn} bg-accent text-on-accent hover:bg-accent/90`;
export const btnQuiet = `${btn} border border-line-strong text-ink hover:border-off`;
export const btnGhost = `${btn} text-muted hover:text-ink`;
export const btnDanger = `${btn} border border-warn/50 bg-warn/10 text-warn hover:bg-warn/15`;
export const field =
  "min-h-11 w-full rounded-xl border border-line-strong bg-surface-2 px-3 text-sm text-ink placeholder:text-off-ink focus:border-accent focus:outline-none";
export const label = "text-sm font-medium text-ink";
