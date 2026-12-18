CREATE TABLE "moderation_decision" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"interaction_id" uuid,
	"reason" text NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone NOT NULL,
	"contest_deadline_at" timestamp with time zone NOT NULL,
	"contested_at" timestamp with time zone,
	"contest_text" text,
	"contest_channel" text,
	"contest_recorded_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"outcome" text,
	"outcome_reason" text,
	CONSTRAINT "moderation_channel_check" CHECK ("moderation_decision"."contest_channel" IS NULL OR "moderation_decision"."contest_channel" IN ('app', 'email', 'phone')),
	CONSTRAINT "moderation_outcome_check" CHECK ("moderation_decision"."outcome" IS NULL OR "moderation_decision"."outcome" IN ('maintained', 'reversed')),
	CONSTRAINT "moderation_contest_check" CHECK (("moderation_decision"."contested_at" IS NULL) = ("moderation_decision"."contest_text" IS NULL)),
	CONSTRAINT "moderation_resolved_check" CHECK ("moderation_decision"."resolved_at" IS NULL OR ("moderation_decision"."contested_at" IS NOT NULL AND "moderation_decision"."outcome" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "moderation_decision" ADD CONSTRAINT "moderation_decision_subject_id_account_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_decision" ADD CONSTRAINT "moderation_decision_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_decision" ADD CONSTRAINT "moderation_decision_decided_by_account_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_decision" ADD CONSTRAINT "moderation_decision_contest_recorded_by_account_id_fk" FOREIGN KEY ("contest_recorded_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_decision" ADD CONSTRAINT "moderation_decision_resolved_by_account_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "moderation_decision_subject_idx" ON "moderation_decision" USING btree ("subject_id");--> statement-breakpoint
CREATE INDEX "moderation_decision_open_idx" ON "moderation_decision" USING btree ("contested_at") WHERE contested_at IS NOT NULL AND resolved_at IS NULL;--> statement-breakpoint
CREATE TRIGGER moderation_decision_no_delete BEFORE DELETE ON moderation_decision FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'equideos_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON moderation_decision TO equideos_app';
  END IF;
END $$;
