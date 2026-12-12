import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { timestamps, timestamptz } from "./columns";
import { membershipStatus } from "./enums";
import { membershipPlans } from "./membership-plans";
import { users } from "./users";

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Plan display name at the time of sale (legacy rows: free text). */
    plan: text("plan").notNull(),
    status: membershipStatus("status").notNull().default("active"),
    startsAt: timestamptz("starts_at").notNull(),
    endsAt: timestamptz("ends_at").notNull(),
    /** Null for memberships created before the plan catalog existed. */
    planId: uuid("plan_id").references(() => membershipPlans.id, { onDelete: "restrict" }),
    /** Price snapshot at sale; editing the plan later never changes it. */
    priceCents: integer("price_cents"),
    pausedAt: timestamptz("paused_at"),
    resumeOn: timestamptz("resume_on"),
    cancelledAt: timestamptz("cancelled_at"),
    soldBy: uuid("sold_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("memberships_user_status_idx").on(t.userId, t.status),
    // At most one *current* (active or paused) membership per user.
    uniqueIndex("memberships_one_current_per_user_uniq")
      .on(t.userId)
      .where(sql`${t.status} IN ('active', 'paused')`),
    index("memberships_status_ends_at_idx").on(t.status, t.endsAt),
    check("memberships_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
    // Each pause field on its own: a combined check would still allow an active row with only one of them.
    check("memberships_paused_at_matches_status", sql`(${t.status} = 'paused') = (${t.pausedAt} IS NOT NULL)`),
    check("memberships_resume_on_matches_status", sql`(${t.status} = 'paused') = (${t.resumeOn} IS NOT NULL)`),
    // A catalog sale snapshots both; legacy rows have neither.
    check("memberships_plan_and_price_together", sql`(${t.planId} IS NULL) = (${t.priceCents} IS NULL)`),
    // One-directional, so legacy cancelled rows without a timestamp stay valid.
    check("memberships_cancelled_at_only_when_cancelled", sql`${t.cancelledAt} IS NULL OR ${t.status} = 'cancelled'`),
    check("memberships_price_non_negative", sql`${t.priceCents} IS NULL OR ${t.priceCents} >= 0`),
  ],
);
