import { render as rtlRender, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/booking/toast";
import { ok, opsFail } from "@/lib/ops-result";
import { CreateAccountForm } from "./create-account-form";

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: ToastProvider });

const { createAccountAction } = vi.hoisted(() => ({ createAccountAction: vi.fn() }));
vi.mock("@/app/(staff)/staff/actions", () => ({ createAccountAction }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }) }));

const account = { id: "9b2f6c1e-1d3a-4c5b-8e7f-0a1b2c3d4e5f", name: "Nina New", email: "nina@example.com", phone: null, role: "member" };

async function fillAndSubmit() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Full name"), "Nina New");
  await user.type(screen.getByLabelText("Email"), "nina@example.com");
  await user.click(screen.getByRole("button", { name: "Create account" }));
  return user;
}

beforeEach(() => createAccountAction.mockReset());

describe("<CreateAccountForm>", () => {
  it("shows the temporary password once, then it is gone after navigating away", async () => {
    createAccountAction.mockResolvedValue(ok({ account, temporaryPassword: "ABCDEFGHJKMNPQRS", expiresAt: "2030-01-13T00:00:00Z", passwordRedacted: false }, 201));
    const { unmount } = render(<CreateAccountForm canChooseRole={false} />);
    await fillAndSubmit();
    expect(createAccountAction).toHaveBeenCalledWith({ name: "Nina New", email: "nina@example.com", idempotencyKey: expect.any(String) });
    expect(await screen.findByText("ABCD EFGH JKMN PQRS")).toBeTruthy();
    expect(screen.getByText(/won't be shown again/)).toBeTruthy();

    unmount(); // navigating away unmounts the page
    render(<CreateAccountForm canChooseRole={false} />);
    expect(screen.queryByText("ABCD EFGH JKMN PQRS")).toBeNull();
    expect(screen.getByLabelText("Full name")).toBeTruthy();
  });

  it("a replayed request says the password was already issued instead of showing one", async () => {
    createAccountAction.mockResolvedValue(ok({ account, temporaryPassword: null, expiresAt: "2030-01-13T00:00:00Z", passwordRedacted: true }, 201));
    render(<CreateAccountForm canChooseRole={false} />);
    await fillAndSubmit();
    expect(await screen.findByText(/already issued/i)).toBeTruthy();
  });

  it("explains a taken email next to the form", async () => {
    createAccountAction.mockResolvedValue(opsFail("EMAIL_TAKEN"));
    render(<CreateAccountForm canChooseRole={false} />);
    await fillAndSubmit();
    expect((await screen.findByRole("alert")).textContent).toMatch(/already uses this email/i);
  });

  it("offers a role choice only to admins", () => {
    const { unmount } = render(<CreateAccountForm canChooseRole={false} />);
    expect(screen.queryByLabelText("Role")).toBeNull();
    unmount();
    render(<CreateAccountForm canChooseRole />);
    expect(screen.getByLabelText("Role")).toBeTruthy();
  });

  it("the name field stops at the length the server accepts, so a long name is never refused after submit", async () => {
    const user = userEvent.setup();
    render(<CreateAccountForm canChooseRole={false} />);
    const name = screen.getByLabelText("Full name") as HTMLInputElement;
    await user.type(name, "x".repeat(95));
    expect(name.value).toHaveLength(80);
  });
});
