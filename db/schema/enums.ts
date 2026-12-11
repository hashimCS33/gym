import { pgEnum } from "drizzle-orm/pg-core";

export const userRole = pgEnum("user_role", ["member", "coach", "admin"]);
export const membershipStatus = pgEnum("membership_status", ["active", "paused", "expired", "cancelled"]);
export const bookingStatus = pgEnum("booking_status", ["booked", "cancelled"]);
export const classType = pgEnum("class_type", ["strength", "hiit", "yoga", "cycle"]);

export type Role = (typeof userRole.enumValues)[number];
export type MembershipStatus = (typeof membershipStatus.enumValues)[number];
export type BookingStatus = (typeof bookingStatus.enumValues)[number];
export type ClassType = (typeof classType.enumValues)[number];
