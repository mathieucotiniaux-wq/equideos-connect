ALTER TABLE "relay_request" ADD COLUMN "contest_decision" text;--> statement-breakpoint
ALTER TABLE "relay_request" ADD COLUMN "contest_resolved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "relay_request" ADD COLUMN "contest_resolved_by" uuid;--> statement-breakpoint
ALTER TABLE "relay_request" ADD CONSTRAINT "relay_request_contest_resolved_by_account_id_fk" FOREIGN KEY ("contest_resolved_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;