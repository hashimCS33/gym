import { pgEnum } from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["member", "coach", "admin", "staff"]);
export const membershipStatus = pgEnum("membership_status", ["active", "paused", "expired", "cancelled"]);
export const bookingStatus = pgEnum("booking_status", ["booked", "cancelled"]);
export const classType = pgEnum("class_type", ["strength", "hiit", "yoga", "cycle"]);
/** Why a booking was cancelled, shown to the member. Null on legacy rows (= the member). */
export const bookingCancellationSource = pgEnum("booking_cancellation_source", [
  "member",
  "staff",
  "class_cancelled",
  "membership_paused",
  "membership_ended",
]);

/** Marked by the coach (or an admin) during the attendance window. */
export const attendanceStatus = pgEnum("attendance_status", ["attended", "no_show"]);

export type Role = (typeof userRole.enumValues)[number];
export type MembershipStatus = (typeof membershipStatus.enumValues)[number];
export type BookingStatus = (typeof bookingStatus.enumValues)[number];
export type ClassType = (typeof classType.enumValues)[number];
export type CancellationSource = (typeof bookingCancellationSource.enumValues)[number];
export type AttendanceStatus = (typeof attendanceStatus.enumValues)[number];
