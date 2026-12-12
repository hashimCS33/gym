import { sql } from "drizzle-orm";
import { check, index, pgTable, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { timestamps, timestamptz } from "./columns";
import { attendanceStatus, bookingCancellationSource, bookingStatus } from "./enums";
import { gymClasses } from "./gym-classes";
import { users } from "./users";

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    classId: uuid("class_id")
      .notNull()
      .references(() => gymClasses.id, { onDelete: "cascade" }),
    status: bookingStatus("status").notNull().default("booked"),
    cancelledAt: timestamptz("cancelled_at"),
    /** Who released the seat; null on legacy rows (= the member). */
    cancellationSource: bookingCancellationSource("cancellation_source"),
    attendance: attendanceStatus("attendance"),
    attendanceMarkedAt: timestamptz("attendance_marked_at"),
    attendanceMarkedBy: uuid("attendance_marked_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("bookings_user_created_idx").on(t.userId, t.createdAt.desc()),
    index("bookings_class_status_idx").on(t.classId, t.status),
    uniqueIndex("bookings_user_class_booked_uniq").on(t.userId, t.classId).where(sql`${t.status} = 'booked'`),
    check(
      "bookings_cancelled_at_matches_status",
      sql`(${t.status} = 'cancelled') = (${t.cancelledAt} IS NOT NULL)`,
    ),
    check("bookings_attendance_only_when_booked", sql`${t.attendance} IS NULL OR ${t.status} = 'booked'`),
  ],
);
