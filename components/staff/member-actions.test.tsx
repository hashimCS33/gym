import { render as rtlRender, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/booking/toast";
import { ok, opsFail } from "@/lib/ops-result";
import { MemberActions, type MemberActionsProps } from "./member-actions";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ToastProvider });

const actions = vi.hoisted(() => ({
  sellMembershipAction: vi.fn(),
  renewMembershipAction: vi.fn(),
  pauseMembershipAction: vi.fn(),
  resumeMembershipAction: vi.fn(),
  cancelMembershipAction: vi.fn(),
  reissuePasswordAction: vi.fn(),
  deactivateMemberAction: vi.fn(),
  reactivateMemberAction: vi.fn(),
}));
vi.mock("@/app/(staff)/staff/actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }));

const MEMBER_ID = "9b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f";
const PLAN = { id: "1b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f", code: "monthly", name: "Monthly", durationDays: 30, priceCents: 4900, currency: "USD" };

function props(overrides: Partial<MemberActionsProps> = {}): MemberActionsProps {
  return {
    member: { id: MEMBER_ID, name: "Alice Member", role: "member", deactivated: false },
    current: { status: "active", planId: PLAN.id, plan: "Monthly", endsAt: new Date("2030-02-01T00:00:00Z"), started: true },
    upcomingBookings: 3,
    plans: [PLAN],
    today: "2030-01-10",
    canDeactivate: false,
    needsStepUp: false,
    ...overrides,
  };
}

beforeEach(() => Object.values(actions).forEach((a) => a.mockReset()));

describe("<MemberActions>", () => {
  it("states the consequence before cancelling; Keep sends nothing", async () => {
    const user = userEvent.setup();
    render(<MemberActions {...props()} />);
    await user.click(screen.getByRole("button", { name: "Cancel membership" }));
    const panel = screen.getByRole("group", { name: "Cancel membership" });
    expect(panel.textContent).toMatch(/Releases 3 upcoming bookings/);
    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("group", { name: "Cancel membership" })).toBeNull();
    expect(actions.cancelMembershipAction).not.toHaveBeenCalled();
  });

  it("pauses with the chosen resume date and announces the result", async () => {
    const user = userEvent.setup();
    actions.pauseMembershipAction.mockResolvedValue(ok({ membership: {}, releasedBookings: 3 }));
    render(<MemberActions {...props()} />);
    await user.click(screen.getByRole("button", { name: "Pause" }));
    const date = screen.getByLabelText("Resume on");
    await user.clear(date);
    await user.type(date, "2030-01-20");
    await user.click(screen.getByRole("button", { name: "Pause membership" }));
    expect(actions.pauseMembershipAction).toHaveBeenCalledWith(MEMBER_ID, { resumeOn: "2030-01-20" });
    expect((await screen.findByRole("status")).textContent).toMatch(/Membership paused\. 3 bookings released\./);
  });

  it("shows a clear message when the action is refused, and keeps the panel open", async () => {
    const user = userEvent.setup();
    actions.cancelMembershipAction.mockResolvedValue(opsFail("NO_CURRENT_MEMBERSHIP"));
    render(<MemberActions {...props()} />);
    await user.click(screen.getByRole("button", { name: "Cancel membership" }));
    await user.click(screen.getByRole("button", { name: "Cancel membership now" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/no current membership/i);
    expect(screen.getByRole("group", { name: "Cancel membership" })).toBeTruthy();
  });

  it("without a membership offers Sell, reusing one idempotency key across retries", async () => {
    const user = userEvent.setup();
    actions.sellMembershipAction.mockResolvedValueOnce(opsFail("BUSY", { retryAfter: 1 })).mockResolvedValueOnce(ok({ id: "m" }, 201));
    render(<MemberActions {...props({ current: null, upcomingBookings: 0 })} />);
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Sell membership" }));
    await user.click(screen.getByRole("button", { name: "Sell Monthly" }));
    await user.click(await screen.findByRole("button", { name: "Sell Monthly" }));
    const [[, a], [, b]] = actions.sellMembershipAction.mock.calls as [[string, { idempotencyKey: string; startsOn: string; planId: string }], [string, { idempotencyKey: string }]];
    expect(a).toMatchObject({ planId: PLAN.id, startsOn: "2030-01-10" });
    expect(a.idempotencyKey).toBe(b.idempotencyKey);
  });

  it("a paused membership offers Resume instead of Pause", () => {
    render(<MemberActions {...props({ current: { status: "paused", planId: PLAN.id, plan: "Monthly", endsAt: new Date("2030-03-01T00:00:00Z"), started: true } })} />);
    expect(screen.getByRole("button", { name: "Resume" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Pause" })).toBeNull();
  });

  it("reissuing shows the new temporary password once; non-members need the admin's password", async () => {
    const user = userEvent.setup();
    actions.reissuePasswordAction.mockResolvedValue(ok({ temporaryPassword: "ABCDEFGHJKMNPQRS", expiresAt: "2030-01-13T00:00:00Z" }));
    render(<MemberActions {...props({ member: { id: MEMBER_ID, name: "Cory Coach", role: "coach", deactivated: false }, current: null, needsStepUp: true })} />);
    await user.click(screen.getByRole("button", { name: "Reset password" }));
    await user.type(screen.getByLabelText("Your password"), "admin-password-1");
    await user.click(screen.getByRole("button", { name: "Issue temporary password" }));
    expect(actions.reissuePasswordAction).toHaveBeenCalledWith(MEMBER_ID, { currentPassword: "admin-password-1" });
    expect(await screen.findByText("ABCD EFGH JKMN PQRS")).toBeTruthy();
  });

  it("deactivation is only offered to admins", () => {
    const { unmount } = render(<MemberActions {...props()} />);
    expect(screen.queryByRole("button", { name: "Deactivate" })).toBeNull();
    unmount();
    render(<MemberActions {...props({ canDeactivate: true })} />);
    expect(screen.getByRole("button", { name: "Deactivate" })).toBeTruthy();
  });
});
