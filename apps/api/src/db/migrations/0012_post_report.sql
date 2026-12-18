CREATE TABLE "interaction_report" (
	"id" uuid PRIMARY KEY NOT NULL,
	"interaction_id" uuid NOT NULL,
	"reporter_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_at" timestamp with time zone,
	"handled_by" uuid,
	"decision" text,
	"decision_reason" text,
	CONSTRAINT "interaction_report_decision_check" CHECK ("interaction_report"."decision" IS NULL OR "interaction_report"."decision" IN ('removed', 'dismissed'))
);
--> statement-breakpoint
ALTER TABLE "interaction_report" ADD CONSTRAINT "interaction_report_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interaction_report" ADD CONSTRAINT "interaction_report_reporter_id_account_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "interaction_report" ADD CONSTRAINT "interaction_report_handled_by_account_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "interaction_report_once_idx" ON "interaction_report" USING btree ("interaction_id","reporter_id");--> statement-breakpoint
CREATE INDEX "interaction_report_open_idx" ON "interaction_report" USING btree ("created_at") WHERE handled_at IS NULL;--> statement-breakpoint
CREATE TRIGGER interaction_report_no_delete BEFORE DELETE ON interaction_report FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'equideos_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON interaction_report TO equideos_app';
  END IF;
END $$;
