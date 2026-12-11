import { index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { timestamptz } from "./columns";
import { users } from "./users";

/**
 * Client-supplied idempotency keys for mutations. A key is scoped per user and per operation
 * (`scope`, e.g. `booking.create`). The stored response is replayed for retries with the same key;
 * `request_hash` detects a key reused for a different payload.
 */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    key: uuid("key").notNull(),
    scope: text("scope").notNull(),
    requestHash: text("request_hash").notNull(),
    // Null only inside the claiming transaction; every committed row has a stored response.
    responseStatus: integer("response_status"),
    responseBody: jsonb("response_body"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("idempotency_keys_user_scope_key_uniq").on(t.userId, t.scope, t.key),
    index("idempotency_keys_created_at_idx").on(t.createdAt),
  ],
);
