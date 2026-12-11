import { sql } from "drizzle-orm";
import { check, index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { timestamps, timestamptz } from "./columns";
import { membershipStatus } from "./enums";
import { users } from "./users";

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    plan: text("plan").notNull(),
    status: membershipStatus("status").notNull().default("active"),
    startsAt: timestamptz("starts_at").notNull(),
    endsAt: timestamptz("ends_at").notNull(),
    ...timestamps,
  },
  (t) => [
    index("memberships_user_status_idx").on(t.userId, t.status),
    uniqueIndex("memberships_one_active_per_user_uniq").on(t.userId).where(sql`${t.status} = 'active'`),
    check("memberships_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);
