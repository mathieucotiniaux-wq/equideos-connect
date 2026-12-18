CREATE TABLE "help_photo" (
	"id" uuid PRIMARY KEY NOT NULL,
	"interaction_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"data" bytea,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"bytes" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"purged_at" timestamp with time zone,
	CONSTRAINT "help_photo_purged_check" CHECK (("help_photo"."purged_at" IS NULL) OR ("help_photo"."data" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "help_photo" ADD CONSTRAINT "help_photo_interaction_id_interaction_id_fk" FOREIGN KEY ("interaction_id") REFERENCES "public"."interaction"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "help_photo_interaction_idx" ON "help_photo" USING btree ("interaction_id","position");--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'equideos_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON help_photo TO equideos_app';
  END IF;
END $$;
