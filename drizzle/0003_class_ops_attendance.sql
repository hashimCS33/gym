CREATE TYPE "public"."attendance_status" AS ENUM('attended', 'no_show');--> statement-breakpoint
CREATE TABLE "check_ins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"checked_in_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checked_in_by" uuid
);
--> statement-breakpoint
ALTER TABLE "gym_classes" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gym_classes" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "gym_classes" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "attendance" "attendance_status";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "attendance_marked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "attendance_marked_by" uuid;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "check_ins" ADD CONSTRAINT "check_ins_checked_in_by_users_id_fk" FOREIGN KEY ("checked_in_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "check_ins_user_time_idx" ON "check_ins" USING btree ("user_id","checked_in_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "check_ins_time_idx" ON "check_ins" USING btree ("checked_in_at");--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_attendance_marked_by_users_id_fk" FOREIGN KEY ("attendance_marked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gym_classes_series_idx" ON "gym_classes" USING btree ("series_id");--> statement-breakpoint
ALTER TABLE "gym_classes" ADD CONSTRAINT "gym_classes_cancel_reason_length" CHECK (char_length("gym_classes"."cancel_reason") <= 200);--> statement-breakpoint
ALTER TABLE "gym_classes" ADD CONSTRAINT "gym_classes_reason_needs_cancelled" CHECK ("gym_classes"."cancel_reason" IS NULL OR "gym_classes"."cancelled_at" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_attendance_only_when_booked" CHECK ("bookings"."attendance" IS NULL OR "bookings"."status" = 'booked');