CREATE TABLE "review" (
	"id" uuid PRIMARY KEY NOT NULL,
	"interaction_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"published_at" timestamp with time zone,
	"reply_body" text,
	"reply_at" timestamp with time zone,
	"reported_at" timestamp with time zone,
	"report_reason" text,
	"report_handled_at" timestamp with time zone,
	"report_handled_by" uuid,
	"report_decision" text,
	"hidden_at" timestamp with time zone,
	"hidden_reason" text,
	CONSTRAINT "review_body_check" CHECK (char_length("review"."body") BETWEEN 10 AND 300),
	CONSTRAINT "review_reply_check" CHECK ("review"."reply_body" IS NULL OR char_length("review"."reply_body") BETWEEN 10 AND 300),
	CONSTRAINT "review_not_self_check" CHECK ("review"."author_id" <> "review"."subject_id"),
	CONSTRAINT "review_decision_check" CHECK ("review"."report_decision" IS NULL OR "review"."report_decision" IN ('hidden', 'dismissed'))
);
--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_author_id_account_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_subject_id_account_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review" ADD CONSTRAINT "review_report_handled_by_account_id_fk" FOREIGN KEY ("report_handled_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "review_once_idx" ON "review" USING btree ("interaction_id","author_id","subject_id");--> statement-breakpoint
CREATE INDEX "review_subject_idx" ON "review" USING btree ("subject_id");--> statement-breakpoint
CREATE INDEX "review_reported_idx" ON "review" USING btree ("reported_at") WHERE reported_at IS NOT NULL AND report_handled_at IS NULL;--> statement-breakpoint
CREATE TRIGGER review_no_delete BEFORE DELETE ON review FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
-- Échanges aboutis ouvrant droit à un avis, dans les deux sens (auteur → membre visé).
CREATE VIEW review_exchange AS
WITH pairs AS (
  SELECT i.id AS interaction_id, 'relay'::text AS service, i.initiator_id AS a, pa.account_id AS b, r.done_at AS ended_at
  FROM relay_request r
  JOIN interaction i ON i.id = r.interaction_id
  JOIN participation pa ON pa.interaction_id = i.id
  JOIN relay_response rr ON rr.participation_id = pa.id
  WHERE r.status = 'done' AND rr.status = 'confirmed' AND r.done_at IS NOT NULL
  UNION ALL
  SELECT i.id, 'help', i.initiator_id, pa.account_id, i.closed_at
  FROM help_post h
  JOIN interaction i ON i.id = h.interaction_id
  JOIN participation pa ON pa.interaction_id = i.id
  JOIN help_response hr ON hr.participation_id = pa.id
  WHERE h.close_reason = 'resolved' AND hr.status = 'retained' AND i.closed_at IS NOT NULL
  UNION ALL
  SELECT i.id, 'adopt_my_foal', i.initiator_id, pa.account_id, f.matched_at
  FROM foal_post f
  JOIN interaction i ON i.id = f.interaction_id
  JOIN participation pa ON pa.id = f.matched_response_id
  WHERE f.status = 'matched' AND f.matched_at IS NOT NULL
)
SELECT interaction_id, service, a AS author_id, b AS subject_id, ended_at FROM pairs
UNION ALL
SELECT interaction_id, service, b, a, ended_at FROM pairs;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'equideos_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON review TO equideos_app';
    EXECUTE 'GRANT SELECT ON review_exchange TO equideos_app';
  END IF;
END $$;
