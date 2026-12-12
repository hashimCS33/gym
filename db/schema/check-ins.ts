import { index, pgTable, uuid } from "drizzle-orm/pg-core";
import { timestamptz } from "./columns";
import { users } from "./users";

/** A member arriving at the front desk. Denied attempts are not rows here; they are audit events. */
export const checkIns = pgTable(
  "check_ins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    checkedInAt: timestamptz("checked_in_at").notNull().defaultNow(),
    checkedInBy: uuid("checked_in_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("check_ins_user_time_idx").on(t.userId, t.checkedInAt.desc()), index("check_ins_time_idx").on(t.checkedInAt)],
);
