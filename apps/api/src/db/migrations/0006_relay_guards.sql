-- Trouver un relais : rien n'est effacé (un créneau remplacé garde sa trace via removed_at).
CREATE TRIGGER relay_request_no_delete BEFORE DELETE ON relay_request FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER relay_slot_no_delete BEFORE DELETE ON relay_slot FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER relay_response_no_delete BEFORE DELETE ON relay_response FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE TRIGGER late_cancellation_no_delete BEFORE DELETE ON late_cancellation FOR EACH ROW EXECUTE FUNCTION forbid_delete();
--> statement-breakpoint
CREATE INDEX relay_request_point_idx ON interaction USING gist (approx_point) WHERE service = 'relay';
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'equideos_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON relay_request, relay_slot, relay_response, late_cancellation TO equideos_app';
  END IF;
END $$;
