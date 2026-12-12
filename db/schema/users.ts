import { sql } from "drizzle-orm";
import { boolean, check, index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { timestamps, timestamptz } from "./columns";
import { userRole } from "./enums";

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    name: text("name").notNull(),
    role: userRole("role").notNull().default("member"),
    /** Optional, E.164 (validated at the boundary). */
    phone: text("phone"),
    /** Set when an admin deactivates the account: no login, no sessions, no membership. */
    deactivatedAt: timestamptz("deactivated_at"),
    /** Temporary password issued by staff: the next session may only change the password. */
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    /** Expiry of a temporary password (set only together with `must_change_password`). */
    passwordExpiresAt: timestamptz("password_expires_at"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("users_email_lower_uniq").on(sql`lower(${t.email})`),
    index("users_name_lower_idx").on(sql`lower(${t.name})`),
    check("users_temporary_password_has_expiry", sql`${t.mustChangePassword} = (${t.passwordExpiresAt} IS NOT NULL)`),
  ],
);
