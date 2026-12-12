import { signOutAction } from "@/app/account/actions";
import { btnQuiet } from "@/components/staff/ui";

export function SignOutButton() {
  return (
    <form action={signOutAction}>
      <button type="submit" className={btnQuiet}>
        Sign out
      </button>
    </form>
  );
}
