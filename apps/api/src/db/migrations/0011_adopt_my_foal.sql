CREATE TYPE "public"."foal_kind" AS ENUM('orphan', 'mare');--> statement-breakpoint
CREATE TYPE "public"."foal_response_status" AS ENUM('sent', 'proposed', 'matched', 'declined', 'not_retained', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."foal_status" AS ENUM('open', 'matched', 'expired', 'cancelled', 'removed');--> statement-breakpoint
CREATE TABLE "foal_post" (
	"interaction_id" uuid PRIMARY KEY NOT NULL,
	"kind" "foal_kind" NOT NULL,
	"status" "foal_status" DEFAULT 'open' NOT NULL,
	"close_note" text,
	"event_date" date NOT NULL,
	"sex" text,
	"size" text NOT NULL,
	"breed" text,
	"colostrum" text,
	"feeding" text,
	"vet_followed" boolean DEFAULT false NOT NULL,
	"mare_age" integer,
	"lactating" boolean DEFAULT false NOT NULL,
	"nursed_before" text,
	"vaccinated" boolean DEFAULT false NOT NULL,
	"dewormed" boolean DEFAULT false NOT NULL,
	"travel" text NOT NULL,
	"max_distance_km" integer NOT NULL,
	"description" text NOT NULL,
	"extended_count" integer DEFAULT 0 NOT NULL,
	"matched_response_id" uuid,
	"matched_at" timestamp with time zone,
	"removed_by" uuid,
	"warning_version" text NOT NULL,
	"warning_accepted_at" timestamp with time zone NOT NULL,
	"first_response_at" timestamp with time zone,
	CONSTRAINT "foal_description_check" CHECK (char_length("foal_post"."description") BETWEEN 20 AND 500),
	CONSTRAINT "foal_size_check" CHECK ("foal_post"."size" IN ('small', 'medium', 'large')),
	CONSTRAINT "foal_travel_check" CHECK ("foal_post"."travel" IN ('i_move', 'other_moves', 'both')),
	CONSTRAINT "foal_sex_check" CHECK ("foal_post"."sex" IS NULL OR "foal_post"."sex" IN ('male', 'female')),
	CONSTRAINT "foal_tristate_check" CHECK (coalesce("foal_post"."colostrum", 'yes') IN ('yes', 'no', 'unknown') AND coalesce("foal_post"."nursed_before", 'yes') IN ('yes', 'no', 'unknown')),
	CONSTRAINT "foal_kind_fields_check" CHECK (("foal_post"."kind" = 'orphan' AND "foal_post"."sex" IS NOT NULL AND "foal_post"."colostrum" IS NOT NULL) OR ("foal_post"."kind" = 'mare' AND "foal_post"."lactating" AND "foal_post"."mare_age" IS NOT NULL AND "foal_post"."nursed_before" IS NOT NULL)),
	CONSTRAINT "foal_matched_check" CHECK (("foal_post"."status" = 'matched') = ("foal_post"."matched_response_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "foal_response" (
	"participation_id" uuid PRIMARY KEY NOT NULL,
	"status" "foal_response_status" DEFAULT 'sent' NOT NULL,
	"message" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"proposed_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	CONSTRAINT "foal_response_message_check" CHECK (char_length("foal_response"."message") BETWEEN 10 AND 500)
);
--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "activities" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "foal_post" ADD CONSTRAINT "foal_post_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "foal_post" ADD CONSTRAINT "foal_post_matched_response_id_participation_id_fk" FOREIGN KEY ("matched_response_id") REFERENCES "public"."participation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "foal_post" ADD CONSTRAINT "foal_post_removed_by_account_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "foal_response" ADD CONSTRAINT "foal_response_participation_id_participation_id_fk" FOREIGN KEY ("participation_id") REFERENCES "public"."participation"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "foal_post_status_idx" ON "foal_post" USING btree ("status");--> statement-breakpoint
ALTER TABLE "profile" ADD CONSTRAINT "profile_activities_check" CHECK ("profile"."activities" <@ ARRAY['sport','leisure','breeding','retirement']::text[]);--> statement-breakpoint
-- Adopt my foal : rien n'est effacé ; une annonce close garde son historique.
CREATE TRIGGER foal_post_no_delete BEFORE DELETE ON foal_post FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER foal_response_no_delete BEFORE DELETE ON foal_response FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE INDEX foal_post_point_idx ON interaction USING gist (approx_point) WHERE service = 'adopt_my_foal';
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'equideos_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON foal_post, foal_response TO equideos_app';
  END IF;
END $$;
