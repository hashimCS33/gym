import { render as rtlRender, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fail, ok } from "@/lib/booking-result";
import { CancelBooking } from "./cancel-booking";
import { ToastProvider } from "./toast";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ToastProvider });

const { cancelBookingAction, refresh } = vi.hoisted(() => ({ cancelBookingAction: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/(member)/actions", () => ({ cancelBookingAction, bookClassAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh, prefetch: vi.fn() }) }));

const BOOKING_ID = "9b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f";
const cancelled = {
  id: BOOKING_ID,
  userId: "u",
  classId: "c",
  status: "cancelled" as const,
  cancelledAt: "2030-01-01T00:00:00.000Z",
  createdAt: "2030-01-01T00:00:00.000Z",
};

beforeEach(() => {
  cancelBookingAction.mockReset();
  refresh.mockReset();
});

describe("<CancelBooking>", () => {
  it("a lost response never claims the booking wasn't cancelled: it refreshes, says so, and a retry reuses the key", async () => {
    const user = userEvent.setup();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    cancelBookingAction.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(ok(cancelled));
    render(<CancelBooking bookingId={BOOKING_ID} classTitle="HIIT" />);

    await user.click(screen.getByRole("button", { name: "Cancel booking for HIIT" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));

    expect(await screen.findByText(/couldn't confirm whether that went through/)).toBeTruthy();
    expect(screen.queryByText(/wasn't cancelled/)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(await screen.findByText("Cancelled")).toBeTruthy();
    const keys = cancelBookingAction.mock.calls.map(([input]) => (input as { idempotencyKey: string }).idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
    logged.mockRestore();
  });

  it("asks to confirm inline and only submits on 'Cancel booking'", async () => {
    const user = userEvent.setup();
    cancelBookingAction.mockResolvedValue(ok(cancelled));
    render(<CancelBooking bookingId={BOOKING_ID} classTitle="HIIT" />);

    await user.click(screen.getByRole("button", { name: "Cancel booking for HIIT" }));
    expect(screen.getByRole("group", { name: "Release your spot?" })).toBeTruthy();
    expect(cancelBookingAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByRole("group")).toBeNull();
    expect(cancelBookingAction).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel booking for HIIT" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(cancelBookingAction).toHaveBeenCalledTimes(1);
    expect(cancelBookingAction).toHaveBeenCalledWith({ bookingId: BOOKING_ID, idempotencyKey: expect.any(String) });
    expect(await screen.findByText("Cancelled")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/Booking cancelled/);
  });

  it("stays on the confirm step after a transient failure and retries with the same key", async () => {
    const user = userEvent.setup();
    cancelBookingAction.mockResolvedValueOnce(fail("BUSY", 1)).mockResolvedValueOnce(ok(cancelled));
    render(<CancelBooking bookingId={BOOKING_ID} classTitle="HIIT" />);

    await user.click(screen.getByRole("button", { name: "Cancel booking for HIIT" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    await user.click(await screen.findByRole("button", { name: "Cancel booking" }));

    expect(await screen.findByText("Cancelled")).toBeTruthy();
    const [[a], [b]] = cancelBookingAction.mock.calls as [[{ idempotencyKey: string }], [{ idempotencyKey: string }]];
    expect(a.idempotencyKey).toBe(b.idempotencyKey);
  });

  it("the confirmation toast survives the card leaving the list after revalidation (regression)", async () => {
    const user = userEvent.setup();
    cancelBookingAction.mockResolvedValue(ok(cancelled));
    const { rerender } = rtlRender(
      <ToastProvider>
        <CancelBooking bookingId={BOOKING_ID} classTitle="HIIT" />
      </ToastProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Cancel booking for HIIT" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    await screen.findByText(/Booking cancelled/);

    // The server re-render drops the booking from "Upcoming", unmounting this component.
    rerender(<ToastProvider>{null}</ToastProvider>);
    expect(screen.getByRole("status").textContent).toMatch(/Booking cancelled/);
  });

  it("CLASS_STARTED → back to idle with an explanation, no retry loop", async () => {
    const user = userEvent.setup();
    cancelBookingAction.mockResolvedValue(fail("CLASS_STARTED"));
    render(<CancelBooking bookingId={BOOKING_ID} classTitle="HIIT" />);

    await user.click(screen.getByRole("button", { name: "Cancel booking for HIIT" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));

    expect(await screen.findByText(/already started/)).toBeTruthy();
    expect(screen.queryByRole("group")).toBeNull();
    expect(cancelBookingAction).toHaveBeenCalledTimes(1);
  });

  it("ATTENDANCE_RECORDED → back to idle, explains attendance is recorded, does not invite a retry", async () => {
    const user = userEvent.setup();
    cancelBookingAction.mockResolvedValue(fail("ATTENDANCE_RECORDED"));
    render(<CancelBooking bookingId={BOOKING_ID} classTitle="HIIT" />);

    await user.click(screen.getByRole("button", { name: "Cancel booking for HIIT" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));

    expect(await screen.findByText(/attendance is already recorded/i)).toBeTruthy();
    expect(screen.getByRole("status").textContent).not.toMatch(/Try again/);
    expect(screen.queryByRole("group")).toBeNull();
  });
});
