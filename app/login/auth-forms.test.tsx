import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthForms } from "./auth-forms";

const { loginAction, replace } = vi.hoisted(() => ({ loginAction: vi.fn(), replace: vi.fn() }));
vi.mock("./actions", () => ({ loginAction, logoutAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }));

async function signIn() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Email"), "desk@gym.local");
  await user.type(screen.getByLabelText("Password"), "gym-dev-password");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

beforeEach(() => {
  loginAction.mockReset();
  replace.mockReset();
});

describe("<AuthForms>", () => {
  it("goes to the home the server chose for this account", async () => {
    loginAction.mockResolvedValue({ status: "signed-in", message: "Signed in.", next: "/staff" });
    render(<AuthForms />);
    await signIn();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/staff"));
  });

  it("shows the error and stays on the page", async () => {
    loginAction.mockResolvedValue({ status: "error", message: "Invalid email or password." });
    render(<AuthForms />);
    await signIn();
    expect((await screen.findByRole("alert")).textContent).toBe("Invalid email or password.");
    expect(replace).not.toHaveBeenCalled();
  });
});
