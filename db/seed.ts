// Dev-only seed: `pnpm db:seed`. Refuses to run outside NODE_ENV=development or against a non-local DB.
import "dotenv/config";
import { parseEnv } from "../env.schema";
import { hashPassword } from "../server/auth/password";
import { safeErrorSummary } from "../server/errors";
import { createDb } from "./client";
import { bookings, gymClasses, membershipPlans, memberships, users } from "./schema";

const DEV_PASSWORD = "gym-dev-password"; // dev only, printed below
/** Dev-only temporary password of the seeded "pending" member (must be changed at first login). */
const DEV_TEMP_PASSWORD = "PENDINGPASSWD234";

async function main() {
  const env = parseEnv(process.env);
  if (env.NODE_ENV !== "development") throw new Error("Seed only runs with NODE_ENV=development.");
  const host = new URL(env.DATABASE_URL).hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) throw new Error("Seed only runs against a local database.");

  const { client, db } = createDb(env.DATABASE_URL, { max: 1 });
  try {
    const existing = await db.select({ id: users.id }).from(users).limit(1);
    if (existing.length > 0) {
      console.log("Database already has users; skipping seed.");
      return;
    }

    const passwordHash = await hashPassword(DEV_PASSWORD);
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    const at = (offsetDays: number, hour: number) => {
      const d = new Date(now + offsetDays * day);
      d.setUTCHours(hour, 0, 0, 0);
      return d;
    };

    await db.transaction(async (tx) => {
      const [admin, coach, alice, bob, desk, stella, pat] = await tx
        .insert(users)
        .values([
          { email: "admin@gym.local", name: "Ada Admin", role: "admin", passwordHash },
          { email: "coach@gym.local", name: "Cory Coach", role: "coach", passwordHash },
          { email: "alice@gym.local", name: "Alice Member", role: "member", passwordHash },
          { email: "bob@gym.local", name: "Bob Member", role: "member", passwordHash },
          { email: "desk@gym.local", name: "Dana Desk", role: "staff", passwordHash, phone: "+15550100100" },
          { email: "stella@gym.local", name: "Stella Stale", role: "member", passwordHash },
          {
            email: "pat@gym.local",
            name: "Pat Pending",
            role: "member",
            passwordHash: await hashPassword(DEV_TEMP_PASSWORD),
            mustChangePassword: true,
            passwordExpiresAt: new Date(now + 72 * 60 * 60 * 1000),
          },
        ])
        .returning({ id: users.id, email: users.email });

      const [monthly] = await tx
        .insert(membershipPlans)
        .values([
          { code: "monthly", name: "Monthly", durationDays: 30, priceCents: 4900 },
          { code: "quarterly", name: "Quarterly", durationDays: 90, priceCents: 12900 },
          { code: "annual", name: "Annual", durationDays: 365, priceCents: 44900 },
          { code: "summer-2026", name: "Summer 2026", durationDays: 60, priceCents: 7900, isActive: false },
        ])
        .returning({ id: membershipPlans.id });

      await tx.insert(memberships).values([
        { userId: alice.id, plan: "Monthly", planId: monthly.id, priceCents: 4900, status: "active", startsAt: new Date(now - 7 * day), endsAt: new Date(now + 23 * day) },
        { userId: bob.id, plan: "monthly", status: "expired", startsAt: new Date(now - 60 * day), endsAt: new Date(now - 30 * day) },
        // Still marked active a day after it ended (the hourly job has not run): selling to Stella expires it.
        { userId: stella.id, plan: "Monthly", planId: monthly.id, priceCents: 4900, status: "active", startsAt: new Date(now - 31 * day), endsAt: new Date(now - day) },
      ]);

      const members = await tx
        .insert(users)
        .values(
          ["Maya", "Theo", "Ines", "Sam", "Noor", "Leo"].map((name) => ({
            email: `${name.toLowerCase()}@gym.local`,
            name: `${name} Member`,
            role: "member" as const,
            passwordHash,
          })),
        )
        .returning({ id: users.id });
      await tx.insert(memberships).values(
        members.map((m) => ({
          userId: m.id,
          plan: "monthly",
          status: "active" as const,
          startsAt: new Date(now - day),
          endsAt: new Date(now + 29 * day),
        })),
      );

      type Seed = {
        title: string;
        type: "strength" | "hiit" | "yoga" | "cycle";
        room: string;
        day: number;
        hour: number;
        minutes: number;
        capacity: number;
      };
      const plan: Seed[] = [
        { title: "Morning Yoga", type: "yoga", room: "Studio 2", day: 1, hour: 7, minutes: 60, capacity: 12 },
        { title: "HIIT", type: "hiit", room: "Studio 1", day: 2, hour: 18, minutes: 45, capacity: 2 },
        { title: "Spin", type: "cycle", room: "Cycle Room", day: 3, hour: 12, minutes: 45, capacity: 20 },
        { title: "Barbell Basics", type: "strength", room: "Strength Floor", day: 0, hour: 20, minutes: 60, capacity: 8 },
        { title: "Power Hour", type: "strength", room: "Strength Floor", day: 1, hour: 18, minutes: 60, capacity: 3 },
        { title: "Sprint Intervals", type: "hiit", room: "Studio 1", day: 1, hour: 12, minutes: 30, capacity: 4 },
        { title: "Flow & Mobility", type: "yoga", room: "Studio 2", day: 2, hour: 9, minutes: 60, capacity: 15 },
        { title: "Climb Ride", type: "cycle", room: "Cycle Room", day: 4, hour: 7, minutes: 45, capacity: 16 },
        { title: "Kettlebell Complex", type: "strength", room: "Studio 1", day: 5, hour: 10, minutes: 50, capacity: 10 },
        { title: "Sunday Stretch", type: "yoga", room: "Studio 2", day: 6, hour: 11, minutes: 60, capacity: 20 },
      ];
      const classes = await tx
        .insert(gymClasses)
        .values(
          plan.map((c) => {
            const startsAt = at(c.day, c.hour);
            return {
              title: c.title,
              type: c.type,
              room: c.room,
              coachId: coach.id,
              startsAt,
              endsAt: new Date(startsAt.getTime() + c.minutes * 60 * 1000),
              capacity: c.capacity,
            };
          }),
        )
        .returning({ id: gymClasses.id });
      const [yoga, hiit, spin, , power, sprint] = classes;

      await tx.insert(bookings).values([
        { userId: alice.id, classId: yoga.id },
        { userId: alice.id, classId: hiit.id },
        { userId: alice.id, classId: spin.id, status: "cancelled", cancelledAt: new Date() },
        // "Power Hour": 1 spot left. "Sprint Intervals": full.
        ...members.slice(0, 2).map((m) => ({ userId: m.id, classId: power.id })),
        ...members.slice(2, 6).map((m) => ({ userId: m.id, classId: sprint.id })),
      ]);

      // Class operations: one class under way (attendance open for the coach) and one cancelled by the gym.
      const [live, cancelled] = await tx
        .insert(gymClasses)
        .values([
          { title: "Lunch Strength", type: "strength", room: "Strength Floor", coachId: coach.id, startsAt: new Date(now - 10 * 60 * 1000), endsAt: new Date(now + 50 * 60 * 1000), capacity: 10 },
          {
            title: "Late Spin",
            type: "cycle",
            room: "Cycle Room",
            coachId: coach.id,
            startsAt: at(2, 20),
            endsAt: new Date(at(2, 20).getTime() + 45 * 60 * 1000),
            capacity: 16,
            cancelledAt: new Date(),
            cancelReason: "Instructor away",
          },
        ])
        .returning({ id: gymClasses.id });
      await tx.insert(bookings).values([
        { userId: alice.id, classId: live.id },
        ...members.slice(0, 3).map((m) => ({ userId: m.id, classId: live.id })),
        { userId: alice.id, classId: cancelled.id, status: "cancelled", cancelledAt: new Date(), cancellationSource: "class_cancelled" },
      ]);

      console.log(
        `Seeded users (password "${DEV_PASSWORD}"): ${[admin, desk, coach, alice, bob, stella].map((u) => u.email).join(", ")} + 6 members; ` +
          `${pat.email} has the temporary password "${DEV_TEMP_PASSWORD}"`,
      );
    });
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  // Summary only: Drizzle messages embed the failed query and its params (password hashes, emails).
  console.error("Seed failed", safeErrorSummary(error));
  process.exit(1);
});
