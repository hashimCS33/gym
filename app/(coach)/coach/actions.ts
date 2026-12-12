"use server";

import { revalidatePath } from "next/cache";
import { ok } from "@/lib/ops-result";
import { markAttendance } from "@/server/data/attendance";
import { runStaffAction } from "@/server/ops-boundary";

// Coaches (own classes) and admins (any class); the data layer scopes the booking and enforces the window.
export async function markAttendanceAction(bookingId: unknown, input: unknown) {
  return runStaffAction(async (user) => ok(await markAttendance(user, bookingId, input)), {
    roles: ["coach", "admin"],
    revalidate: () => revalidatePath("/coach"),
  });
}
