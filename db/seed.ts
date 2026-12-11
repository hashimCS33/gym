// Dev-only seed: `pnpm db:seed`. Refuses to run outside NODE_ENV=development or against a non-local DB.
import "dotenv/config";
import { parseEnv } from "../env.schema";
import { hashPassword } from "../server/auth/password";
import { createDb } from "./client";
import { bookings, gymClasses, memberships, users } from "./schema";

const DEV_PASSWORD = "gym-dev-password"; // dev only, printed below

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
      const [admin, coach, alice, bob] = await tx
        .insert(users)
        .values([
          { email: "admin@gym.local", name: "Ada Admin", role: "admin", passwordHash },
          { email: "coach@gym.local", name: "Cory Coach", role: "coach", passwordHash },
          { email: "alice@gym.local", name: "Alice Member", role: "member", passwordHash },
          { email: "bob@gym.local", name: "Bob Member", role: "member", passwordHash },
        ])
        .returning({ id: users.id, email: users.email });

      await tx.insert(memberships).values([
        { userId: alice.id, plan: "monthly", status: "active", startsAt: new Date(now - 7 * day), endsAt: new Date(now + 23 * day) },
        { userId: bob.id, plan: "monthly", status: "expired", startsAt: new Date(now - 60 * day), endsAt: new Date(now - 30 * day) },
      ]);

      const [yoga, hiit, spin] = await tx
        .insert(gymClasses)
        .values([
          { title: "Morning Yoga", coachId: coach.id, startsAt: at(1, 7), endsAt: at(1, 8), capacity: 12 },
          { title: "HIIT", coachId: coach.id, startsAt: at(2, 18), endsAt: at(2, 19), capacity: 2 },
          { title: "Spin", coachId: coach.id, startsAt: at(3, 12), endsAt: at(3, 13), capacity: 20 },
        ])
        .returning({ id: gymClasses.id });

      await tx.insert(bookings).values([
        { userId: alice.id, classId: yoga.id },
        { userId: alice.id, classId: hiit.id },
        { userId: alice.id, classId: spin.id, status: "cancelled", cancelledAt: new Date() },
      ]);

      console.log(`Seeded users (password "${DEV_PASSWORD}"): ${[admin, coach, alice, bob].map((u) => u.email).join(", ")}`);
    });
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
