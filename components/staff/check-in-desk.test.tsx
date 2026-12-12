import { render as rtlRender, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/booking/toast";
import { ok, opsFail } from "@/lib/ops-result";
import { CheckInDesk } from "./check-in-desk";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ToastProvider });

const actions = vi.hoisted(() => ({ checkInAction: vi.fn(), checkInByQueryAction: vi.fn() }));
vi.mock("@/app/(staff)/staff/actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }));

const alice = { id: "9b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f", name: "Alice Member" };
const live = () => document.querySelector("[aria-live='assertive']") as HTMLElement;

async function scan(text: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Member name, email or phone"), `${text}{Enter}`);
  return user;
}

beforeEach(() => Object.values(actions).forEach((a) => a.mockReset()));

describe("<CheckInDesk>", () => {
  it("Enter checks in and announces a lime result; the field is cleared for the next member", async () => {
    actions.checkInByQueryAction.mockResolvedValue(
      ok({ kind: "result", outcome: { status: "checked_in", checkInId: "c", repeated: false, member: alice, membership: { plan: "Monthly", status: "active", endsAt: new Date("2031-01-04T00:00:00Z"), resumeOn: null } } }),
    );
    render(<CheckInDesk />);
    await scan("alice");
    expect(actions.checkInByQueryAction).toHaveBeenCalledWith({ query: "alice" });
    expect((await screen.findByText("Checked in")).closest("[aria-live='assertive']")).toBe(live());
    expect(live().textContent).toMatch(/Alice Member/);
    expect(live().textContent).toMatch(/Monthly until Sat, Jan 4/);
    expect((screen.getByLabelText("Member name, email or phone") as HTMLInputElement).value).toBe("");
  });

  it("a paused membership is an orange 'Not checked in' with the resume date", async () => {
    actions.checkInByQueryAction.mockResolvedValue(
      ok({ kind: "result", outcome: { status: "denied", reason: "paused", member: alice, membership: { plan: "Monthly", status: "paused", endsAt: new Date("2031-02-01T00:00:00Z"), resumeOn: new Date("2031-01-02T00:00:00Z") } } }),
    );
    render(<CheckInDesk />);
    await scan("alice");
    expect(await screen.findByText("Not checked in")).toBeTruthy();
    expect(live().textContent).toMatch(/Membership paused until Thu, Jan 2/);
    expect(screen.getByRole("link", { name: /Open Alice Member's profile/ })).toHaveProperty("href", expect.stringContaining(`/staff/members/${alice.id}`));
  });

  it("several matches: the desk picks one, which checks that member in", async () => {
    actions.checkInByQueryAction.mockResolvedValue(ok({ kind: "choose", candidates: [alice, { id: "1b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f", name: "Alan", email: "alan@x.test" }].map((c) => ({ email: "a@x.test", ...c })) }));
    actions.checkInAction.mockResolvedValue(
      ok({ status: "denied", reason: "no_membership", member: alice, membership: null }),
    );
    render(<CheckInDesk />);
    const user = await scan("al");
    await user.click(await screen.findByRole("button", { name: /Alice Member/ }));
    expect(actions.checkInAction).toHaveBeenCalledWith(alice.id);
    expect(await screen.findByText("Not checked in")).toBeTruthy();
    expect(live().textContent).toMatch(/No membership/);
  });

  it("no match and refusals are said plainly", async () => {
    actions.checkInByQueryAction.mockResolvedValueOnce(ok({ kind: "no_match" })).mockResolvedValueOnce(opsFail("RATE_LIMITED", { retryAfter: 30 }));
    render(<CheckInDesk />);
    await scan("zzz");
    expect(await screen.findByText(/No member matches “zzz”/)).toBeTruthy();
    await scan("bob");
    expect(await screen.findByText(/Too many changes/)).toBeTruthy();
  });
});
