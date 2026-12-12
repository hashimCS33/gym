import { render as rtlRender, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/booking/toast";
import { ok } from "@/lib/ops-result";
import { PlanEditor, type PlanRow } from "./plan-editor";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ToastProvider });

const actions = vi.hoisted(() => ({ createPlanAction: vi.fn(), updatePlanAction: vi.fn(), setPlanActiveAction: vi.fn() }));
vi.mock("@/app/(staff)/staff/actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }));

const PLAN: PlanRow = { id: "1b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f", code: "monthly", name: "Monthly", durationDays: 30, priceCents: 4900, currency: "USD", isActive: true };

beforeEach(() => Object.values(actions).forEach((a) => a.mockReset().mockResolvedValue(ok({ id: PLAN.id }))));

async function savePrice(typed: string) {
  const user = userEvent.setup();
  render(<PlanEditor plans={[PLAN]} />);
  await user.click(screen.getByRole("button", { name: "Edit" }));
  const price = screen.getByLabelText("Price (USD)");
  await user.clear(price);
  await user.type(price, typed);
  await user.click(screen.getByRole("button", { name: "Save plan" }));
  return (actions.updatePlanAction.mock.calls[0] as [string, { priceCents: number }])[1].priceCents;
}

describe("<PlanEditor> price entry", () => {
  it.each([
    ["29,90", 2990], // decimal comma
    ["29.90", 2990],
    ["0.29", 29], // 0.29 * 100 is 28.999… in floating point
    ["19.99", 1999],
    ["45", 4500],
  ])("%s is sent as %i cents", async (typed, cents) => {
    expect(await savePrice(typed)).toBe(cents);
  });
});
