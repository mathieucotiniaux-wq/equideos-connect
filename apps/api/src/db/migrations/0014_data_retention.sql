CREATE TABLE "connection_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip" text,
	"user_agent" text
);
--> statement-breakpoint
CREATE TABLE "legal_archive" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"closed_by" text NOT NULL,
	"last_name" text,
	"first_name" text,
	"identity_purge_at" timestamp with time zone NOT NULL,
	"email" text,
	"phone" text,
	"pseudo" text,
	"contact_purge_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "conversation_message" ADD COLUMN "purged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "interaction" ADD COLUMN "text_purged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "professional" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "connection_log" ADD CONSTRAINT "connection_log_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "legal_archive" ADD CONSTRAINT "legal_archive_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connection_log_at_idx" ON "connection_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "connection_log_account_idx" ON "connection_log" USING btree ("account_id");--> statement-breakpoint
-- Les effacements prévus par la politique de conservation passent par le job de conservation, qui lève ce verrou
-- dans sa transaction (SET LOCAL equideos.purge = 'on'). Toute autre suppression reste refusée.
CREATE OR REPLACE FUNCTION forbid_delete() RETURNS trigger AS $$
BEGIN
  IF current_setting('equideos.purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'delete_forbidden: aucune fiche n''est effacée (table %)', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER legal_archive_no_delete BEFORE DELETE ON legal_archive FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
-- Le texte d'un message ne se réécrit jamais, sauf par le job de conservation (equideos.purge = 'on').
CREATE OR REPLACE FUNCTION guard_message_body() RETURNS trigger AS $$
BEGIN
  IF NEW.body IS DISTINCT FROM OLD.body AND coalesce(current_setting('equideos.purge', true), '') <> 'on' THEN
    RAISE EXCEPTION 'message_rewrite_forbidden: un message ne se modifie pas' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER conversation_message_body_guard BEFORE UPDATE ON conversation_message FOR EACH ROW EXECUTE FUNCTION guard_message_body();
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'equideos_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON legal_archive TO equideos_app';
    EXECUTE 'GRANT SELECT, INSERT, DELETE ON connection_log TO equideos_app';
    EXECUTE 'GRANT UPDATE (body, purged_at) ON conversation_message TO equideos_app';
    EXECUTE 'GRANT DELETE ON audit_log TO equideos_app';
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO equideos_app';
  END IF;
END $$;
