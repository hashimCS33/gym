import { render as rtlRender, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/booking/toast";
import { ok } from "@/lib/ops-result";
import { ClassActions, NewClassForm } from "./class-editor";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ToastProvider });

const actions = vi.hoisted(() => ({ createClassAction: vi.fn(), updateClassAction: vi.fn(), cancelClassAction: vi.fn() }));
vi.mock("@/app/(staff)/staff/actions", () => actions);
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }));

const COACH = { id: "9b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f", name: "Cory Coach" };
const CLASS = {
  id: "1b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f",
  title: "Spin",
  type: "cycle" as const,
  room: "Studio B",
  coachId: COACH.id,
  startsAt: new Date("2031-01-06T18:00:00Z"),
  endsAt: new Date("2031-01-06T18:45:00Z"),
  capacity: 12,
  bookedCount: 3,
};

beforeEach(() => Object.values(actions).forEach((a) => a.mockReset()));

describe("<ClassActions>", () => {
  it("cancelling needs a reason and states how many bookings it cancels; Keep sends nothing", async () => {
    const user = userEvent.setup();
    render(<ClassActions c={CLASS} coaches={[COACH]} />);
    await user.click(screen.getByRole("button", { name: "Cancel class" }));
    const panel = screen.getByRole("group", { name: "Cancel Spin" });
    expect(panel.textContent).toMatch(/Cancels 3 bookings/);
    expect(screen.getByRole("button", { name: "Cancel class now" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(actions.cancelClassAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: "Cancel Spin" })).toBeNull();
  });

  it("sends the reason once one is given", async () => {
    const user = userEvent.setup();
    actions.cancelClassAction.mockResolvedValue(ok({ changed: true, releasedBookings: 3 }));
    render(<ClassActions c={CLASS} coaches={[COACH]} />);
    await user.click(screen.getByRole("button", { name: "Cancel class" }));
    await user.type(screen.getByLabelText(/Reason/), "Instructor ill");
    await user.click(screen.getByRole("button", { name: "Cancel class now" }));
    expect(actions.cancelClassAction).toHaveBeenCalledWith(CLASS.id, { reason: "Instructor ill" });
    expect((await screen.findByRole("status")).textContent).toMatch(/Spin cancelled\. 3 bookings released\./);
  });
});

describe("<NewClassForm>", () => {
  it("a weekly series sends the first occurrence in gym time plus the number of weeks", async () => {
    const user = userEvent.setup();
    actions.createClassAction.mockResolvedValue(ok({ classIds: ["a", "b", "c", "d"] }, 201));
    render(<NewClassForm coaches={[COACH]} today="2031-01-01" />);
    await user.type(screen.getByLabelText("Title"), "Morning yoga");
    await user.selectOptions(screen.getByLabelText("Type"), "yoga");
    await user.clear(screen.getByLabelText("Date"));
    await user.type(screen.getByLabelText("Date"), "2031-01-06");
    await user.clear(screen.getByLabelText("Starts at"));
    await user.type(screen.getByLabelText("Starts at"), "07:30");
    await user.clear(screen.getByLabelText("Length in minutes"));
    await user.type(screen.getByLabelText("Length in minutes"), "60");
    await user.clear(screen.getByLabelText("Capacity"));
    await user.type(screen.getByLabelText("Capacity"), "14");
    await user.click(screen.getByLabelText("Repeat weekly"));
    await user.clear(screen.getByLabelText("Number of weeks"));
    await user.type(screen.getByLabelText("Number of weeks"), "4");
    await user.click(screen.getByRole("button", { name: "Add classes" }));
    expect(actions.createClassAction).toHaveBeenCalledWith({
      title: "Morning yoga",
      type: "yoga",
      coachId: COACH.id,
      startsAt: "2031-01-06T07:30:00.000Z",
      endsAt: "2031-01-06T08:30:00.000Z",
      capacity: 14,
      weeks: 4,
    });
    expect((await screen.findByRole("status")).textContent).toMatch(/4 classes added/);
  });
});
