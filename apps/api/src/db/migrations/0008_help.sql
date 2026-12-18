CREATE TYPE "public"."help_category" AS ENUM('feed', 'supplement', 'forage', 'bedding', 'other');--> statement-breakpoint
CREATE TYPE "public"."help_close_reason" AS ENUM('resolved', 'resolved_outside', 'cancelled', 'expired', 'removed');--> statement-breakpoint
CREATE TYPE "public"."help_kind" AS ENUM('request', 'offer');--> statement-breakpoint
CREATE TYPE "public"."help_response_status" AS ENUM('sent', 'retained', 'not_retained', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."help_status" AS ENUM('pending_review', 'open', 'closed');--> statement-breakpoint
CREATE TYPE "public"."help_unit" AS ENUM('bag', 'kg', 'bale', 'bundle', 'litre', 'bucket', 'piece');--> statement-breakpoint
CREATE TABLE "help_post" (
	"interaction_id" uuid PRIMARY KEY NOT NULL,
	"kind" "help_kind" NOT NULL,
	"status" "help_status" NOT NULL,
	"close_reason" "help_close_reason",
	"close_note" text,
	"category" "help_category" NOT NULL,
	"product" text NOT NULL,
	"quantity" double precision NOT NULL,
	"unit" "help_unit" NOT NULL,
	"description" text,
	"dlc" date,
	"sealed" boolean DEFAULT false NOT NULL,
	"urgent" boolean DEFAULT false NOT NULL,
	"deadline_day" date NOT NULL,
	"extended_at" timestamp with time zone,
	"review_words" text[],
	"reviewed_at" timestamp with time zone,
	"reviewed_by" uuid,
	"warning_version" text NOT NULL,
	"warning_accepted_at" timestamp with time zone NOT NULL,
	"first_response_at" timestamp with time zone,
	CONSTRAINT "help_product_check" CHECK (char_length("help_post"."product") BETWEEN 3 AND 80),
	CONSTRAINT "help_quantity_check" CHECK ("help_post"."quantity" > 0),
	CONSTRAINT "help_closed_check" CHECK (("help_post"."status" = 'closed') = ("help_post"."close_reason" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "help_response" (
	"participation_id" uuid PRIMARY KEY NOT NULL,
	"status" "help_response_status" DEFAULT 'sent' NOT NULL,
	"message" text NOT NULL,
	"quantity" double precision,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retained_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	CONSTRAINT "help_response_message_check" CHECK (char_length("help_response"."message") BETWEEN 10 AND 500)
);
--> statement-breakpoint
ALTER TABLE "help_post" ADD CONSTRAINT "help_post_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "help_post" ADD CONSTRAINT "help_post_reviewed_by_account_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "help_response" ADD CONSTRAINT "help_response_participation_id_participation_id_fk" FOREIGN KEY ("participation_id") REFERENCES "public"."participation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "help_post_status_idx" ON "help_post" USING btree ("status");