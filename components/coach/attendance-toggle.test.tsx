import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/booking/toast";
import { ok, opsFail } from "@/lib/ops-result";
import { AttendanceToggle } from "./attendance-toggle";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ToastProvider });

const { markAttendanceAction } = vi.hoisted(() => ({ markAttendanceAction: vi.fn() }));
vi.mock("@/app/(coach)/coach/actions", () => ({ markAttendanceAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }));

const BOOKING = "9b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f";
const pressed = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed");

beforeEach(() => markAttendanceAction.mockReset());

describe("<AttendanceToggle>", () => {
  it("marks attended right away and keeps it once the server agrees", async () => {
    const user = userEvent.setup();
    markAttendanceAction.mockResolvedValue(ok({ bookingId: BOOKING, attendance: "attended", changed: true }));
    render(<AttendanceToggle bookingId={BOOKING} name="Alice" initial={null} window="open" />);
    await user.click(screen.getByRole("button", { name: "Attended" }));
    expect(markAttendanceAction).toHaveBeenCalledWith(BOOKING, { attendance: "attended" });
    await waitFor(() => expect(pressed("Attended")).toBe("true"));
    expect(pressed("No-show")).toBe("false");
  });

  it("rolls back and explains when the server refuses", async () => {
    const user = userEvent.setup();
    markAttendanceAction.mockResolvedValue(opsFail("ATTENDANCE_WINDOW_CLOSED"));
    render(<AttendanceToggle bookingId={BOOKING} name="Alice" initial="no_show" window="open" />);
    await user.click(screen.getByRole("button", { name: "Attended" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Alice wasn't marked/));
    expect(pressed("Attended")).toBe("false");
    expect(pressed("No-show")).toBe("true");
  });

  it("outside the window both are disabled and the reason is shown", () => {
    render(<AttendanceToggle bookingId={BOOKING} name="Alice" initial={null} window="not_yet" />);
    expect(screen.getByRole("button", { name: "Attended" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "No-show" })).toHaveProperty("disabled", true);
    expect(screen.getByText(/Opens 15 minutes before the class/)).toBeTruthy();
  });
});
