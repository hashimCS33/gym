import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import RouteError from "./route-error";

afterEach(() => vi.restoreAllMocks());

describe("<RouteError>", () => {
  it("explains, offers a retry that re-renders the segment, and shows the reference that matches the server log", async () => {
    const user = userEvent.setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const retry = vi.fn();
    const error = Object.assign(new Error("An error occurred in the Server Components render."), { digest: "4242424242" });
    render(<RouteError error={error} retry={retry} />);

    expect(screen.getByRole("alert").textContent).toMatch(/couldn't load/i);
    expect(screen.getByText(/4242424242/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("never shows the raw error message, and copes with a thrown non-Error value", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<RouteError error={new Error("relation users does not exist")} retry={() => {}} />);
    expect(screen.queryByText(/relation users/)).toBeNull();
    render(<RouteError error="just a string" retry={() => {}} />);
    expect(screen.getAllByRole("alert")).toHaveLength(2);
  });
});
