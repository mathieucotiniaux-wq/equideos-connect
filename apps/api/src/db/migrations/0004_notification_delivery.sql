ALTER TABLE "notification" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "last_error" text;--> statement-breakpoint
CREATE INDEX "notification_outbox_idx" ON "notification" USING btree ("next_attempt_at") WHERE push_status = 'pending' OR email_status = 'pending';