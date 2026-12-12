"use client";

import { useState } from "react";
import { createPlanAction, setPlanActiveAction, updatePlanAction } from "@/app/(staff)/staff/actions";
import { useToast } from "@/components/booking/toast";
import { Spinner } from "@/components/icons";
import { money, plural } from "@/lib/ops-messages";
import { btnGhost, btnPrimary, btnQuiet, field, label } from "./ui";
import { useOpsAction } from "./use-ops-action";

export type PlanRow = { id: string; code: string; name: string; durationDays: number; priceCents: number; currency: string; isActive: boolean };

function readPlanFields(form: FormData) {
  const price = Number(String(form.get("price") ?? "").replace(",", "."));
  return {
    name: String(form.get("name") ?? "").trim(),
    durationDays: Number(form.get("durationDays")),
    priceCents: Number.isFinite(price) ? Math.round(price * 100) : Number.NaN,
  };
}

function PlanFields({ plan, idPrefix }: { plan?: PlanRow; idPrefix: string }) {
  return (
    <div className="grid gap-4 sm:grid-cols-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${idPrefix}-name`} className={label}>
          Name
        </label>
        <input id={`${idPrefix}-name`} name="name" defaultValue={plan?.name} required maxLength={60} className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${idPrefix}-days`} className={label}>
          Length in days
        </label>
        <input id={`${idPrefix}-days`} name="durationDays" type="number" min={1} max={730} defaultValue={plan?.durationDays ?? 30} required className={field} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${idPrefix}-price`} className={label}>
          Price ({plan?.currency ?? "USD"})
        </label>
        <input
          id={`${idPrefix}-price`}
          name="price"
          inputMode="decimal"
          pattern="[0-9]+([.,][0-9]{1,2})?"
          defaultValue={plan ? (plan.priceCents / 100).toFixed(2) : ""}
          required
          className={field}
        />
      </div>
    </div>
  );
}

function PlanItem({ plan }: { plan: PlanRow }) {
  const [editing, setEditing] = useState(false);
  const { run, isPending, error } = useOpsAction();
  const say = useToast();

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input = readPlanFields(new FormData(event.currentTarget));
    run(() => updatePlanAction(plan.id, input), () => {
      setEditing(false);
      say(`${input.name} saved. Memberships already sold keep their price.`, "success");
    });
  }

  function toggle() {
    run(() => setPlanActiveAction(plan.id, { active: !plan.isActive }), () =>
      say(plan.isActive ? `${plan.name} archived. It can't be sold until restored.` : `${plan.name} is on sale again.`, "success"),
    );
  }

  return (
    <li className="rounded-[var(--radius-card)] border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-ink">
            {plan.name}
            {!plan.isActive && <span className="ml-2 rounded-full bg-surface-2 px-2 py-0.5 text-xs font-normal text-muted">Archived</span>}
          </p>
          <p className="text-sm text-muted tabular">
            {plan.code}, {plural(plan.durationDays, "day")}, {money(plan.priceCents, plan.currency)}
          </p>
        </div>
        {!editing && (
          <div className="flex gap-2">
            <button type="button" onClick={() => setEditing(true)} className={btnQuiet}>
              Edit
            </button>
            <button type="button" onClick={toggle} disabled={isPending} className={btnGhost}>
              {isPending && <Spinner />}
              {plan.isActive ? "Archive" : "Restore"}
            </button>
          </div>
        )}
      </div>
      {editing && (
        <form onSubmit={save} aria-label={`Edit ${plan.name}`} className="mt-4 flex flex-col gap-4">
          <PlanFields plan={plan} idPrefix={`plan-${plan.id}`} />
          <p className="text-xs text-muted">The code stays {plan.code}. Memberships already sold keep their price and length.</p>
          <div className="flex gap-2">
            <button type="submit" disabled={isPending} className={btnPrimary}>
              {isPending && <Spinner />}
              Save plan
            </button>
            <button type="button" onClick={() => setEditing(false)} disabled={isPending} className={btnGhost}>
              Keep as is
            </button>
          </div>
        </form>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-warn">
          {error}
        </p>
      )}
    </li>
  );
}

export function PlanEditor({ plans }: { plans: PlanRow[] }) {
  const [adding, setAdding] = useState(false);
  const { run, isPending, error } = useOpsAction();
  const say = useToast();

  function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = { code: String(form.get("code") ?? "").trim(), ...readPlanFields(form) };
    run(() => createPlanAction(input), () => {
      setAdding(false);
      say(`${input.name} added and on sale.`, "success");
    });
  }

  return (
    <div className="flex flex-col gap-6">
      {adding ? (
        <form onSubmit={create} aria-label="New plan" className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-accent/40 bg-surface p-5">
          <h2 className="font-display text-lg font-semibold">New plan</h2>
          <div className="flex max-w-xs flex-col gap-1.5">
            <label htmlFor="new-plan-code" className={label}>
              Code
            </label>
            <input id="new-plan-code" name="code" required pattern="[a-z0-9\-]{2,32}" placeholder="monthly" aria-describedby="new-plan-code-hint" className={field} />
            <p id="new-plan-code-hint" className="text-xs text-muted">
              Lowercase letters, digits and dashes. Can&apos;t be changed later.
            </p>
          </div>
          <PlanFields idPrefix="new-plan" />
          {error && (
            <p role="alert" className="text-sm text-warn">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button type="submit" disabled={isPending} className={btnPrimary}>
              {isPending && <Spinner />}
              Add plan
            </button>
            <button type="button" onClick={() => setAdding(false)} disabled={isPending} className={btnGhost}>
              Keep as is
            </button>
          </div>
        </form>
      ) : (
        <div>
          <button type="button" onClick={() => setAdding(true)} className={btnPrimary}>
            New plan
          </button>
        </div>
      )}
      {plans.length === 0 ? (
        <p className="rounded-[var(--radius-card)] border border-dashed border-line-strong p-8 text-center text-muted">
          No plans yet. Add one so the front desk can sell memberships.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {plans.map((p) => (
            <PlanItem key={p.id} plan={p} />
          ))}
        </ul>
      )}
    </div>
  );
}
