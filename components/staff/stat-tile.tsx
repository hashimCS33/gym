/** Stat tile: a sentence-case label, one figure, an optional plain-language note. Text tokens only. */
export function StatTile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col rounded-[var(--radius-card)] border border-line bg-surface p-5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-3 font-display text-4xl leading-none font-semibold tracking-tight text-ink tabular">{value}</dd>
      {note && <dd className="mt-2 text-xs text-muted">{note}</dd>}
    </div>
  );
}
