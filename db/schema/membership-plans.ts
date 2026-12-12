import { sql } from "drizzle-orm";
import { boolean, char, check, integer, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { timestamps } from "./columns";

/** Plan catalog. Plans are archived (`is_active = false`), never deleted; sold memberships snapshot the price. */
export const membershipPlans = pgTable(
  "membership_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    durationDays: integer("duration_days").notNull(),
    priceCents: integer("price_cents").notNull(),
    currency: char("currency", { length: 3 }).notNull().default("USD"),
    isActive: boolean("is_active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("membership_plans_code_uniq").on(t.code),
    check("membership_plans_code_format", sql`${t.code} ~ '^[a-z0-9-]{2,32}$'`),
    check("membership_plans_name_length", sql`char_length(${t.name}) BETWEEN 1 AND 60`),
    check("membership_plans_duration_range", sql`${t.durationDays} BETWEEN 1 AND 730`),
    check("membership_plans_price_non_negative", sql`${t.priceCents} >= 0`),
    check("membership_plans_currency_format", sql`${t.currency} ~ '^[A-Z]{3}$'`),
  ],
);
