import { AuthForms } from "./auth-forms";

export const metadata = { title: "Sign in" };

// Minimal test harness for session auth (Phase 1). Does not read cookies, so it stays static.
export default function LoginPage() {
  return (
    <main className="mx-auto flex max-w-sm flex-col gap-6 p-8">
      <h1 className="text-2xl font-semibold">Sign in</h1>
      <AuthForms />
    </main>
  );
}
