import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, uuid } from "drizzle-orm/pg-core";
import { timestamps, timestamptz } from "./columns";
import { classType } from "./enums";
import { users } from "./users";

export const gymClasses = pgTable(
  "gym_classes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    type: classType("type").notNull().default("strength"),
    room: text("room"),
    coachId: uuid("coach_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    startsAt: timestamptz("starts_at").notNull(),
    endsAt: timestamptz("ends_at").notNull(),
    capacity: integer("capacity").notNull(),
    ...timestamps,
  },
  (t) => [
    index("gym_classes_starts_at_idx").on(t.startsAt),
    index("gym_classes_coach_starts_at_idx").on(t.coachId, t.startsAt),
    check("gym_classes_capacity_positive", sql`${t.capacity} > 0`),
    check("gym_classes_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
  ],
);
