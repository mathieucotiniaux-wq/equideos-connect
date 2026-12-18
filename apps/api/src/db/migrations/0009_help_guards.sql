-- Se dépanner : rien n'est effacé (une annonce supprimée est fermée « annulée » et garde son historique).
CREATE TRIGGER help_post_no_delete BEFORE DELETE ON help_post FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER help_response_no_delete BEFORE DELETE ON help_response FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE INDEX help_post_point_idx ON interaction USING gist (approx_point) WHERE service = 'help';
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'equideos_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON help_post, help_response TO equideos_app';
  END IF;
END $$;
