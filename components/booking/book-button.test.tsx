import { act, render as rtlRender, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fail, ok, type BookingCode, type BookingResult } from "@/lib/booking-result";
import { BookButton } from "./book-button";
import { ToastProvider } from "./toast";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ToastProvider });

const { bookClassAction, replace, refresh } = vi.hoisted(() => ({ bookClassAction: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/(member)/actions", () => ({ bookClassAction, cancelBookingAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn(), refresh, prefetch: vi.fn() }) }));

const CLASS_ID = "3f1c2a1e-7b6d-4c1a-9f0e-2a5b8c7d6e4f";
const booking = {
  id: "9b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f",
  userId: "u",
  classId: CLASS_ID,
  status: "booked" as const,
  cancelledAt: null,
  createdAt: "2030-01-01T00:00:00.000Z",
};
const sentKeys = () => bookClassAction.mock.calls.map(([input]) => (input as { idempotencyKey: string }).idempotencyKey);

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  bookClassAction.mockReset();
  replace.mockReset();
  refresh.mockReset();
});

describe("<BookButton> lost response", () => {
  it("never claims no seat was held: it refreshes the page, says the outcome is unknown and keeps the key", async () => {
    const user = userEvent.setup();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    bookClassAction.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(ok(booking, 201));
    render(<BookButton classId={CLASS_ID} initialState="available" />);

    await user.click(screen.getByRole("button", { name: "Book" }));

    expect(await screen.findByText(/couldn't confirm whether that went through/)).toBeTruthy();
    expect(screen.queryByText(/wasn't held/)).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("link", { name: "Booked" });
    expect(new Set(sentKeys()).size).toBe(1);
    logged.mockRestore();
  });

  it("when the refreshed page shows the seat was held, the button shows Booked, not Try again", async () => {
    const user = userEvent.setup();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    bookClassAction.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { rerender } = render(<BookButton classId={CLASS_ID} initialState="available" />);

    await user.click(screen.getByRole("button", { name: "Book" }));
    await screen.findByRole("button", { name: "Try again" });
    rerender(<BookButton classId={CLASS_ID} initialState="booked" />);

    expect(screen.getByRole("link", { name: "Booked" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    logged.mockRestore();
  });
});

describe("<BookButton> idempotency key", () => {
  it("a rapid double click sends one request; the pending state says Holding seat…", async () => {
    const user = userEvent.setup();
    const pending = deferred<BookingResult>();
    bookClassAction.mockReturnValue(pending.promise);
    render(<BookButton classId={CLASS_ID} initialState="available" />);

    await user.dblClick(screen.getByRole("button", { name: "Book" }));

    const holding = screen.getByRole("button", { name: /Holding seat/ });
    expect(holding).toHaveProperty("disabled", true);
    expect(holding.getAttribute("aria-busy")).toBe("true");
    expect(bookClassAction).toHaveBeenCalledTimes(1);
    expect(bookClassAction).toHaveBeenCalledWith({ classId: CLASS_ID, idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/) });

    await act(async () => pending.resolve(ok(booking, 201)));
    expect(screen.getByRole("link", { name: "Booked" })).toBeTruthy();
  });

  it("reuses the same key after BUSY and after a network failure, until a terminal result", async () => {
    const user = userEvent.setup();
    bookClassAction
      .mockResolvedValueOnce(fail("BUSY", 0))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(ok(booking, 201));
    render(<BookButton classId={CLASS_ID} initialState="available" />);

    await user.click(screen.getByRole("button", { name: "Book" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    await screen.findByRole("link", { name: "Booked" });
    const keys = sentKeys();
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
  });

  it("uses a new key for a new intent after a terminal result", async () => {
    const user = userEvent.setup();
    bookClassAction.mockResolvedValueOnce(fail("INVALID_REQUEST")).mockResolvedValueOnce(ok(booking, 201));
    render(<BookButton classId={CLASS_ID} initialState="available" />);

    await user.click(screen.getByRole("button", { name: "Book" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByRole("link", { name: "Booked" });
    const [first, second] = sentKeys();
    expect(first).not.toBe(second);
  });

  it("different classes never share a key", async () => {
    const user = userEvent.setup();
    bookClassAction.mockResolvedValue(fail("BUSY", 0));
    render(
      <>
        <BookButton classId={CLASS_ID} initialState="available" />
        <BookButton classId="00000000-0000-4000-8000-000000000000" initialState="available" />
      </>,
    );
    const [a, b] = screen.getAllByRole("button", { name: "Book" });
    await user.click(a);
    await user.click(b);
    await waitFor(() => expect(bookClassAction).toHaveBeenCalledTimes(2));
    expect(new Set(sentKeys()).size).toBe(2);
  });
});

describe("<BookButton> maps every result to one state", () => {
  async function clickWith(result: BookingResult) {
    const user = userEvent.setup();
    bookClassAction.mockResolvedValueOnce(result);
    render(<BookButton classId={CLASS_ID} initialState="available" />);
    await user.click(screen.getByRole("button", { name: "Book" }));
  }

  it("ok → Booked with a 'You're in' toast", async () => {
    await clickWith(ok(booking, 201));
    expect(await screen.findByRole("link", { name: "Booked" })).toHaveProperty("href", expect.stringContaining("/bookings"));
    expect(screen.getByRole("status").textContent).toMatch(/You're in/);
  });

  it("ALREADY_BOOKED → Booked, not an error", async () => {
    await clickWith(fail("ALREADY_BOOKED"));
    expect(await screen.findByRole("link", { name: "Booked" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("CLASS_FULL → disabled Class full with the 'no booking was made' toast", async () => {
    await clickWith(fail("CLASS_FULL"));
    expect(await screen.findByRole("button", { name: "Class full" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toContain("Someone took the last spot. No booking was made.");
  });

  it("CLASS_STARTED → disabled Class started", async () => {
    await clickWith(fail("CLASS_STARTED"));
    expect(await screen.findByRole("button", { name: "Class started" })).toHaveProperty("disabled", true);
  });

  it("FORBIDDEN → Get a membership link", async () => {
    await clickWith(fail("FORBIDDEN"));
    const link = await screen.findByRole("link", { name: "Get a membership" });
    expect(link.getAttribute("href")).toBe("/bookings#membership");
  });

  it("BUSY → Try again, held back for Retry-After seconds", async () => {
    await clickWith(fail("BUSY", 1));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry).toHaveProperty("disabled", true);
    await waitFor(() => expect(retry).toHaveProperty("disabled", false), { timeout: 2000 });
  });

  it.each<BookingCode>(["RATE_LIMITED", "INTERNAL_ERROR"])("%s → Try again", async (code) => {
    await clickWith(fail(code, 0));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("UNAUTHENTICATED → redirect to /login", async () => {
    await clickWith(fail("UNAUTHENTICATED"));
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login"));
  });

  it("renders the server's initial state without any request", () => {
    const { rerender } = render(<BookButton classId={CLASS_ID} initialState="full" />);
    expect(screen.getByRole("button", { name: "Class full" })).toHaveProperty("disabled", true);
    rerender(<BookButton classId={CLASS_ID} initialState="booked" />);
    expect(screen.getByRole("link", { name: "Booked" })).toBeTruthy();
    expect(bookClassAction).not.toHaveBeenCalled();
  });
});

describe("<BookButton> cancelled classes", () => {
  it("CLASS_CANCELLED (cancelled while the page was open) → a disabled Cancelled button and a note", async () => {
    const user = userEvent.setup();
    bookClassAction.mockResolvedValue(fail("CLASS_CANCELLED"));
    render(<BookButton classId={CLASS_ID} initialState="available" />);
    await user.click(screen.getByRole("button", { name: "Book" }));
    expect(await screen.findByRole("button", { name: "Cancelled" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toMatch(/cancelled by the gym/i);
  });

  it("a class the server already knows is cancelled renders Cancelled without any request", () => {
    render(<BookButton classId={CLASS_ID} initialState="cancelled" />);
    expect(screen.getByRole("button", { name: "Cancelled" })).toHaveProperty("disabled", true);
    expect(bookClassAction).not.toHaveBeenCalled();
  });
});
