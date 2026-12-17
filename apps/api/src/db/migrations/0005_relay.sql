CREATE TYPE "public"."relay_experience" AS ENUM('any', 'comfortable', 'experienced');--> statement-breakpoint
CREATE TYPE "public"."relay_response_status" AS ENUM('sent', 'selected', 'confirmed', 'not_retained', 'withdrawn', 'backed_out');--> statement-breakpoint
CREATE TYPE "public"."relay_status" AS ENUM('published', 'responses_received', 'selected', 'confirmed', 'done', 'closed_undeclared', 'expired', 'cancelled');--> statement-breakpoint
CREATE TABLE "late_cancellation" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"interaction_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" uuid,
	"void_reason" text,
	CONSTRAINT "late_cancellation_kind_check" CHECK ("late_cancellation"."kind" IN ('initiator_cancel', 'relay_back_out'))
);
--> statement-breakpoint
CREATE TABLE "relay_request" (
	"interaction_id" uuid PRIMARY KEY NOT NULL,
	"status" "relay_status" DEFAULT 'published' NOT NULL,
	"tasks" text[] NOT NULL,
	"description" text NOT NULL,
	"horse_count" integer NOT NULL,
	"experience" "relay_experience" NOT NULL,
	"constraints" text,
	"first_slot_at" timestamp with time zone NOT NULL,
	"warning_version" text NOT NULL,
	"warning_accepted_at" timestamp with time zone NOT NULL,
	"selected_participation_id" uuid,
	"selected_at" timestamp with time zone,
	"confirm_deadline_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"contested_at" timestamp with time zone,
	"contest_reason" text,
	"cancel_reason" text,
	"first_response_at" timestamp with time zone,
	CONSTRAINT "relay_horse_count_check" CHECK ("relay_request"."horse_count" BETWEEN 1 AND 10),
	CONSTRAINT "relay_tasks_check" CHECK (cardinality("relay_request"."tasks") >= 1)
);
--> statement-breakpoint
CREATE TABLE "relay_response" (
	"participation_id" uuid PRIMARY KEY NOT NULL,
	"status" "relay_response_status" DEFAULT 'sent' NOT NULL,
	"message" text NOT NULL,
	"slot_ids" uuid[],
	"needs_review" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"selected_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	CONSTRAINT "relay_response_message_check" CHECK (char_length("relay_response"."message") BETWEEN 10 AND 500)
);
--> statement-breakpoint
CREATE TABLE "relay_slot" (
	"id" uuid PRIMARY KEY NOT NULL,
	"interaction_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "relay_slot_order_check" CHECK ("relay_slot"."ends_at" > "relay_slot"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "conversation" ADD COLUMN "participation_id" uuid;--> statement-breakpoint
ALTER TABLE "late_cancellation" ADD CONSTRAINT "late_cancellation_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_cancellation" ADD CONSTRAINT "late_cancellation_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "late_cancellation" ADD CONSTRAINT "late_cancellation_voided_by_account_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relay_request" ADD CONSTRAINT "relay_request_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relay_request" ADD CONSTRAINT "relay_request_selected_participation_id_participation_id_fk" FOREIGN KEY ("selected_participation_id") REFERENCES "public"."participation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relay_response" ADD CONSTRAINT "relay_response_participation_id_participation_id_fk" FOREIGN KEY ("participation_id") REFERENCES "public"."participation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "relay_slot" ADD CONSTRAINT "relay_slot_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "late_cancellation_account_idx" ON "late_cancellation" USING btree ("account_id","created_at");--> statement-breakpoint
CREATE INDEX "relay_request_status_idx" ON "relay_request" USING btree ("status");--> statement-breakpoint
CREATE INDEX "relay_slot_interaction_idx" ON "relay_slot" USING btree ("interaction_id","starts_at");--> statement-breakpoint
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_participation_id_participation_id_fk" FOREIGN KEY ("participation_id") REFERENCES "public"."participation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "conversation_one_private_idx" ON "conversation" USING btree ("participation_id") WHERE kind = 'private';--> statement-breakpoint
ALTER TABLE "conversation" ADD CONSTRAINT "conversation_private_check" CHECK (("conversation"."kind" = 'private') = ("conversation"."participation_id" IS NOT NULL));