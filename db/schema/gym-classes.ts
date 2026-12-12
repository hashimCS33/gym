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
    /** Set when an admin cancels the class; its bookings are cancelled with source `class_cancelled`. */
    cancelledAt: timestamptz("cancelled_at"),
    cancelReason: text("cancel_reason"),
    /** Shared by the classes of one weekly series. */
    seriesId: uuid("series_id"),
    ...timestamps,
  },
  (t) => [
    index("gym_classes_starts_at_idx").on(t.startsAt),
    index("gym_classes_coach_starts_at_idx").on(t.coachId, t.startsAt),
    check("gym_classes_capacity_positive", sql`${t.capacity} > 0`),
    check("gym_classes_ends_after_starts", sql`${t.endsAt} > ${t.startsAt}`),
    index("gym_classes_series_idx").on(t.seriesId),
    check("gym_classes_cancel_reason_length", sql`char_length(${t.cancelReason}) <= 200`),
    check("gym_classes_reason_needs_cancelled", sql`${t.cancelReason} IS NULL OR ${t.cancelledAt} IS NOT NULL`),
  ],
);
