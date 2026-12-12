CREATE TYPE "public"."booking_cancellation_source" AS ENUM('member', 'staff', 'class_cancelled', 'membership_paused', 'membership_ended');--> statement-breakpoint
ALTER TYPE "public"."user_role" ADD VALUE 'staff';--> statement-breakpoint
CREATE TABLE "membership_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"duration_days" integer NOT NULL,
	"price_cents" integer NOT NULL,
	"currency" char(3) DEFAULT 'USD' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_plans_code_format" CHECK ("membership_plans"."code" ~ '^[a-z0-9-]{2,32}$'),
	CONSTRAINT "membership_plans_name_length" CHECK (char_length("membership_plans"."name") BETWEEN 1 AND 60),
	CONSTRAINT "membership_plans_duration_range" CHECK ("membership_plans"."duration_days" BETWEEN 1 AND 730),
	CONSTRAINT "membership_plans_price_non_negative" CHECK ("membership_plans"."price_cents" >= 0),
	CONSTRAINT "membership_plans_currency_format" CHECK ("membership_plans"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "memberships_one_active_per_user_uniq";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "deactivated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "plan_id" uuid;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "price_cents" integer;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "resume_on" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "sold_by" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "cancellation_source" "booking_cancellation_source";--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "membership_plans_code_uniq" ON "membership_plans" USING btree ("code");--> statement-breakpoint
CREATE INDEX "audit_events_target_idx" ON "audit_events" USING btree ("target_type","target_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_events_actor_idx" ON "audit_events" USING btree ("actor_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_events_created_at_idx" ON "audit_events" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_plan_id_membership_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."membership_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_sold_by_users_id_fk" FOREIGN KEY ("sold_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "users_name_lower_idx" ON "users" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_one_current_per_user_uniq" ON "memberships" USING btree ("user_id") WHERE "memberships"."status" IN ('active', 'paused');--> statement-breakpoint
CREATE INDEX "memberships_status_ends_at_idx" ON "memberships" USING btree ("status","ends_at");--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_paused_fields_match_status" CHECK (("memberships"."status" = 'paused') = ("memberships"."paused_at" IS NOT NULL AND "memberships"."resume_on" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_cancelled_at_only_when_cancelled" CHECK ("memberships"."cancelled_at" IS NULL OR "memberships"."status" = 'cancelled');--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_price_non_negative" CHECK ("memberships"."price_cents" IS NULL OR "memberships"."price_cents" >= 0);