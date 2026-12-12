import { render as rtlRender, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/booking/toast";
import { ok, opsFail } from "@/lib/ops-result";
import { AttendanceToggle } from "./attendance-toggle";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ToastProvider });

const { markAttendanceAction } = vi.hoisted(() => ({ markAttendanceAction: vi.fn() }));
vi.mock("@/app/(coach)/coach/actions", () => ({ markAttendanceAction }));
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const BOOKING = "9b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f";
const pressed = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-pressed");

beforeEach(() => [markAttendanceAction, ...Object.values(router)].forEach((f) => f.mockReset()));

afterEach(() => vi.restoreAllMocks());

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

  it("a lost response drops the optimistic mark, says it could not be confirmed and refreshes the roster", async () => {
    const user = userEvent.setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    markAttendanceAction.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<AttendanceToggle bookingId={BOOKING} name="Alice" initial={null} window="open" />);
    await user.click(screen.getByRole("button", { name: "Attended" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/couldn't confirm/i));
    expect(screen.getByRole("status").textContent).not.toMatch(/nothing was changed/i);
    expect(router.refresh).toHaveBeenCalled();
    // Until the refreshed roster arrives, the toggle shows the last state the server confirmed.
    expect(pressed("Attended")).toBe("false");
    expect(pressed("No-show")).toBe("false");
  });

  it("outside the window both are disabled and the reason is shown", () => {
    render(<AttendanceToggle bookingId={BOOKING} name="Alice" initial={null} window="not_yet" />);
    expect(screen.getByRole("button", { name: "Attended" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "No-show" })).toHaveProperty("disabled", true);
    expect(screen.getByText(/Opens 15 minutes before the class/)).toBeTruthy();
  });
});
