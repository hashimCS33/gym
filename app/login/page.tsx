import { AuthForms } from "./auth-forms";

export const metadata = { title: "Sign in" };

// Does not read cookies, so it stays static. The form sends the browser to the account's home after sign-in.
export default function LoginPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-8 px-4 py-12">
      <div>
        <p className="flex items-center gap-2 font-display text-lg font-bold tracking-tight">
          <span aria-hidden="true" className="size-3 rounded-[4px] bg-accent" />
          Gym
        </p>
        <h1 className="mt-8 font-display text-4xl leading-[1.05] font-bold tracking-tight">Sign in</h1>
      </div>
      <AuthForms />
    </main>
  );
}
